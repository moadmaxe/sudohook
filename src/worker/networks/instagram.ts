/**
 * Instagram, through Meta's official "Instagram API with Instagram Login" (professional accounts: Business or
 * Creator). Publishing is two steps: SudoHook creates a "container" pointing at a public link to the file, Instagram
 * downloads and processes it, then SudoHook publishes the container. Reels, photos, carousels and stories.
 * Needs a public https address and one of two logins from the owner's Meta developer app:
 * - Unified Login (the only one Meta gives new apps): META_APP_ID, META_APP_SECRET and INSTAGRAM_CONFIG_ID. The login
 *   goes through Facebook's window, the key never expires and calls go to graph.facebook.com.
 * - Instagram Login (older apps): INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET, 60-day keys on graph.instagram.com.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, CommentInput } from "../providers";
import { form, hit, sleep, type Reply } from "./http";

const AUTH = "https://www.instagram.com/oauth/authorize";
const TOKEN = "https://api.instagram.com/oauth/access_token";
const GRAPH = "https://graph.instagram.com";
const SCOPES = ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_comments"];
const DAY = 86400_000;
const PROCESSING_LIMIT = 30 * 60_000;

const unified = (env: Env) => !!(env.INSTAGRAM_CONFIG_ID && env.META_APP_ID && env.META_APP_SECRET);
const version = (set: string | undefined, fallback: string) => (/^v\d+\.\d+$/.test(set ?? "") ? set! : fallback);
const api = (env: Env, path: string) => (unified(env)
  ? `https://graph.facebook.com/${version(env.META_API_VERSION, "v27.0")}/${path}`
  : `${GRAPH}/${version(env.INSTAGRAM_API_VERSION, "v24.0")}/${path}`);
const picture = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u : "");

/** Meta's long-lived keys last 60 days and can be renewed once they are a day old: SudoHook renews a week early. */
const renewAt = (expiresIn: unknown) => Date.now() + Math.max(Number(expiresIn) > 0 ? Number(expiresIn) * 1000 : 60 * DAY, 8 * DAY) - 7 * DAY;

export function igProblem(r: Reply, what: string): ProviderError {
  const e = r.body?.error ?? {};
  const code = Number(e.code), sub = Number(e.error_subcode);
  const msg = String(e.error_user_msg || e.message || "").slice(0, 300);
  if (code === 190 || code === 102 || r.status === 401 || [458, 459, 460, 463, 464, 467].includes(sub))
    return new ProviderError("auth", "Instagram no longer accepts SudoHook's login. Connect the account again.");
  if (code === 10 || code === 200 || (code >= 200 && code < 300))
    return new ProviderError("auth", "Instagram says SudoHook lacks a permission. Connect the account again and allow everything asked.");
  if ([4, 17, 32, 613].includes(code) || e.is_transient || r.status === 429 || r.status >= 500)
    return new ProviderError("temporary", `Instagram is busy${msg ? ` (${msg})` : ""}. SudoHook will try again.`);
  if (code === 9 || sub === 2207042) return new ProviderError("rejected", "Instagram's daily publishing limit is reached for this account. Try tomorrow.");
  return new ProviderError("rejected", `Instagram refused ${what}${msg ? `: ${msg}` : ""}.`);
}

async function get(env: Env, path: string, token: string, fields: string) {
  return hit("Instagram", `${api(env, path)}?${form({ fields, access_token: token })}`);
}
async function post(env: Env, path: string, token: string, params: Record<string, any>) {
  return hit("Instagram", api(env, path), { method: "POST", body: form({ ...params, access_token: token }) });
}

function link(m: OutMedia) {
  if (!m.publicUrl.startsWith("https://"))
    throw new ProviderError("rejected", "Instagram downloads the file from SudoHook, so SudoHook must be online (https) to post there.");
  return m.publicUrl;
}
function photo(m: OutMedia) {
  if (m.mime !== "image/jpeg") throw new ProviderError("rejected", "Instagram only takes JPG photos. Save the picture as .jpg and try again.");
  return link(m);
}

/** Makes the container(s) for this post; returns the one to publish. */
async function createContainer(env: Env, token: string, ig: string, o: PublishInput) {
  const format = String(o.options.format ?? "post");
  const files = o.media;
  if (!files.length) throw new ProviderError("rejected", "Instagram needs a photo or a video.");
  const make = async (params: Record<string, any>) => {
    const r = await post(env, `${ig}/media`, token, params);
    if (r.status !== 200 || !r.body?.id) throw igProblem(r, "the file");
    return String(r.body.id);
  };
  const isVideo = (m: OutMedia) => m.mime.startsWith("video/");
  const cover = o.options.coverAt ? { thumb_offset: Math.round(Number(o.options.coverAt) * 1000) } : {};

  if (format === "story") {
    const m = files[0];
    return make(isVideo(m) ? { media_type: "STORIES", video_url: link(m) } : { media_type: "STORIES", image_url: photo(m) });
  }
  if (files.length === 1) {
    const m = files[0];
    if (isVideo(m)) return make({ media_type: "REELS", video_url: link(m), caption: o.text, share_to_feed: true, ...cover });
    return make({ image_url: photo(m), caption: o.text });
  }
  if (files.length > 10) throw new ProviderError("rejected", "Instagram takes up to 10 files in one post.");
  const children = [];
  for (const m of files) children.push(await make(isVideo(m) ? { media_type: "VIDEO", video_url: link(m), is_carousel_item: true } : { image_url: photo(m), is_carousel_item: true }));
  // Videos inside a carousel must be processed before the carousel itself can be made.
  for (const id of children) {
    for (let i = 0; i < 20; i++) {
      const st = await status(env, token, id);
      if (st === "FINISHED") break;
      if (i === 19) throw new ProviderError("temporary", "Instagram is still processing a video of the carousel. SudoHook will try again.");
      await sleep(3000);
    }
  }
  return make({ media_type: "CAROUSEL", children: children.join(","), caption: o.text });
}

async function status(env: Env, token: string, container: string) {
  const r = await get(env, container, token, "status_code,status");
  if (r.status !== 200) throw igProblem(r, "the file");
  const code = String(r.body?.status_code ?? "");
  if (code === "ERROR") throw new ProviderError("rejected", `Instagram could not process the file${r.body?.status ? ` (${r.body.status})` : ""}. Check its format, length and size.`);
  if (code === "EXPIRED") throw new ProviderError("rejected", "Instagram dropped the file before it was published. Try again.");
  return code; // FINISHED, IN_PROGRESS or PUBLISHED
}

/** Unified Login: the code becomes a key for the business, then we ask which Instagram accounts were shared. */
async function exchangeUnified(env: Env, o: { code: string; redirectUri: string }) {
  const r = await hit("Instagram", `${api(env, "oauth/access_token")}?${form({ client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, redirect_uri: o.redirectUri, code: o.code })}`);
  const token = String(r.body?.access_token ?? "");
  if (r.status !== 200 || !token) throw new ProviderError("auth", "Instagram refused the login code.");
  const list = await get(env, "me/assigned_instagram_accounts", token, "id,username");
  if (list.status !== 200) throw igProblem(list, "the login");
  const shared: any[] = Array.isArray(list.body?.data) ? list.body.data : [];
  if (!shared.length) throw new ProviderError("auth", "No Instagram account was shared with SudoHook. Connect again and tick your professional account.");
  const accounts = [];
  for (const a of shared) {
    const more = await get(env, String(a.id), token, "name,profile_picture_url").catch(() => null);
    const b = more?.status === 200 ? more.body : {};
    accounts.push({ id: String(a.id), name: String(b.name || a.username).slice(0, 80), handle: String(a.username ?? ""), avatar: picture(b.profile_picture_url) });
  }
  return { tokens: { access: token, refresh: token }, accounts };
}

export const instagram: Provider = {
  id: "instagram",
  kind: "oauth",
  ready: (env) => unified(env) || !!(env.INSTAGRAM_APP_ID && env.INSTAGRAM_APP_SECRET),

  authorizeUrl(env, o) {
    if (unified(env)) return `https://www.facebook.com/${version(env.META_API_VERSION, "v27.0")}/dialog/oauth?${form({ client_id: env.META_APP_ID, config_id: env.INSTAGRAM_CONFIG_ID, redirect_uri: o.redirectUri, response_type: "code", state: o.state })}`;
    // Instagram's login page has no PKCE; the one-use `state` (checked on return) protects the round trip.
    return `${AUTH}?${form({ client_id: env.INSTAGRAM_APP_ID, redirect_uri: o.redirectUri, response_type: "code", scope: SCOPES.join(","), state: o.state, enable_fb_login: 0, force_authentication: 1 })}`;
  },

  async exchange(env, o) {
    if (unified(env)) return exchangeUnified(env, o);
    const r = await hit("Instagram", TOKEN, { method: "POST", body: form({
      client_id: env.INSTAGRAM_APP_ID, client_secret: env.INSTAGRAM_APP_SECRET, grant_type: "authorization_code",
      redirect_uri: o.redirectUri, code: o.code.replace(/#_$/, ""),
    }) });
    const short = r.body?.access_token ?? r.body?.data?.[0]?.access_token;
    if (r.status !== 200 || !short) throw new ProviderError("auth", "Instagram refused the login code.");
    const granted = String(r.body?.permissions ?? r.body?.data?.[0]?.permissions ?? "");
    if (granted && !granted.includes("instagram_business_content_publish")) throw new ProviderError("auth", "Publishing was not allowed on Instagram's page.");
    const long = await hit("Instagram", `${GRAPH}/access_token?${form({ grant_type: "ig_exchange_token", client_secret: env.INSTAGRAM_APP_SECRET, access_token: short })}`);
    if (long.status !== 200 || !long.body?.access_token) throw igProblem(long, "the login");
    const token = String(long.body.access_token);
    const me = await get(env, "me", token, "user_id,username,name,profile_picture_url,account_type");
    if (me.status !== 200 || !(me.body?.user_id || me.body?.id)) throw igProblem(me, "the login");
    const b = me.body;
    return {
      tokens: { access: token, refresh: token, expiresAt: renewAt(long.body.expires_in) },
      accounts: [{
        id: String(b.user_id ?? b.id), name: String(b.name || b.username).slice(0, 80), handle: String(b.username ?? ""),
        avatar: picture(b.profile_picture_url),
      }],
    };
  },

  /** The long-lived key renews itself: the same key is both "access" and "refresh". */
  async refresh(env, token) {
    if (unified(env)) { // this key never expires: only check it still works
      const me = await get(env, "me", token, "id");
      if (me.status !== 200) throw igProblem(me, "the login");
      return { access: token, refresh: token };
    }
    const r = await hit("Instagram", `${GRAPH}/refresh_access_token?${form({ grant_type: "ig_refresh_token", access_token: token })}`);
    if (r.status !== 200 || !r.body?.access_token) {
      const e = igProblem(r, "the login");
      throw e.kind === "rejected" ? new ProviderError("auth", "Instagram no longer accepts SudoHook's login. Connect the account again.") : e;
    }
    return { access: r.body.access_token, refresh: r.body.access_token, expiresAt: renewAt(r.body.expires_in) };
  },

  async stats(env, o) {
    const r = await hit("Instagram", `${api(env, o.externalId)}?${form({ fields: "like_count,comments_count", access_token: o.tokens.access })}`);
    if (r.status !== 200) throw new ProviderError("rejected", "Instagram gave no numbers.");
    return { likes: r.body?.like_count, comments: r.body?.comments_count };
  },

  async comment(env, o: CommentInput) {
    const r = await post(env, `${o.postId}/comments`, o.tokens.access, { message: o.text });
    if (r.status !== 200 || !r.body?.id) throw igProblem(r, "the comment");
  },

  async publish(env, o): Promise<PublishResult> {
    const token = o.tokens.access, ig = o.accountId;
    const container: string = o.pending?.container ?? (await createContainer(env, token, ig, o));
    const since: number = o.pending?.since ?? Date.now();
    let st = "";
    for (let i = 0; i < 6; i++) {
      st = await status(env, token, container);
      if (st !== "IN_PROGRESS") break;
      if (i < 5) await sleep(4000);
    }
    if (st === "IN_PROGRESS") {
      if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "Instagram took too long to process the video.");
      return { pending: { container, since }, note: "Instagram is processing the video" };
    }
    if (st === "PUBLISHED") return { id: container }; // an earlier try already published it: never twice
    const pub = await post(env, `${ig}/media_publish`, token, { creation_id: container });
    if (pub.status !== 200 || !pub.body?.id) throw igProblem(pub, "the post");
    const id = String(pub.body.id);
    const pl = await get(env, id, token, "permalink").catch(() => null);
    return { id, url: pl?.status === 200 && typeof pl.body?.permalink === "string" ? pl.body.permalink : undefined };
  },
};
