/**
 * Mastodon (any server). Free, no review, no developer app to create by hand: SudoHook registers itself on the
 * person's server the first time (POST /api/v1/apps, kept in the mastodon_apps table), then the person logs in on
 * their own server's page (OAuth, PKCE where the server supports it). Mastodon logins do not expire, so there is no
 * refresh token: if the person revokes access, the channel asks to be reconnected.
 * Photos and videos are uploaded first (a video may still be processing: kept as "pending"), then the status is written
 * with an Idempotency-Key so a retry can never post twice.
 */
import { randomToken, seal, unseal } from "../crypto";
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, RemoteAccount, TokenSet, CommentInput } from "../providers";
import { form, hit, safeBase, sleep, type Reply } from "./http";

const SCOPES = "read:accounts write:media write:statuses";
const PROCESSING_LIMIT = 30 * 60_000;
const VISIBILITY = ["public", "unlisted", "private"];

/** "@me@mastodon.social", "https://mastodon.social/@me", "mastodon.social" → the server. */
export function instanceOf(raw: string, local: boolean): string | null {
  let s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (!/^https?:\/\//.test(s)) { s = s.split(/[/?#\s]/)[0]; const at = s.lastIndexOf("@"); if (at >= 0) s = s.slice(at + 1); }
  const base = safeBase(s, local);
  return base ? new URL(base).host : null;
}
export const baseOf = (host: string, local: boolean) => (local && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http://" : "https://") + host;

/** The token carries its server. */
const pack = (h: string, t: string) => JSON.stringify({ h, t });
function unpack(v: string | null | undefined): { h: string; t: string } {
  try { const o = JSON.parse(String(v)); if (o?.h && o?.t) return o; } catch { /* below */ }
  throw new ProviderError("auth", "The Mastodon login can't be read. Connect the account again.");
}

function problem(r: Reply, what: string, host = "Mastodon"): ProviderError {
  const msg = String(r.body?.error_description ?? r.body?.error ?? "").replace(/<[^>]+>/g, "").slice(0, 300);
  if (r.status === 401 || r.status === 403 && /scope|revoked|token|suspend/i.test(msg))
    return new ProviderError("auth", `${host} no longer accepts SudoHook's login. Connect the account again.`);
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `${host} is busy (${r.status}). SudoHook will try again.`);
  return new ProviderError("rejected", `${host} refused ${what}${msg ? `: ${msg}` : ""}.`);
}

/** SudoHook's own registration on one server (made once). */
export async function appFor(env: Env, host: string, redirectUri: string) {
  const old = await env.DB.prepare(`SELECT client_id, client_secret FROM mastodon_apps WHERE host=? AND redirect_uri=?`).bind(host, redirectUri).first<any>();
  const secret = old && await unseal(env, old.client_secret);
  if (old && secret) return { id: String(old.client_id), secret };
  const r = await hit("Mastodon", `${baseOf(host, env.LOCAL === "1")}/api/v1/apps`, { method: "POST", body: form({ client_name: "SudoHook", redirect_uris: redirectUri, scopes: SCOPES, website: env.APP_URL || new URL(redirectUri).origin }) });
  if (r.status !== 200 || !r.body?.client_id || !r.body?.client_secret) {
    if (r.status === 404) throw new ProviderError("rejected", `${host} does not look like a Mastodon server.`, "masto_server");
    throw problem(r, "SudoHook's registration", host);
  }
  await env.DB.prepare(`INSERT OR REPLACE INTO mastodon_apps (host, redirect_uri, client_id, client_secret, created_at) VALUES (?,?,?,?,?)`)
    .bind(host, redirectUri, String(r.body.client_id), await seal(env, String(r.body.client_secret)), Date.now()).run();
  return { id: String(r.body.client_id), secret: String(r.body.client_secret) };
}

/** An uploaded file: sent as a form (Mastodon wants multipart). A video answers 202 while it is processed. */
async function upload(host: string, base: string, t: string, m: OutMedia) {
  const f = await m.open();
  const blob = await new Response(f.body).blob();
  const fd = new FormData();
  fd.append("file", new Blob([blob], { type: m.mime }), `${m.id}.${m.mime.split("/")[1] || "bin"}`);
  if (m.alt) fd.append("description", m.alt.slice(0, 1500));
  const r = await hit(host, `${base}/api/v2/media`, { method: "POST", headers: { Authorization: `Bearer ${t}` }, body: fd }, 300_000);
  if (![200, 202].includes(r.status) || !r.body?.id) throw problem(r, "the file", host);
  return { id: String(r.body.id), done: r.status === 200 };
}
async function isReady(host: string, base: string, t: string, id: string) {
  const r = await hit(host, `${base}/api/v1/media/${id}`, { headers: { Authorization: `Bearer ${t}` } });
  if (r.status === 200) return true;
  if (r.status === 206) return false;
  throw problem(r, "the file", host);
}

export const mastodon: Provider = {
  id: "mastodon",
  kind: "oauth",
  needsInstance: true,
  ready: () => true,

  async authorizeUrl(env, o) {
    const host = instanceOf(o.instance ?? "", env.LOCAL === "1");
    if (!host) throw new ProviderError("rejected", "Type your Mastodon server, for example mastodon.social", "masto_server");
    const app = await appFor(env, host, o.redirectUri);
    return `${baseOf(host, env.LOCAL === "1")}/oauth/authorize?${form({
      client_id: app.id, redirect_uri: o.redirectUri, response_type: "code", scope: SCOPES, state: o.state,
      code_challenge: o.challenge, code_challenge_method: "S256", force_login: "false",
    })}`;
  },

  async exchange(env, o): Promise<{ tokens: TokenSet; accounts: RemoteAccount[] }> {
    const host = instanceOf(o.instance ?? "", env.LOCAL === "1");
    if (!host) throw new ProviderError("rejected", "The Mastodon server is missing.", "masto_server");
    const base = baseOf(host, env.LOCAL === "1");
    const app = await appFor(env, host, o.redirectUri);
    const r = await hit("Mastodon", `${base}/oauth/token`, { method: "POST", body: form({
      grant_type: "authorization_code", code: o.code, client_id: app.id, client_secret: app.secret, redirect_uri: o.redirectUri, code_verifier: o.verifier, scope: SCOPES,
    }) });
    if (r.status !== 200 || !r.body?.access_token) throw new ProviderError("auth", `${host} refused the login code.`);
    if (!String(r.body.scope ?? SCOPES).includes("write:statuses")) throw new ProviderError("auth", "Posting was not allowed on the Mastodon page.");
    const t = String(r.body.access_token);
    const me = await hit("Mastodon", `${base}/api/v1/accounts/verify_credentials`, { headers: { Authorization: `Bearer ${t}` } });
    if (me.status !== 200 || !me.body?.id) throw problem(me, "the login", host);
    const a = me.body;
    return {
      tokens: { access: pack(host, t), refresh: null, expiresAt: null },
      accounts: [{
        id: `${host}:${a.id}`, name: String(a.display_name || a.username).slice(0, 80), handle: `${a.username}@${host}`,
        avatar: typeof a.avatar === "string" && a.avatar.startsWith("https://") ? a.avatar : "",
      }],
    };
  },

  /** Mastodon logins don't expire. If one stopped working, the person has to log in again. */
  async refresh() { throw new ProviderError("auth", "Connect the Mastodon account again."); },

  async edit(env, o) {
    const { h: host, t } = unpack(o.tokens.access);
    const url = `${baseOf(host, env.LOCAL === "1")}/api/v1/statuses/${encodeURIComponent(o.externalId)}`;
    const headers = { Authorization: `Bearer ${t}`, "Content-Type": "application/json" };
    // An edit replaces the whole post: keep its files, warning and language.
    let old = await hit(host, url, { headers });
    // Our login may write posts but not read them back. A public post can be read by anyone.
    if (old.status === 401 || old.status === 403) old = await hit(host, url, {});
    if (old.status !== 200) throw problem(old, "the change", host);
    const r = await hit(host, url, { method: "PUT", headers, body: JSON.stringify({
      status: o.text, media_ids: (old.body.media_attachments ?? []).map((m: any) => m.id),
      spoiler_text: old.body.spoiler_text ?? "", sensitive: !!old.body.sensitive, ...(old.body.language ? { language: old.body.language } : {}),
    }) });
    if (r.status !== 200) throw problem(r, "the change", host);
  },

  async stats(env, o) {
    const { h: host, t } = unpack(o.tokens.access);
    const url = `${baseOf(host, env.LOCAL === "1")}/api/v1/statuses/${encodeURIComponent(o.externalId)}`;
    let r = await hit(host, url, { headers: { Authorization: `Bearer ${t}` } });
    if (r.status === 401 || r.status === 403) r = await hit(host, url, {});   // same reason as in edit
    if (r.status !== 200) throw problem(r, "the numbers", host);
    return { likes: r.body.favourites_count, comments: r.body.replies_count, shares: r.body.reblogs_count };
  },

  async remove(env, o) {
    const { h: host, t } = unpack(o.tokens.access);
    const r = await hit(host, `${baseOf(host, env.LOCAL === "1")}/api/v1/statuses/${encodeURIComponent(o.externalId)}`, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } });
    if (r.status !== 200 && r.status !== 404) throw problem(r, "to delete the post", host);
  },

  async comment(env, o: CommentInput) {
    const { h: host, t } = unpack(o.tokens.access);
    const visibility = VISIBILITY.includes(o.options.privacy) ? o.options.privacy : "public";
    const r = await hit(host, `${baseOf(host, env.LOCAL === "1")}/api/v1/statuses`, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: o.text, in_reply_to_id: o.postId, visibility }) });
    if (r.status !== 200 || !r.body?.id) throw problem(r, "the comment", host);
    return String(r.body.id);
  },

  async readComments(env, o) {
    const { h: host } = unpack(o.tokens.access);
    // Replies under a public post can be read by anyone (our login is not allowed to read).
    const r = await hit(host, `${baseOf(host, env.LOCAL === "1")}/api/v1/statuses/${encodeURIComponent(o.postId)}/context`, {});
    if (r.status !== 200) throw problem(r, "to show the replies", host);
    const all: any[] = r.body?.descendants ?? [];
    const mine = (d: any) => `${host}:${d.account?.id}` === o.accountId;
    const plain = (html: string) => String(html ?? "").replace(/<br ?\/?>|<\/p>\s*<p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
    const direct = all.filter((d) => d.in_reply_to_id === o.postId);
    const ours = new Set(direct.filter(mine).map((d) => d.id));
    // Direct replies, and what others answer under our own comment.
    const shown = [...direct, ...all.filter((d) => ours.has(d.in_reply_to_id) && !mine(d))];
    return shown.map((d) => {
      const answer = mine(d) ? null : all.find((a) => a.in_reply_to_id === d.id && mine(a));
      return { id: String(d.id), author: String(d.account?.display_name || d.account?.acct || "?"), text: plain(d.content), at: Date.parse(d.created_at) || Date.now(),
        reply: answer ? plain(answer.content).replace(/^@\S+\s+/, "") : undefined, mine: mine(d) };
    });
  },

  async replyComment(env, o) {
    const { h: host, t } = unpack(o.tokens.access);
    const base = baseOf(host, env.LOCAL === "1");
    const c = await hit(host, `${base}/api/v1/statuses/${encodeURIComponent(o.commentId)}`, {});
    if (c.status !== 200) throw problem(c, "the reply", host);
    const r = await hit(host, `${base}/api/v1/statuses`, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify({ status: `@${c.body.account.acct} ${o.text}`, in_reply_to_id: o.commentId, visibility: c.body.visibility }) });
    if (r.status !== 200) throw problem(r, "the reply", host);
  },

  async editComment(env, o) {
    const { h: host, t } = unpack(o.tokens.access);
    if (!o.oldText) return o.text ? String(await mastodon.comment!(env, { tokens: o.tokens, accountId: o.accountId, postId: o.postId, text: o.text, options: o.options })) : "";
    let id = o.commentId;
    if (!id) {
      // The replies under a public post can be read by anyone: ours is the direct reply from this account.
      const r = await hit(host, `${baseOf(host, env.LOCAL === "1")}/api/v1/statuses/${encodeURIComponent(o.postId)}/context`, {});
      id = (r.body?.descendants ?? []).find((d: any) => d.in_reply_to_id === o.postId && `${host}:${d.account?.id}` === o.accountId)?.id;
      if (!id) throw new ProviderError("rejected", `SudoHook could not find the old comment on ${host}. Change it there.`);
    }
    if (o.text) await mastodon.edit!(env, { tokens: o.tokens, accountId: o.accountId, externalId: id, text: o.text, title: "", video: false });
    else await mastodon.remove!(env, { tokens: o.tokens, accountId: o.accountId, externalId: id });
    return o.text ? id : "";
  },

  async publish(env, o: PublishInput): Promise<PublishResult> {
    const { h: host, t } = unpack(o.tokens.access);
    const base = baseOf(host, env.LOCAL === "1");
    const videos = o.media.filter((m) => m.mime.startsWith("video/"));
    const photos = o.media.filter((m) => m.mime.startsWith("image/"));
    if (videos.length && photos.length) throw new ProviderError("rejected", "Mastodon can't mix photos and a video in one post.");
    if (videos.length > 1 || photos.length > 4) throw new ProviderError("rejected", "Mastodon takes up to 4 photos or 1 video per post.");
    if (!o.text.trim() && !o.media.length) throw new ProviderError("rejected", "Mastodon needs some text or a file.");

    // First time: send the files. Later times (video processing): ask whether they are ready.
    const key: string = o.pending?.key ?? randomToken(16);
    const since: number = o.pending?.since ?? Date.now();
    let ids: string[] = o.pending?.ids, wait: string[] = o.pending?.wait ?? [];
    if (!ids) {
      ids = []; wait = [];
      for (const m of o.media) { const u = await upload(host, base, t, m); ids.push(u.id); if (!u.done) wait.push(u.id); }
    }
    for (const id of [...wait]) {
      let ok = false;
      for (let i = 0; i < 4 && !ok; i++) { ok = await isReady(host, base, t, id); if (!ok && i < 3) await sleep(3000); }
      if (ok) { wait = wait.filter((w) => w !== id); continue; }
      {
        if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", `${host} took too long to process the video.`);
        return { pending: { ids, wait, key, since }, note: `${host} is processing the video` };
      }
    }
    const body: any = { status: o.text, visibility: VISIBILITY.includes(o.options.privacy) ? o.options.privacy : "public" };
    if (ids.length) body.media_ids = ids;
    if (typeof o.options.lang === "string" && /^[a-z]{2}$/.test(o.options.lang)) body.language = o.options.lang;
    if (typeof o.options.warning === "string" && o.options.warning.trim()) { body.spoiler_text = o.options.warning.slice(0, 200); body.sensitive = true; }
    const r = await hit(host, `${base}/api/v1/statuses`, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body) });
    if (r.status !== 200 || !r.body?.id) throw problem(r, "the post", host);
    return { id: String(r.body.id), url: typeof r.body.url === "string" && r.body.url.startsWith("https://") || typeof r.body.url === "string" && env.LOCAL === "1" ? r.body.url : `${base}/web/statuses/${r.body.id}` };
  },
};
