/**
 * Pinterest (API v5). Each board becomes a channel. Needs PINTEREST_APP_ID and PINTEREST_APP_SECRET. While the app
 * has only "trial access", its Pins are visible to their author alone.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, TokenSet } from "../providers";
import { form, hit, sleep, type Reply } from "./http";

const API = "https://api.pinterest.com/v5";
const SCOPES = "boards:read,pins:read,pins:write,user_accounts:read";
const PROCESSING_LIMIT = 30 * 60_000;

function problem(r: Reply, what: string): ProviderError {
  const msg = String(r.body?.message ?? "").slice(0, 300);
  if (r.status === 401) return new ProviderError("auth", "Pinterest no longer accepts SudoHook's login. Connect the account again.");
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `Pinterest is busy (${r.status}). SudoHook will try again.`);
  return new ProviderError("rejected", `Pinterest refused ${what}${msg ? `: ${msg}` : ""}.`);
}
const bearer = (t: string, json = true) => ({ Authorization: `Bearer ${t}`, ...(json ? { "Content-Type": "application/json" } : {}) });
const tokenCall = (env: Env, params: Record<string, string>) =>
  hit("Pinterest", `${API}/oauth/token`, { method: "POST", headers: { Authorization: `Basic ${btoa(`${env.PINTEREST_APP_ID}:${env.PINTEREST_APP_SECRET}`)}` }, body: form(params) });
const tokens = (b: any, old?: string): TokenSet => ({ access: String(b.access_token), refresh: b.refresh_token ?? old ?? null, expiresAt: Date.now() + (Number(b.expires_in) || 2592000) * 1000 });

function link(m: OutMedia) {
  if (!m.publicUrl.startsWith("https://")) throw new ProviderError("rejected", "Pinterest downloads the picture from SudoHook, so SudoHook must be online (https) to post there.");
  return m.publicUrl;
}

/** A video is registered, uploaded to Pinterest's storage, then processed. */
async function upload(t: string, m: OutMedia) {
  const reg = await hit("Pinterest", `${API}/media`, { method: "POST", headers: bearer(t), body: JSON.stringify({ media_type: "video" }) });
  if (reg.status >= 300 || !reg.body?.upload_url) throw problem(reg, "the video");
  const f = await m.open();
  const fd = new FormData();
  for (const [k, v] of Object.entries(reg.body.upload_parameters ?? {})) fd.append(k, String(v));
  fd.append("file", new Blob([await new Response(f.body).arrayBuffer()], { type: m.mime }), "video.mp4");
  const up = await hit("Pinterest", reg.body.upload_url, { method: "POST", body: fd }, 300_000);
  if (up.status >= 300) throw problem(up, "the video");
  return String(reg.body.media_id);
}

export const pinterest: Provider = {
  id: "pinterest",
  kind: "oauth",
  ready: (env) => !!(env.PINTEREST_APP_ID && env.PINTEREST_APP_SECRET),

  authorizeUrl(env, o) {
    return `https://www.pinterest.com/oauth/?${form({ client_id: env.PINTEREST_APP_ID, redirect_uri: o.redirectUri, response_type: "code", scope: SCOPES, state: o.state })}`;
  },

  async exchange(env, o) {
    const r = await tokenCall(env, { grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, continuous_refresh: "true" });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "Pinterest refused the login code.");
    const t = String(r.body.access_token);
    const me = await hit("Pinterest", `${API}/user_account`, { headers: bearer(t, false) });
    if (me.status !== 200) throw problem(me, "the login");
    const boards = await hit("Pinterest", `${API}/boards?page_size=25`, { headers: bearer(t, false) });
    if (boards.status !== 200) throw problem(boards, "the boards");
    const items: any[] = boards.body?.items ?? [];
    if (!items.length) throw new ProviderError("rejected", "This Pinterest account has no board yet. Make one on Pinterest first.");
    const avatar = String(me.body?.profile_image ?? "").startsWith("https://") ? me.body.profile_image : "";
    return { tokens: tokens(r.body), accounts: items.map((b) => ({ id: String(b.id), name: String(b.name).slice(0, 80), handle: String(me.body?.username ?? ""), avatar })) };
  },

  async refresh(env, refreshToken) {
    const r = await tokenCall(env, { grant_type: "refresh_token", refresh_token: refreshToken });
    if (r.status !== 200 || !r.body?.access_token) {
      const e = problem(r, "the login");
      throw e.kind === "temporary" ? e : new ProviderError("auth", "Connect the Pinterest account again.");
    }
    return tokens(r.body, refreshToken);
  },

  async edit(_env, o) {
    const r = await hit("Pinterest", `${API}/pins/${encodeURIComponent(o.externalId)}`, { method: "PATCH", headers: bearer(o.tokens.access), body: JSON.stringify({ description: o.text.slice(0, 800), ...(o.title ? { title: o.title.slice(0, 100) } : {}) }) });
    if (r.status !== 200) throw problem(r, "the change");
  },

  async stats(_env, o) {
    const r = await hit("Pinterest", `${API}/pins/${encodeURIComponent(o.externalId)}?pin_metrics=true`, { headers: bearer(o.tokens.access) });
    const m = r.body?.pin_metrics?.lifetime_metrics;
    if (r.status !== 200 || !m) throw problem(r, "the numbers");
    return { views: m.impression, likes: m.reaction, comments: m.comment, saves: m.save, clicks: (m.pin_click ?? 0) + (m.outbound_click ?? 0) };
  },

  async remove(_env, o) {
    const r = await hit("Pinterest", `${API}/pins/${encodeURIComponent(o.externalId)}`, { method: "DELETE", headers: bearer(o.tokens.access) });
    if (r.status >= 300 && r.status !== 404) throw problem(r, "to delete the pin");
  },

  async publish(_env, o: PublishInput): Promise<PublishResult> {
    const t = o.tokens.access;
    if (o.media.length !== 1) throw new ProviderError("rejected", "A Pin needs exactly one photo or video.");
    const m = o.media[0];
    let source: any;
    if (m.mime.startsWith("video/")) {
      const id: string = o.pending?.media ?? (await upload(t, m));
      const since: number = o.pending?.since ?? Date.now();
      let st = "";
      for (let i = 0; i < 6; i++) {
        const r = await hit("Pinterest", `${API}/media/${id}`, { headers: bearer(t, false) });
        if (r.status !== 200) throw problem(r, "the video");
        st = String(r.body?.status ?? "");
        if (st === "succeeded" || st === "failed") break;
        if (i < 5) await sleep(4000);
      }
      if (st === "failed") throw new ProviderError("rejected", "Pinterest could not process the video.");
      if (st !== "succeeded") {
        if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "Pinterest took too long to process the video.");
        return { pending: { media: id, since }, note: "Pinterest is processing the video" };
      }
      source = { source_type: "video_id", media_id: id, cover_image_key_frame_time: Math.max(0, Number(o.options.coverAt) || 0) };
    } else source = { source_type: "image_url", url: link(m) };
    const r = await hit("Pinterest", `${API}/pins`, { method: "POST", headers: bearer(t), body: JSON.stringify({
      board_id: o.accountId, title: String(o.options.title ?? "").slice(0, 100) || undefined, description: o.text.slice(0, 800),
      link: typeof o.options.link === "string" && o.options.link.startsWith("https://") ? o.options.link : undefined, alt_text: m.alt?.slice(0, 500) || undefined, media_source: source,
    }) });
    if (r.status !== 201 || !r.body?.id) throw problem(r, "the Pin");
    return { id: String(r.body.id), url: `https://www.pinterest.com/pin/${r.body.id}/` };
  },
};
