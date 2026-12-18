/**
 * TikTok (Content Posting API, "direct post"). Needs TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET. Until TikTok has
 * audited the app, every post stays private ("only me"). Videos are sent in chunks; photos are downloaded by TikTok
 * from SudoHook, which needs your domain verified in the TikTok developer app.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { Provider, PublishInput, PublishResult, TokenSet } from "../providers";
import { form, hit, slicer, sleep, type Reply } from "./http";

const API = "https://open.tiktokapis.com/v2";
const CHUNK = 20 * 1024 * 1024;
const PROCESSING_LIMIT = 30 * 60_000;

function problem(r: Reply, what: string): ProviderError {
  const code = String(r.body?.error?.code ?? r.body?.error ?? "");
  const msg = String(r.body?.error?.message ?? r.body?.error_description ?? "").slice(0, 300);
  if (r.status === 401 || ["access_token_invalid", "scope_not_authorized", "invalid_grant"].includes(code))
    return new ProviderError("auth", "TikTok no longer accepts SudoHook's login. Connect the account again.");
  if (code === "rate_limit_exceeded" || r.status === 429 || r.status >= 500) return new ProviderError("temporary", "TikTok is busy. SudoHook will try again.");
  if (code === "unaudited_client_can_only_post_to_private_accounts")
    return new ProviderError("rejected", "Until TikTok has audited SudoHook, your TikTok account must be private to receive posts.");
  if (code.startsWith("spam_risk")) return new ProviderError("rejected", "TikTok's daily posting limit is reached for this account. Try tomorrow.");
  return new ProviderError("rejected", `TikTok refused ${what}${msg || code ? `: ${msg || code}` : ""}.`);
}
const ok = (r: Reply) => r.status === 200 && (!r.body?.error?.code || r.body.error.code === "ok");

const tokens = (b: any): TokenSet => ({ access: String(b.access_token), refresh: String(b.refresh_token), expiresAt: Date.now() + (Number(b.expires_in) || 86400) * 1000 });
const tokenCall = (env: Env, params: Record<string, string>) =>
  hit("TikTok", `${API}/oauth/token/`, { method: "POST", body: form({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, ...params }) });

async function call(t: string, path: string, body: unknown, what: string) {
  const r = await hit("TikTok", `${API}/${path}`, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(body) });
  if (!ok(r)) throw problem(r, what);
  return r.body?.data ?? {};
}

/** How TikTok wants a video cut: whole chunks of 20 MB, the last one taking the remainder. */
export function chunks(size: number) {
  const chunk = Math.min(size, CHUNK), count = Math.max(1, Math.floor(size / chunk));
  return Array.from({ length: count }, (_, i) => ({ first: i * chunk, last: i === count - 1 ? size - 1 : (i + 1) * chunk - 1 }));
}

async function send(t: string, o: PublishInput) {
  const videos = o.media.filter((m) => m.mime.startsWith("video/"));
  if (videos.length && videos.length !== o.media.length) throw new ProviderError("rejected", "TikTok can't mix photos and a video in one post.");
  if (!o.media.length || videos.length > 1) throw new ProviderError("rejected", "TikTok needs one video, or photos.");
  // TikTok asks apps to read what this creator may do before every post.
  const creator = await call(t, "post/publish/creator_info/query/", {}, "the post");
  const allowed: string[] = creator.privacy_level_options ?? ["SELF_ONLY"];
  const wanted = o.options.privacy === "private" ? "SELF_ONLY" : "PUBLIC_TO_EVERYONE";
  const post_info = { privacy_level: allowed.includes(wanted) ? wanted : allowed[allowed.length - 1], disable_comment: false, disable_duet: false, disable_stitch: false };

  if (!videos.length) {
    if (o.media.some((m) => !m.publicUrl.startsWith("https://"))) throw new ProviderError("rejected", "TikTok downloads photos from SudoHook, so SudoHook must be online (https) to post them.");
    const d = await call(t, "post/publish/content/init/", {
      media_type: "PHOTO", post_mode: "DIRECT_POST",
      post_info: { privacy_level: post_info.privacy_level, disable_comment: false, title: String(o.options.title ?? "").slice(0, 90), description: o.text.slice(0, 4000) },
      source_info: { source: "PULL_FROM_URL", photo_images: o.media.map((m) => m.publicUrl), photo_cover_index: 0 },
    }, "the photos");
    return String(d.publish_id);
  }
  const f = await videos[0].open();
  const cut = chunks(f.size);
  const d = await call(t, "post/publish/video/init/", {
    post_info: { ...post_info, title: o.text.slice(0, 2200), ...(o.options.coverAt ? { video_cover_timestamp_ms: Math.round(Number(o.options.coverAt) * 1000) } : {}) },
    source_info: { source: "FILE_UPLOAD", video_size: f.size, chunk_size: Math.min(f.size, CHUNK), total_chunk_count: cut.length },
  }, "the video");
  if (!d.upload_url || !d.publish_id) throw new ProviderError("rejected", "TikTok did not accept the video.");
  const next = slicer(f.body);
  for (const c of cut) {
    const r = await hit("TikTok", d.upload_url, { method: "PUT", headers: { "Content-Type": videos[0].mime, "Content-Range": `bytes ${c.first}-${c.last}/${f.size}` }, body: await next(c.last - c.first + 1) }, 300_000);
    if (![200, 201, 206].includes(r.status)) throw problem(r, "the video");
  }
  return String(d.publish_id);
}

export const tiktok: Provider = {
  id: "tiktok",
  kind: "oauth",
  ready: (env) => !!(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET),

  authorizeUrl(env, o) {
    return `https://www.tiktok.com/v2/auth/authorize/?${form({ client_key: env.TIKTOK_CLIENT_KEY, scope: "user.info.basic,video.publish,video.upload", response_type: "code", redirect_uri: o.redirectUri, state: o.state })}`;
  },

  async exchange(env, o) {
    const r = await tokenCall(env, { code: o.code, grant_type: "authorization_code", redirect_uri: o.redirectUri });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "TikTok refused the login code.");
    const me = await hit("TikTok", `${API}/user/info/?fields=open_id,display_name,avatar_url`, { headers: { Authorization: `Bearer ${r.body.access_token}` } });
    if (!ok(me)) throw problem(me, "the login");
    const u = me.body?.data?.user ?? {};
    return { tokens: tokens(r.body), accounts: [{ id: String(u.open_id ?? r.body.open_id), name: String(u.display_name || "TikTok").slice(0, 80), handle: "", avatar: String(u.avatar_url ?? "").startsWith("https://") ? u.avatar_url : "" }] };
  },

  async refresh(env, refreshToken) {
    const r = await tokenCall(env, { grant_type: "refresh_token", refresh_token: refreshToken });
    if (r.status !== 200 || !r.body?.access_token) {
      const e = problem(r, "the login");
      throw e.kind === "temporary" ? e : new ProviderError("auth", "Connect the TikTok account again.");
    }
    return tokens(r.body);
  },

  async publish(_env, o: PublishInput): Promise<PublishResult> {
    const t = o.tokens.access;
    const id: string = o.pending?.publish ?? (await send(t, o));
    const since: number = o.pending?.since ?? Date.now();
    for (let i = 0; i < 5; i++) {
      const s = await call(t, "post/publish/status/fetch/", { publish_id: id }, "the post");
      if (s.status === "PUBLISH_COMPLETE") return { id: String(s.publicaly_available_post_id?.[0] ?? id) };
      if (s.status === "FAILED") throw new ProviderError("rejected", `TikTok could not publish the post${s.fail_reason ? ` (${s.fail_reason})` : ""}.`);
      if (i < 4) await sleep(4000);
    }
    if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "TikTok took too long to process the post.");
    return { pending: { publish: id, since }, note: "TikTok is processing the post" };
  },
};
