/**
 * YouTube, through Google's official login (OAuth with PKCE) and the YouTube Data API's resumable upload.
 * A vertical video up to 3 minutes becomes a Short by itself. Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
 * Note: until Google has audited the app, YouTube keeps every video uploaded through it private.
 */
import { ProviderError } from "../errors";
import type { Provider, PublishResult, CommentInput } from "../providers";
import { form, hit, sized, type Reply } from "./http";

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/youtube.force-ssl"];
const PRIVACY = ["public", "unlisted", "private"];

export function ytProblem(r: Reply, what: string): ProviderError {
  const e = r.body?.error ?? {};
  const reason = String(e.errors?.[0]?.reason ?? (typeof r.body?.error === "string" ? r.body.error : ""));
  const msg = String(e.message ?? r.body?.error_description ?? "").replace(/<[^>]+>/g, "").slice(0, 300);
  if (r.status === 401 || ["authError", "invalid_grant", "unauthorized_client", "insufficientPermissions", "forbidden"].includes(reason))
    return new ProviderError("auth", "YouTube no longer accepts SudoHook's login. Connect the channel again.");
  if (["quotaExceeded", "rateLimitExceeded", "userRateLimitExceeded", "backendError"].includes(reason) || r.status === 429 || r.status >= 500)
    return new ProviderError("temporary", `YouTube is busy or its daily quota is used up${reason ? ` (${reason})` : ""}. SudoHook will try again.`);
  if (reason === "uploadLimitExceeded") return new ProviderError("rejected", "This YouTube channel reached its daily upload limit. Try tomorrow.");
  if (reason === "youtubeSignupRequired") return new ProviderError("rejected", "This Google account has no YouTube channel yet.");
  return new ProviderError("rejected", `YouTube refused ${what}${msg ? `: ${msg}` : reason ? `: ${reason}` : ""}.`);
}

const bearer = (t: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${t}`, ...extra });
/** YouTube refuses < and > in titles and descriptions. */
const clean = (s: string, max: number) => [...s.replace(/[<>]/g, "")].slice(0, max).join("").trim();

export const youtube: Provider = {
  id: "youtube",
  kind: "oauth",
  ready: (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),

  authorizeUrl(env, o) {
    return `${AUTH}?${form({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: o.redirectUri, response_type: "code", scope: SCOPES.join(" "), state: o.state,
      code_challenge: o.challenge, code_challenge_method: "S256", access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true",
    })}`;
  },

  async exchange(env, o) {
    const r = await hit("YouTube", TOKEN, { method: "POST", body: form({
      code: o.code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: o.redirectUri,
      grant_type: "authorization_code", code_verifier: o.verifier,
    }) });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "Google refused the login code.");
    if (!String(r.body.scope ?? "").includes("youtube.upload")) throw new ProviderError("auth", "Uploading was not allowed on Google's page.");
    const access = String(r.body.access_token);
    const ch = await hit("YouTube", `${API}/channels?${form({ part: "snippet", mine: "true" })}`, { headers: bearer(access) });
    if (ch.status !== 200) throw ytProblem(ch, "the login");
    const items: any[] = ch.body?.items ?? [];
    if (!items.length) throw new ProviderError("rejected", "This Google account has no YouTube channel yet.");
    return {
      tokens: { access, refresh: r.body.refresh_token ?? null, expiresAt: Date.now() + (Number(r.body.expires_in) || 3600) * 1000 },
      accounts: items.map((c) => ({
        id: String(c.id), name: String(c.snippet?.title ?? "YouTube").slice(0, 80),
        handle: String(c.snippet?.customUrl ?? "").replace(/^@/, ""),
        avatar: String(c.snippet?.thumbnails?.default?.url ?? "").startsWith("https://") ? c.snippet.thumbnails.default.url : "",
      })),
    };
  },

  async revoke(_env, token) {
    await hit("YouTube", REVOKE, { method: "POST", body: form({ token }) });
  },

  async refresh(env, refreshToken) {
    const r = await hit("YouTube", TOKEN, { method: "POST", body: form({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: "refresh_token", refresh_token: refreshToken,
    }) });
    if (r.status !== 200 || !r.body?.access_token) {
      const e = ytProblem(r, "the login");
      throw e.kind === "temporary" ? e : new ProviderError("auth", "YouTube no longer accepts SudoHook's login. Connect the channel again.");
    }
    return { access: r.body.access_token, refresh: r.body.refresh_token ?? refreshToken, expiresAt: Date.now() + (Number(r.body.expires_in) || 3600) * 1000 };
  },

  async edit(_env, o) {
    const old = await hit("YouTube", `${API}/videos?${form({ part: "snippet", id: o.externalId })}`, { headers: bearer(o.tokens.access) });
    if (old.status !== 200) throw ytProblem(old, "the change");
    const sn = old.body?.items?.[0]?.snippet;
    if (!sn) throw new ProviderError("rejected", "This video is no longer on YouTube.");
    const r = await hit("YouTube", `${API}/videos?part=${o.privacy ? "snippet,status" : "snippet"}`, {
      method: "PUT", headers: bearer(o.tokens.access, { "Content-Type": "application/json; charset=UTF-8" }),
      body: JSON.stringify({ id: o.externalId, snippet: { title: clean(o.title || sn.title, 100), description: clean(o.text, 5000), categoryId: sn.categoryId, tags: sn.tags }, ...(o.privacy ? { status: { privacyStatus: o.privacy, selfDeclaredMadeForKids: false, embeddable: true } } : {}) }),
    });
    if (r.status !== 200) throw ytProblem(r, "the change");
  },

  async stats(_env, o) {
    const r = await hit("YouTube", `${API}/videos?${form({ part: "statistics", id: o.externalId })}`, { headers: bearer(o.tokens.access) });
    const s = r.body?.items?.[0]?.statistics;
    if (r.status !== 200 || !s) throw ytProblem(r, "the numbers");
    return { views: s.viewCount, likes: s.likeCount, comments: s.commentCount };
  },

  async readComments(_env, o) {
    const r = await hit("YouTube", `${API}/commentThreads?${form({ part: "snippet,replies", videoId: o.postId, maxResults: "100", order: "time", textFormat: "plainText" })}`, { headers: bearer(o.tokens.access) });
    if (r.status !== 200) throw ytProblem(r, "to show the comments");
    const mine = (c: any) => c?.snippet?.authorChannelId?.value === o.accountId;
    const said = (c: any) => String(c?.snippet?.textOriginal ?? c?.snippet?.textDisplay ?? "");
    const out = (c: any, more: object) => ({ id: String(c.id), author: String(c.snippet.authorDisplayName ?? "?"), text: said(c), at: Date.parse(c.snippet.publishedAt) || Date.now(), ...more });
    return (r.body?.items ?? []).filter((t: any) => t.snippet?.topLevelComment).flatMap((t: any) => {
      const c = t.snippet.topLevelComment, replies: any[] = t.replies?.comments ?? [];
      // Under our own comment, each answer from someone else waits for us.
      if (mine(c)) return [out(c, { mine: true }), ...replies.filter((x) => !mine(x)).map((x) => out(x, {}))];
      const answer = replies.find(mine);
      return [out(c, { reply: answer ? said(answer) : undefined })];
    });
  },

  async replyComment(_env, o) {
    const r = await hit("YouTube", `${API}/comments?part=snippet`, { method: "POST", headers: bearer(o.tokens.access, { "Content-Type": "application/json" }), body: JSON.stringify({ snippet: { parentId: o.commentId.split(".")[0], textOriginal: o.text } }) });
    if (r.status !== 200 || !r.body?.id) throw ytProblem(r, "the reply");
  },

  async setCover(_env, o) {
    if (!["image/jpeg", "image/png"].includes(o.mime) || o.image.byteLength > 2_000_000) throw new ProviderError("rejected", "YouTube takes a JPG or PNG thumbnail of 2 MB at most.");
    // While YouTube is still processing a Short it can accept a thumbnail and then ignore it: wait.
    const state = await hit("YouTube", `${API}/videos?${form({ part: "processingDetails", id: o.externalId })}`, { headers: bearer(o.tokens.access) });
    if (state.status !== 200) throw ytProblem(state, "the thumbnail");
    if (state.body?.items?.[0]?.processingDetails?.processingStatus === "processing") return "later";
    const r = await hit("YouTube", `${UPLOAD.replace("/videos", "/thumbnails/set")}?${form({ videoId: o.externalId, uploadType: "media" })}`, {
      method: "POST", headers: bearer(o.tokens.access, { "Content-Type": o.mime }), body: o.image,
    });
    // 403 here is about the channel, not the login: don't ask to connect again.
    if (r.status === 403) throw new ProviderError("rejected", "YouTube refused the thumbnail. Verify your channel at youtube.com/verify, then try again.");
    if (r.status !== 200) throw ytProblem(r, "the thumbnail");
  },

  async remove(_env, o) {
    const r = await hit("YouTube", `${API}/videos?${form({ id: o.externalId })}`, { method: "DELETE", headers: bearer(o.tokens.access) });
    if (r.status >= 300 && r.status !== 404) throw ytProblem(r, "to delete the video");
  },

  async comment(_env, o: CommentInput) {
    const r = await hit("YouTube", `${API}/commentThreads?part=snippet`, { method: "POST", headers: bearer(o.tokens.access, { "Content-Type": "application/json" }), body: JSON.stringify({ snippet: { videoId: o.postId, topLevelComment: { snippet: { textOriginal: o.text } } } }) });
    if (r.status !== 200 || !r.body?.id) throw ytProblem(r, "the comment");
    return String(r.body.id);
  },

  async editComment(env, o) {
    if (!o.oldText) return o.text ? String(await youtube.comment!(env, { tokens: o.tokens, accountId: o.accountId, postId: o.postId, text: o.text, options: o.options })) : "";
    let id = o.commentId;
    if (!id) {
      const r = await hit("YouTube", `${API}/commentThreads?${form({ part: "snippet", videoId: o.postId, maxResults: "100", textFormat: "plainText" })}`, { headers: bearer(o.tokens.access) });
      if (r.status !== 200) throw ytProblem(r, "to show the comments");
      id = (r.body?.items ?? []).map((t: any) => t.snippet?.topLevelComment).find((c: any) => c?.snippet?.authorChannelId?.value === o.accountId && String(c.snippet.textOriginal ?? c.snippet.textDisplay).trim() === o.oldText.trim())?.id;
      if (!id) throw new ProviderError("rejected", "SudoHook could not find the old comment on YouTube. Change it there.");
    }
    if (!o.text) {
      const r = await hit("YouTube", `${API}/comments?${form({ id })}`, { method: "DELETE", headers: bearer(o.tokens.access) });
      if (r.status !== 204 && r.status !== 404) throw ytProblem(r, "to remove the comment");
      return "";
    }
    const r = await hit("YouTube", `${API}/comments?part=snippet`, { method: "PUT", headers: bearer(o.tokens.access, { "Content-Type": "application/json" }), body: JSON.stringify({ id, snippet: { textOriginal: o.text } }) });
    if (r.status !== 200) throw ytProblem(r, "the new comment");
    return String(id);
  },

  async publish(_env, o): Promise<PublishResult> {
    const videos = o.media.filter((m) => m.mime.startsWith("video/"));
    if (videos.length !== 1 || o.media.length !== 1) throw new ProviderError("rejected", "YouTube needs exactly one video.");
    const m = videos[0];
    const title = clean(String(o.options.title || o.text.split("\n")[0] || ""), 100);
    if (!title) throw new ProviderError("rejected", "YouTube needs a title.");
    const privacy = PRIVACY.includes(o.options.privacy) ? o.options.privacy : "public";
    const meta = {
      snippet: { title, description: clean(o.text, 5000), categoryId: /^\d{1,3}$/.test(String(o.options.category ?? "")) ? String(o.options.category) : "22" },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, embeddable: true },
    };
    const f = await m.open();
    // Resumable upload: first the description of the video, then the file itself in one go.
    const start = await hit("YouTube", `${UPLOAD}?${form({ uploadType: "resumable", part: "snippet,status" })}`, {
      method: "POST",
      headers: bearer(o.tokens.access, { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(f.size), "X-Upload-Content-Type": m.mime }),
      body: JSON.stringify(meta),
    });
    const where = start.headers.get("location");
    if (start.status !== 200 || !where?.startsWith("https://")) { await f.body.cancel().catch(() => {}); throw ytProblem(start, "the video"); }
    const up = await hit("YouTube", where, {
      method: "PUT", headers: { "Content-Type": m.mime, "Content-Length": String(f.size) }, body: sized(f.body, f.size),
    }, 10 * 60_000);
    if (![200, 201].includes(up.status) || !up.body?.id) throw ytProblem(up, "the video");
    if (up.body.status?.uploadStatus === "rejected") throw new ProviderError("rejected", `YouTube rejected the video (${up.body.status.rejectionReason ?? "no reason given"}).`);
    const id = String(up.body.id);
    return { id, url: o.options.format === "short" ? `https://youtube.com/shorts/${id}` : `https://youtu.be/${id}` };
  },
};
