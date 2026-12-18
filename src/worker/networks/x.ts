/**
 * X (API v2, OAuth 2.0 with PKCE). Needs X_CLIENT_ID and X_CLIENT_SECRET; X charges for posting through its API.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, TokenSet, CommentInput } from "../providers";
import { form, hit, slicer, sleep, type Reply } from "./http";

const API = "https://api.x.com/2";
const SCOPES = "tweet.read tweet.write users.read media.write offline.access";
const PIECE = 4 * 1024 * 1024;
const PROCESSING_LIMIT = 30 * 60_000;

function problem(r: Reply, what: string): ProviderError {
  const msg = String(r.body?.detail ?? r.body?.errors?.[0]?.message ?? r.body?.error_description ?? "").slice(0, 300);
  if (r.status === 401) return new ProviderError("auth", "X no longer accepts SudoHook's login. Connect the account again.");
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `X is busy or your limit is reached (${r.status}). SudoHook will try again.`);
  if (r.status === 402) return new ProviderError("rejected", "X's API credit is used up. Add credit in the X developer console.");
  return new ProviderError("rejected", `X refused ${what}${msg ? `: ${msg}` : ""}.`);
}
const bearer = (t: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${t}`, ...extra });
const tokens = (b: any, old?: string): TokenSet => ({ access: String(b.access_token), refresh: b.refresh_token ?? old ?? null, expiresAt: Date.now() + (Number(b.expires_in) || 7200) * 1000 });
const tokenCall = (env: Env, params: Record<string, string>) =>
  hit("X", `${API}/oauth2/token`, { method: "POST", headers: { Authorization: `Basic ${btoa(`${env.X_CLIENT_ID}:${env.X_CLIENT_SECRET}`)}` }, body: form({ client_id: env.X_CLIENT_ID, ...params }) });

async function upload(t: string, m: OutMedia) {
  const f = await m.open();
  const video = m.mime.startsWith("video/");
  const init = await hit("X", `${API}/media/upload/initialize`, { method: "POST", headers: bearer(t, { "Content-Type": "application/json" }),
    body: JSON.stringify({ media_type: m.mime, total_bytes: f.size, media_category: video ? "tweet_video" : m.mime === "image/gif" ? "tweet_gif" : "tweet_image" }) });
  const id = init.body?.data?.id;
  if (init.status >= 300 || !id) throw problem(init, "the file");
  const next = slicer(f.body);
  for (let i = 0; i * PIECE < f.size; i++) {
    const fd = new FormData();
    fd.append("segment_index", String(i));
    fd.append("media", new Blob([await next(PIECE)]), "piece");
    const r = await hit("X", `${API}/media/upload/${id}/append`, { method: "POST", headers: bearer(t), body: fd }, 300_000);
    if (r.status >= 300) throw problem(r, "the file");
  }
  const fin = await hit("X", `${API}/media/upload/${id}/finalize`, { method: "POST", headers: bearer(t) });
  if (fin.status >= 300) throw problem(fin, "the file");
  return { id: String(id), wait: !!fin.body?.data?.processing_info };
}

async function ready(t: string, id: string) {
  const r = await hit("X", `${API}/media/upload?${form({ command: "STATUS", media_id: id })}`, { headers: bearer(t) });
  if (r.status !== 200) throw problem(r, "the file");
  const state = r.body?.data?.processing_info?.state;
  if (state === "failed") throw new ProviderError("rejected", "X could not process the video.");
  return !state || state === "succeeded";
}

export const x: Provider = {
  id: "x",
  kind: "oauth",
  ready: (env) => !!(env.X_CLIENT_ID && env.X_CLIENT_SECRET),

  authorizeUrl(env, o) {
    return `https://x.com/i/oauth2/authorize?${form({ response_type: "code", client_id: env.X_CLIENT_ID, redirect_uri: o.redirectUri, scope: SCOPES, state: o.state, code_challenge: o.challenge, code_challenge_method: "S256" })}`;
  },

  async exchange(env, o) {
    const r = await tokenCall(env, { grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, code_verifier: o.verifier });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "X refused the login code.");
    const me = await hit("X", `${API}/users/me?user.fields=profile_image_url`, { headers: bearer(r.body.access_token) });
    const u = me.body?.data;
    if (me.status !== 200 || !u?.id) throw problem(me, "the login");
    return { tokens: tokens(r.body), accounts: [{ id: String(u.id), name: String(u.name).slice(0, 80), handle: String(u.username), avatar: String(u.profile_image_url ?? "").startsWith("https://") ? u.profile_image_url : "" }] };
  },

  async refresh(env, refreshToken) {
    const r = await tokenCall(env, { grant_type: "refresh_token", refresh_token: refreshToken });
    if (r.status !== 200 || !r.body?.access_token) {
      const e = problem(r, "the login");
      throw e.kind === "temporary" ? e : new ProviderError("auth", "Connect the X account again.");
    }
    return tokens(r.body, refreshToken);
  },

  async stats(_env, o) {
    const r = await hit("X", `${API}/tweets/${encodeURIComponent(o.externalId)}?tweet.fields=public_metrics`, { headers: bearer(o.tokens.access) });
    const m = r.body?.data?.public_metrics;
    if (r.status !== 200 || !m) throw problem(r, "the numbers");
    return { views: m.impression_count, likes: m.like_count, comments: m.reply_count, shares: (m.retweet_count ?? 0) + (m.quote_count ?? 0), saves: m.bookmark_count };
  },

  async remove(_env, o) {
    const r = await hit("X", `${API}/tweets/${encodeURIComponent(o.externalId)}`, { method: "DELETE", headers: bearer(o.tokens.access) });
    if (r.status !== 200 && r.status !== 404) throw problem(r, "to delete the post");
  },

  async comment(_env, o: CommentInput) {
    const r = await hit("X", `${API}/tweets`, { method: "POST", headers: bearer(o.tokens.access, { "Content-Type": "application/json" }), body: JSON.stringify({ text: o.text, reply: { in_reply_to_tweet_id: o.postId } }) });
    if (r.status !== 201 || !r.body?.data?.id) throw problem(r, "the comment");
  },

  async publish(_env, o: PublishInput): Promise<PublishResult> {
    const t = o.tokens.access;
    const videos = o.media.filter((m) => m.mime.startsWith("video/"));
    if (videos.length && videos.length !== o.media.length) throw new ProviderError("rejected", "X can't mix photos and a video in one post.");
    if (videos.length > 1 || o.media.length > 4) throw new ProviderError("rejected", "X takes up to 4 photos or 1 video per post.");
    if (!o.text.trim() && !o.media.length) throw new ProviderError("rejected", "X needs some text or a file.");
    let ids: string[] = o.pending?.ids, wait: string[] = o.pending?.wait ?? [];
    const since: number = o.pending?.since ?? Date.now();
    if (!ids) {
      ids = []; wait = [];
      for (const m of o.media) { const u = await upload(t, m); ids.push(u.id); if (u.wait) wait.push(u.id); }
    }
    for (const id of [...wait]) {
      let done = false;
      for (let i = 0; i < 5 && !done; i++) { done = await ready(t, id); if (!done && i < 4) await sleep(3000); }
      if (done) { wait = wait.filter((w) => w !== id); continue; }
      if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "X took too long to process the video.");
      return { pending: { ids, wait, since }, note: "X is processing the video" };
    }
    const r = await hit("X", `${API}/tweets`, { method: "POST", headers: bearer(t, { "Content-Type": "application/json" }), body: JSON.stringify({ text: o.text, ...(ids.length ? { media: { media_ids: ids } } : {}) }) });
    const id = r.body?.data?.id;
    if (r.status !== 201 || !id) throw problem(r, "the post");
    return { id: String(id), url: `https://x.com/i/status/${id}` };
  },
};
