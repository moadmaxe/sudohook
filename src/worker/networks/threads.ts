/**
 * Threads (Meta's Threads API). Like Instagram: SudoHook creates a container pointing at a public link to the file,
 * Threads processes it, then SudoHook publishes it. Needs THREADS_APP_ID and THREADS_APP_SECRET.
 */
import { ProviderError } from "../errors";
import type { OutMedia, Provider, PublishInput, PublishResult, TokenSet, CommentInput } from "../providers";
import { form, hit, sleep, type Reply } from "./http";

const GRAPH = "https://graph.threads.net";
const api = (path: string) => `${GRAPH}/v1.0/${path}`;
const DAY = 86400_000;
const PROCESSING_LIMIT = 30 * 60_000;

export function thProblem(r: Reply, what: string): ProviderError {
  const e = r.body?.error ?? {};
  const code = Number(e.code);
  const msg = String(e.error_user_msg || e.message || r.body?.error_message || "").slice(0, 300);
  if (code === 190 || r.status === 401) return new ProviderError("auth", "Threads no longer accepts SudoHook's login. Connect the account again.");
  if (code === 10 || (code >= 200 && code < 300)) return new ProviderError("auth", "Threads says SudoHook lacks a permission. Connect the account again.");
  if ([1, 2, 4, 17, 32, 613].includes(code) || e.is_transient || r.status === 429 || r.status >= 500) return new ProviderError("temporary", "Threads is busy. SudoHook will try again.");
  return new ProviderError("rejected", `Threads refused ${what}${msg ? `: ${msg}` : ""}.`);
}
const long = (b: any): TokenSet => ({ access: String(b.access_token), refresh: String(b.access_token), expiresAt: Date.now() + Math.max((Number(b.expires_in) || 5184000) * 1000, 8 * DAY) - 7 * DAY });

function file(m: OutMedia) {
  if (!m.publicUrl.startsWith("https://")) throw new ProviderError("rejected", "Threads downloads the file from SudoHook, so SudoHook must be online (https) to post there.");
  return m.mime.startsWith("video/") ? { media_type: "VIDEO", video_url: m.publicUrl, alt_text: m.alt } : { media_type: "IMAGE", image_url: m.publicUrl, alt_text: m.alt };
}

export const threads: Provider = {
  id: "threads",
  kind: "oauth",
  ready: (env) => !!(env.THREADS_APP_ID && env.THREADS_APP_SECRET),

  authorizeUrl(env, o) {
    return `https://threads.net/oauth/authorize?${form({ client_id: env.THREADS_APP_ID, redirect_uri: o.redirectUri, scope: "threads_basic,threads_content_publish,threads_manage_replies,threads_delete,threads_manage_insights", response_type: "code", state: o.state })}`;
  },

  async exchange(env, o) {
    const r = await hit("Threads", `${GRAPH}/oauth/access_token`, { method: "POST", body: form({ client_id: env.THREADS_APP_ID, client_secret: env.THREADS_APP_SECRET, grant_type: "authorization_code", redirect_uri: o.redirectUri, code: o.code.replace(/#_$/, "") }) });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", "Threads refused the login code.");
    const l = await hit("Threads", `${GRAPH}/access_token?${form({ grant_type: "th_exchange_token", client_secret: env.THREADS_APP_SECRET, access_token: r.body.access_token })}`);
    if (l.status !== 200 || !l.body?.access_token) throw thProblem(l, "the login");
    const me = await hit("Threads", `${api("me")}?${form({ fields: "id,username,name,threads_profile_picture_url", access_token: l.body.access_token })}`);
    if (me.status !== 200 || !me.body?.id) throw thProblem(me, "the login");
    const b = me.body;
    return { tokens: long(l.body), accounts: [{ id: String(b.id), name: String(b.name || b.username).slice(0, 80), handle: String(b.username ?? ""), avatar: String(b.threads_profile_picture_url ?? "").startsWith("https://") ? b.threads_profile_picture_url : "" }] };
  },

  async refresh(_env, token) {
    const r = await hit("Threads", `${GRAPH}/refresh_access_token?${form({ grant_type: "th_refresh_token", access_token: token })}`);
    if (r.status !== 200 || !r.body?.access_token) {
      const e = thProblem(r, "the login");
      throw e.kind === "temporary" ? e : new ProviderError("auth", "Connect the Threads account again.");
    }
    return long(r.body);
  },

  async stats(_env, o) {
    const r = await hit("Threads", `${api(encodeURIComponent(o.externalId))}/insights?${form({ metric: "views,likes,replies,reposts,quotes", access_token: o.tokens.access })}`);
    if (r.status !== 200) throw thProblem(r, "the numbers");
    const n = (k: string) => Number((r.body?.data ?? []).find((d: any) => d.name === k)?.values?.[0]?.value ?? 0);
    return { views: n("views"), likes: n("likes"), comments: n("replies"), shares: n("reposts") + n("quotes") };
  },

  async remove(_env, o) {
    const r = await hit("Threads", `${api(encodeURIComponent(o.externalId))}?${form({ access_token: o.tokens.access })}`, { method: "DELETE" });
    if (r.status !== 200 && r.status !== 404) throw thProblem(r, "to delete the post");
  },

  async comment(_env, o: CommentInput) {
    const access_token = o.tokens.access;
    const c = await hit("Threads", api(`${o.accountId}/threads`), { method: "POST", body: form({ media_type: "TEXT", text: o.text, reply_to_id: o.postId, access_token }) });
    if (c.status !== 200 || !c.body?.id) throw thProblem(c, "the comment");
    const r = await hit("Threads", api(`${o.accountId}/threads_publish`), { method: "POST", body: form({ creation_id: String(c.body.id), access_token }) });
    if (r.status !== 200 || !r.body?.id) throw thProblem(r, "the comment");
  },

  async publish(_env, o: PublishInput): Promise<PublishResult> {
    const access_token = o.tokens.access, me = o.accountId;
    const make = async (params: Record<string, any>) => {
      const r = await hit("Threads", api(`${me}/threads`), { method: "POST", body: form({ ...params, access_token }) });
      if (r.status !== 200 || !r.body?.id) throw thProblem(r, "the post");
      return String(r.body.id);
    };
    const status = async (id: string) => {
      const r = await hit("Threads", `${api(id)}?${form({ fields: "status,error_message", access_token })}`);
      if (r.status !== 200) throw thProblem(r, "the file");
      const s = String(r.body?.status ?? "");
      if (s === "ERROR" || s === "EXPIRED") throw new ProviderError("rejected", `Threads could not process the file${r.body?.error_message ? ` (${r.body.error_message})` : ""}.`);
      return s;
    };
    const wait = async (id: string, tries: number) => {
      let s = "";
      for (let i = 0; i < tries; i++) { s = await status(id); if (s !== "IN_PROGRESS") break; if (i < tries - 1) await sleep(4000); }
      return s;
    };
    let container: string = o.pending?.container;
    const since: number = o.pending?.since ?? Date.now();
    if (!container) {
      if (!o.media.length) {
        if (!o.text.trim()) throw new ProviderError("rejected", "Threads needs some text or a file.");
        container = await make({ media_type: "TEXT", text: o.text });
      } else if (o.media.length === 1) container = await make({ ...file(o.media[0]), text: o.text });
      else {
        if (o.media.length > 20) throw new ProviderError("rejected", "Threads takes up to 20 files in one post.");
        const children: string[] = [];
        for (const m of o.media) children.push(await make({ ...file(m), is_carousel_item: true }));
        for (const id of children) if ((await wait(id, 8)) === "IN_PROGRESS") throw new ProviderError("temporary", "Threads is still processing a file. SudoHook will try again.");
        container = await make({ media_type: "CAROUSEL", children: children.join(","), text: o.text });
      }
    }
    const s = o.media.length ? await wait(container, 6) : "FINISHED";
    if (s === "IN_PROGRESS") {
      if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "Threads took too long to process the file.");
      return { pending: { container, since }, note: "Threads is processing the file" };
    }
    if (s === "PUBLISHED") return { id: container };
    const pub = await hit("Threads", api(`${me}/threads_publish`), { method: "POST", body: form({ creation_id: container, access_token }) });
    if (pub.status !== 200 || !pub.body?.id) throw thProblem(pub, "the post");
    const id = String(pub.body.id);
    const pl = await hit("Threads", `${api(id)}?${form({ fields: "permalink", access_token })}`).catch(() => null);
    return { id, url: pl?.status === 200 && typeof pl.body?.permalink === "string" ? pl.body.permalink : undefined };
  },
};
