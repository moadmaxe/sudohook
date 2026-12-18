/**
 * Facebook Pages (Meta Graph API). Facebook only lets apps post to Pages, not to personal profiles. Each Page the
 * person manages becomes a channel with its own Page key. Needs either the Meta app's login configuration
 * (META_APP_ID, META_APP_SECRET, FACEBOOK_CONFIG_ID) or an older app's FACEBOOK_APP_ID and FACEBOOK_APP_SECRET.
 * Facebook downloads the files from SudoHook's signed links, so SudoHook must be online.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, RemoteAccount, CommentInput } from "../providers";
import { form, hit, type Reply } from "./http";

const SCOPES = "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,business_management";
const v = (env: Env) => (/^v\d+\.\d+$/.test(env.META_API_VERSION ?? "") ? env.META_API_VERSION! : "v24.0");
const api = (env: Env, path: string) => `https://graph.facebook.com/${v(env)}/${path}`;

/** Facebook Login for Business (new apps): the permissions are in a saved configuration instead of a scope list. */
const app = (env: Env) => (env.FACEBOOK_CONFIG_ID && env.META_APP_ID && env.META_APP_SECRET
  ? { id: env.META_APP_ID, secret: env.META_APP_SECRET, ask: { config_id: env.FACEBOOK_CONFIG_ID } }
  : { id: env.FACEBOOK_APP_ID, secret: env.FACEBOOK_APP_SECRET, ask: { scope: SCOPES } });

export function fbProblem(r: Reply, what: string): ProviderError {
  const e = r.body?.error ?? {};
  const code = Number(e.code);
  const msg = String(e.error_user_msg || e.message || "").slice(0, 300);
  if (code === 190 || code === 102 || r.status === 401) return new ProviderError("auth", "Facebook no longer accepts SudoHook's login. Connect the Page again.");
  if (code === 10 || (code >= 200 && code < 300)) return new ProviderError("auth", "Facebook says SudoHook lacks a permission. Connect the Page again and allow everything asked.");
  if ([1, 2, 4, 17, 32, 341, 613].includes(code) || e.is_transient || r.status === 429 || r.status >= 500)
    return new ProviderError("temporary", `Facebook is busy${msg ? ` (${msg})` : ""}. SudoHook will try again.`);
  return new ProviderError("rejected", `Facebook refused ${what}${msg ? `: ${msg}` : ""}.`);
}

function link(m: OutMedia) {
  if (!m.publicUrl.startsWith("https://")) throw new ProviderError("rejected", "Facebook downloads the file from SudoHook, so SudoHook must be online (https) to post there.");
  return m.publicUrl;
}

export const facebook: Provider = {
  id: "facebook",
  kind: "oauth",
  ready: (env) => !!(app(env).id && app(env).secret),

  authorizeUrl(env, o) {
    return `https://www.facebook.com/${v(env)}/dialog/oauth?${form({ client_id: app(env).id, redirect_uri: o.redirectUri, state: o.state, ...app(env).ask, response_type: "code" })}`;
  },

  async exchange(env, o) {
    const short = await hit("Facebook", `${api(env, "oauth/access_token")}?${form({ client_id: app(env).id, client_secret: app(env).secret, redirect_uri: o.redirectUri, code: o.code })}`);
    if (short.status !== 200 || !short.body?.access_token) throw new ProviderError("auth", "Facebook refused the login code.");
    // A long-lived login gives Page keys that don't run out.
    const long = await hit("Facebook", `${api(env, "oauth/access_token")}?${form({ grant_type: "fb_exchange_token", client_id: app(env).id, client_secret: app(env).secret, fb_exchange_token: short.body.access_token })}`);
    if (long.status !== 200 || !long.body?.access_token) throw fbProblem(long, "the login");
    const r = await hit("Facebook", `${api(env, "me/accounts")}?${form({ fields: "id,name,username,access_token,picture{url}", limit: 50, access_token: long.body.access_token })}`);
    if (r.status !== 200) throw fbProblem(r, "the login");
    const accounts: RemoteAccount[] = (r.body?.data ?? []).filter((p: any) => p.access_token).map((p: any) => ({
      id: String(p.id), name: String(p.name).slice(0, 80), handle: String(p.username ?? ""),
      avatar: String(p.picture?.data?.url ?? "").startsWith("https://") ? p.picture.data.url : "",
      tokens: { access: String(p.access_token), refresh: null, expiresAt: null },
    }));
    if (!accounts.length) throw new ProviderError("rejected", "This Facebook account manages no Page. Make a Page first (Facebook only lets apps post to Pages).");
    return { tokens: accounts[0].tokens!, accounts };
  },

  async refresh() { throw new ProviderError("auth", "Connect the Facebook Page again."); },

  async edit(env, o) {
    const r = await hit("Facebook", api(env, o.externalId), { method: "POST", body: form({ [o.video ? "description" : "message"]: o.text, access_token: o.tokens.access }) });
    if (r.status !== 200) throw fbProblem(r, "the change");
  },

  async stats(env, o) {
    const get = (fields: string) => hit("Facebook", `${api(env, o.externalId)}?${form({ fields, access_token: o.tokens.access })}`);
    const base = "likes.summary(true).limit(0),comments.summary(true).limit(0)";
    let r = await get(`${base},shares`);
    if (r.status !== 200) r = await get(base);   // videos have no "shares" field
    if (r.status !== 200) throw fbProblem(r, "the numbers");
    return { likes: r.body?.likes?.summary?.total_count, comments: r.body?.comments?.summary?.total_count, shares: r.body?.shares?.count };
  },

  async remove(env, o) {
    const r = await hit("Facebook", `${api(env, o.externalId)}?${form({ access_token: o.tokens.access })}`, { method: "DELETE" });
    if (r.status !== 200 && r.status !== 404) throw fbProblem(r, "to delete the post");
  },

  async comment(env, o: CommentInput) {
    const r = await hit("Facebook", api(env, `${o.postId}/comments`), { method: "POST", body: form({ message: o.text, access_token: o.tokens.access }) });
    if (r.status !== 200 || !r.body?.id) throw fbProblem(r, "the comment");
  },

  async publish(env, o: PublishInput): Promise<PublishResult> {
    const page = o.accountId, access_token = o.tokens.access;
    const post = async (path: string, params: Record<string, any>, what: string) => {
      const r = await hit("Facebook", api(env, path), { method: "POST", body: form({ ...params, access_token }) }, 300_000);
      if (r.status !== 200 || !(r.body?.id || r.body?.post_id)) throw fbProblem(r, what);
      return String(r.body.post_id ?? r.body.id);
    };
    const videos = o.media.filter((m) => m.mime.startsWith("video/"));
    const photos = o.media.filter((m) => m.mime.startsWith("image/"));
    if (videos.length && photos.length) throw new ProviderError("rejected", "Facebook can't mix photos and a video in one post.");
    if (videos.length > 1) throw new ProviderError("rejected", "Facebook takes one video per post.");
    let id: string;
    if (videos.length) id = await post(`${page}/videos`, { file_url: link(videos[0]), description: o.text, title: o.options.title }, "the video");
    else if (photos.length === 1) id = await post(`${page}/photos`, { url: link(photos[0]), caption: o.text }, "the photo");
    else if (photos.length) {
      const attached: Record<string, string> = {};
      for (const [i, p] of photos.entries()) attached[`attached_media[${i}]`] = JSON.stringify({ media_fbid: await post(`${page}/photos`, { url: link(p), published: false }, "a photo") });
      id = await post(`${page}/feed`, { message: o.text, ...attached }, "the post");
    } else {
      if (!o.text.trim()) throw new ProviderError("rejected", "Facebook needs some text or a file.");
      id = await post(`${page}/feed`, { message: o.text, link: o.text.match(/https?:\/\/\S+/)?.[0] }, "the post");
    }
    return { id, url: `https://www.facebook.com/${id}` };
  },
};
