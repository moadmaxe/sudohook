/**
 * LinkedIn personal profile ("Sign In with LinkedIn" + "Share on LinkedIn" products, scope w_member_social).
 * Needs LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET. LinkedIn's login lasts 60 days; refresh keys are only given
 * to approved partners, so without one the channel asks to be reconnected.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, TokenSet, CommentInput } from "../providers";
import { form, hit, sized, slicer, sleep, type Reply } from "./http";

const AUTH = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const API = "https://api.linkedin.com";
const PROCESSING_LIMIT = 30 * 60_000;

const version = (env: Env) => (/^\d{6}$/.test(env.LINKEDIN_VERSION ?? "") ? env.LINKEDIN_VERSION! : "202607");
const head = (env: Env, t: string, json = true) => ({
  Authorization: `Bearer ${t}`, "LinkedIn-Version": version(env), "X-Restli-Protocol-Version": "2.0.0",
  ...(json ? { "Content-Type": "application/json" } : {}),
});

function problem(r: Reply, what: string): ProviderError {
  const msg = String(r.body?.message ?? r.body?.error_description ?? "").slice(0, 300);
  if (r.status === 401) return new ProviderError("auth", "LinkedIn no longer accepts SudoHook's login. Connect the account again.");
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `LinkedIn is busy (${r.status}). SudoHook will try again.`);
  return new ProviderError("rejected", `LinkedIn refused ${what}${msg ? `: ${msg}` : ""}.`);
}

/** LinkedIn's "little text" format: these characters must be escaped or the post is cut. */
export const littleText = (s: string) => s.replace(/[\\|{}@\[\]()<>*_~]/g, (c) => `\\${c}`);

const tokens = (b: any): TokenSet => ({
  access: String(b.access_token), refresh: b.refresh_token ?? null, expiresAt: Date.now() + (Number(b.expires_in) || 5184000) * 1000,
});

async function image(env: Env, t: string, owner: string, m: OutMedia) {
  const init = await hit("LinkedIn", `${API}/rest/images?action=initializeUpload`, { method: "POST", headers: head(env, t), body: JSON.stringify({ initializeUploadRequest: { owner } }) });
  const v = init.body?.value;
  if (init.status !== 200 || !v?.uploadUrl) throw problem(init, "the photo");
  const f = await m.open();
  const up = await hit("LinkedIn", v.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${t}`, "Content-Type": m.mime }, body: sized(f.body, f.size) }, 120_000);
  if (up.status >= 300) throw problem(up, "the photo");
  return String(v.image);
}

async function video(env: Env, t: string, owner: string, m: OutMedia) {
  const f = await m.open();
  const init = await hit("LinkedIn", `${API}/rest/videos?action=initializeUpload`, {
    method: "POST", headers: head(env, t), body: JSON.stringify({ initializeUploadRequest: { owner, fileSizeBytes: f.size, uploadCaptions: false, uploadThumbnail: false } }),
  });
  const v = init.body?.value;
  if (init.status !== 200 || !v?.uploadInstructions?.length) throw problem(init, "the video");
  const next = slicer(f.body);
  const ids: string[] = [];
  for (const u of v.uploadInstructions) {
    const up = await hit("LinkedIn", u.uploadUrl, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: await next(u.lastByte - u.firstByte + 1) }, 300_000);
    const etag = up.headers.get("etag");
    if (up.status >= 300 || !etag) throw problem(up, "the video");
    ids.push(etag);
  }
  const fin = await hit("LinkedIn", `${API}/rest/videos?action=finalizeUpload`, { method: "POST", headers: head(env, t), body: JSON.stringify({ finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken ?? "", uploadedPartIds: ids } }) });
  if (fin.status >= 300) throw problem(fin, "the video");
  return String(v.video);
}

async function videoReady(env: Env, t: string, urn: string) {
  const r = await hit("LinkedIn", `${API}/rest/videos/${encodeURIComponent(urn)}`, { headers: head(env, t, false) });
  if (r.status !== 200) throw problem(r, "the video");
  if (r.body?.status === "PROCESSING_FAILED") throw new ProviderError("rejected", "LinkedIn could not process the video.");
  return r.body?.status === "AVAILABLE";
}

export const linkedin: Provider = {
  id: "linkedin",
  kind: "oauth",
  ready: (env) => !!(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET),

  authorizeUrl(env, o) {
    return `${AUTH}?${form({ response_type: "code", client_id: env.LINKEDIN_CLIENT_ID, redirect_uri: o.redirectUri, state: o.state, scope: "openid profile w_member_social" })}`;
  },

  async exchange(env, o) {
    const r = await hit("LinkedIn", TOKEN, { method: "POST", body: form({ grant_type: "authorization_code", code: o.code, client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET, redirect_uri: o.redirectUri }) });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "LinkedIn refused the login code.");
    const me = await hit("LinkedIn", `${API}/v2/userinfo`, { headers: { Authorization: `Bearer ${r.body.access_token}` } });
    if (me.status !== 200 || !me.body?.sub) throw problem(me, "the login");
    const b = me.body;
    return { tokens: tokens(r.body), accounts: [{ id: `urn:li:person:${b.sub}`, name: String(b.name ?? "LinkedIn").slice(0, 80), handle: "", avatar: typeof b.picture === "string" && b.picture.startsWith("https://") ? b.picture : "" }] };
  },

  async refresh(env, refreshToken) {
    const r = await hit("LinkedIn", TOKEN, { method: "POST", body: form({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET }) });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "Connect the LinkedIn account again.");
    return tokens({ refresh_token: refreshToken, ...r.body });
  },

  async edit(env, o) {
    const r = await hit("LinkedIn", `${API}/rest/posts/${encodeURIComponent(o.externalId)}`, {
      method: "POST", headers: { ...head(env, o.tokens.access), "X-RestLi-Method": "PARTIAL_UPDATE" },
      body: JSON.stringify({ patch: { $set: { commentary: littleText(o.text) } } }),
    });
    if (r.status >= 300) throw problem(r, "the change");
  },

  async remove(env, o) {
    const r = await hit("LinkedIn", `${API}/rest/posts/${encodeURIComponent(o.externalId)}`, { method: "DELETE", headers: head(env, o.tokens.access) });
    if (r.status >= 300 && r.status !== 404) throw problem(r, "to delete the post");
  },

  async comment(env, o: CommentInput) {
    const r = await hit("LinkedIn", `${API}/rest/socialActions/${encodeURIComponent(o.postId)}/comments`, { method: "POST", headers: head(env, o.tokens.access), body: JSON.stringify({ actor: o.accountId, object: o.postId, message: { text: o.text } }) });
    if (r.status !== 201) throw problem(r, "the comment");
  },

  async publish(env, o: PublishInput): Promise<PublishResult> {
    const t = o.tokens.access, owner = o.accountId;
    const videos = o.media.filter((m) => m.mime.startsWith("video/"));
    const photos = o.media.filter((m) => m.mime.startsWith("image/"));
    if (videos.length && photos.length) throw new ProviderError("rejected", "LinkedIn can't mix photos and a video in one post.");
    if (videos.length > 1 || photos.length > 20) throw new ProviderError("rejected", "LinkedIn takes up to 20 photos or 1 video per post.");
    let content: any;
    if (videos.length) {
      const urn: string = o.pending?.video ?? (await video(env, t, owner, videos[0]));
      const since: number = o.pending?.since ?? Date.now();
      let ok = false;
      for (let i = 0; i < 5 && !ok; i++) { ok = await videoReady(env, t, urn); if (!ok && i < 4) await sleep(3000); }
      if (!ok) {
        if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "LinkedIn took too long to process the video.");
        return { pending: { video: urn, since }, note: "LinkedIn is processing the video" };
      }
      content = { media: { id: urn, title: String(o.options.title ?? "").slice(0, 200) || undefined } };
    } else if (photos.length) {
      const ids: { id: string; altText: string }[] = [];
      for (const p of photos) ids.push({ id: await image(env, t, owner, p), altText: (p.alt ?? "").slice(0, 300) });
      content = ids.length === 1 ? { media: ids[0] } : { multiImage: { images: ids } };
    }
    const r = await hit("LinkedIn", `${API}/rest/posts`, { method: "POST", headers: head(env, t), body: JSON.stringify({
      author: owner, commentary: littleText(o.text), visibility: o.options.privacy === "connections" ? "CONNECTIONS" : "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false, ...(content ? { content } : {}),
    }) });
    const id = r.headers.get("x-restli-id") ?? r.body?.id;
    if (r.status !== 201 || !id) throw problem(r, "the post");
    return { id: String(id), url: `https://www.linkedin.com/feed/update/${id}/` };
  },
};
