/**
 * SudoHook's own OAuth 2.1 sign-in for AI apps (Claude, ChatGPT, Cursor...), as the MCP authorization spec asks:
 * public clients only, PKCE S256, a client is either registered (RFC 7591) or names itself by the https address of its
 * metadata file (Client ID Metadata Document). The person approves on SudoHook's own page; the app only gets tokens
 * for one workspace, stored here as hashes. Revoked from the "Connect your AI" page.
 */
import { Hono, type Context } from "hono";
import { randomToken, sha256, sha256b64 } from "./crypto";
import { atLeast, fail, parse, read, str, uid } from "./util";
import type { Ctx, Env, Role } from "./types";

const HOUR = 3600_000, DAY = 24 * HOUR;
export const ACCESS_SECONDS = 3600;
const REFRESH = 90 * DAY;

/** Which plans let an AI schedule, publish and reply. Every plan can connect one, to read and to write drafts. */
export const aiCanSchedule = (plan: string) => plan !== "free";

export const mcpUrl = (origin: string) => `${origin}/mcp`;

/* ---------- where an app may be sent back to ---------- */
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
export function okRedirect(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  let u: URL;
  try { u = new URL(value); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return LOOPBACK.includes(u.hostname); // a program on the person's own computer
  return !["javascript:", "data:", "file:", "vbscript:", "blob:", "about:", "ws:", "wss:", "ftp:"].includes(u.protocol); // cursor://, vscode://...
}
/** Exact, except that a program on the person's computer picks a different port each time. */
export function sameRedirect(registered: string[], given: string) {
  if (registered.includes(given)) return true;
  if (!okRedirect(given)) return false;
  const g = new URL(given);
  if (g.protocol !== "http:") return false;
  return registered.some((r) => { try { const u = new URL(r); return u.protocol === "http:" && LOOPBACK.includes(u.hostname) && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search; } catch { return false; } });
}

/** Which logo to show. A web address is believed for what it is; only a program on the computer is taken by its name. */
export function aiKind(name: string, redirect: string): { kind: string; host: string } {
  const u = new URL(redirect);
  const on = (...d: string[]) => d.some((x) => u.hostname === x || u.hostname.endsWith(`.${x}`));
  const byName = /claude/i.test(name) ? "claude" : /chatgpt|openai|codex/i.test(name) ? "chatgpt" : /cursor/i.test(name) ? "cursor" : "other";
  if (u.protocol === "https:") return { kind: on("claude.ai", "claude.com") ? "claude" : on("chatgpt.com", "openai.com") ? "chatgpt" : on("cursor.com", "cursor.sh") ? "cursor" : "other", host: u.hostname };
  if (u.protocol === "http:") return { kind: byName, host: "localhost" };
  return { kind: u.protocol === "cursor:" ? "cursor" : byName, host: u.protocol };
}

/* ---------- clients ---------- */
interface Client { id: string; name: string; redirects: string[] }

/** Only a public web address is ever fetched (never this computer, a private network or a bare number). */
function metadataUrl(env: Env, value: string) {
  let u: URL;
  try { u = new URL(value); } catch { return null; }
  if (env.LOCAL === "1" && u.protocol === "http:" && u.hostname === "127.0.0.1") return u; // the tests' pretend app
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.hash || u.pathname === "/") return null;
  const h = u.hostname;
  if (!h.includes(".") || h.startsWith("[") || /^[\d.]+$/.test(h) || /\.(local|internal|localhost|test|lan)\.?$/i.test(h)) return null;
  return u;
}

async function findClient(env: Env, id: string): Promise<Client | null> {
  if (!id || id.length > 500) return null;
  const row = await env.DB.prepare(`SELECT name, redirect_uris, fetched_at FROM ai_clients WHERE id=?`).bind(id).first<{ name: string; redirect_uris: string; fetched_at: number }>();
  const known = row ? { id, name: row.name, redirects: parse<string[]>(row.redirect_uris, []) } : null;
  if (!/^https?:\/\//.test(id)) return known;
  if (known && row!.fetched_at > Date.now() - HOUR) return known;
  const url = metadataUrl(env, id);
  if (!url) return null;
  try {
    const res = await fetch(url.toString(), { headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
    const body = res.ok ? await res.text() : "";
    if (!body || body.length > 20_000) return known;
    const doc = JSON.parse(body);
    if (doc.client_id !== id || !Array.isArray(doc.redirect_uris)) return known;
    const redirects = doc.redirect_uris.filter(okRedirect).slice(0, 20);
    if (!redirects.length) return known;
    const name = str(doc.client_name, 80) || url.hostname;
    await env.DB.prepare(`INSERT INTO ai_clients (id, name, redirect_uris, fetched_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, redirect_uris=excluded.redirect_uris, fetched_at=excluded.fetched_at`)
      .bind(id, name, JSON.stringify(redirects), Date.now()).run();
    return { id, name, redirects };
  } catch {
    return known;
  }
}

/* ---------- the authorization request ---------- */
type Request_ = { client: Client; redirectUri: string; challenge: string; state: string; write: boolean; error?: string };

/** null = the app or its return address can't be trusted: nothing is sent back to it. `error` = tell the app what's wrong. */
export async function authRequest(env: Env, origin: string, q: URLSearchParams): Promise<Request_ | null> {
  const client = await findClient(env, q.get("client_id") ?? "");
  const redirectUri = q.get("redirect_uri") ?? (client?.redirects.length === 1 ? client.redirects[0] : "");
  if (!client || !okRedirect(redirectUri) || !sameRedirect(client.redirects, redirectUri)) return null;
  const state = (q.get("state") ?? "").slice(0, 1000);
  const challenge = q.get("code_challenge") ?? "";
  const scope = (q.get("scope") ?? "").split(/\s+/).filter(Boolean);
  const out: Request_ = { client, redirectUri, challenge, state, write: !scope.length || scope.includes("write") || !scope.includes("read") };
  const resource = q.get("resource");
  if (q.get("response_type") !== "code") out.error = "unsupported_response_type";
  else if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) out.error = "invalid_request";
  else if (resource && resource.replace(/\/$/, "") !== mcpUrl(origin) && resource.replace(/\/$/, "") !== origin) out.error = "invalid_target";
  return out;
}

function backTo(origin: string, redirectUri: string, state: string, params: Record<string, string>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (state) u.searchParams.set("state", state);
  u.searchParams.set("iss", origin);
  return u.toString();
}

const BAD_REQUEST_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SudoHook</title><link rel="stylesheet" href="/legal.css">
<main style="max-width:520px;margin:12vh auto;padding:0 20px;font-family:system-ui,sans-serif"><h1>This connection link doesn't work</h1><p>SudoHook couldn't check which app sent you here, so nothing was connected. Start again from your AI app, with the address shown on the "Connect your AI" page.</p><p><a href="/ai">Open Connect your AI</a></p></main>`;

/** GET /oauth/authorize: checks the request, then shows the app, whose "allow" screen takes it from there. */
export async function authorizePage(c: Context<Ctx>) {
  const url = new URL(c.req.url);
  const r = await authRequest(c.env, url.origin, url.searchParams);
  if (!r) return c.html(BAD_REQUEST_PAGE, 400);
  if (r.error) return c.redirect(backTo(url.origin, r.redirectUri, r.state, { error: r.error }), 302);
  const res = await c.env.ASSETS.fetch(new Request(new URL("/", c.req.url)));
  return new Response(res.body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/* ---------- the public endpoints ---------- */
export const oauth = new Hono<Ctx>();
const origin = (c: any) => new URL(c.req.url).origin;
const open = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", ...headers } });
const oerr = (error: string, description: string, status = 400) => open({ error, error_description: description }, status);

const resourceMeta = (c: any) => open({
  resource: mcpUrl(origin(c)), authorization_servers: [origin(c)], scopes_supported: ["read", "write"],
  bearer_methods_supported: ["header"], resource_name: "SudoHook", resource_documentation: `${origin(c)}/claude`,
});
oauth.get("/.well-known/oauth-protected-resource", resourceMeta);
oauth.get("/.well-known/oauth-protected-resource/mcp", resourceMeta);

const serverMeta = (c: any) => {
  const o = origin(c);
  return open({
    issuer: o, authorization_endpoint: `${o}/oauth/authorize`, token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`, revocation_endpoint: `${o}/oauth/revoke`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], scopes_supported: ["read", "write", "offline_access"],
    client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  });
};
oauth.get("/.well-known/oauth-authorization-server", serverMeta);
oauth.get("/.well-known/oauth-authorization-server/mcp", serverMeta);
oauth.get("/.well-known/openid-configuration", serverMeta);

/** Dynamic registration, for apps that don't publish their own metadata file. */
oauth.post("/oauth/register", async (c) => {
  const b = await read(c);
  const redirects = Array.isArray(b.redirect_uris) ? b.redirect_uris.slice(0, 20) : [];
  if (!redirects.length || !redirects.every(okRedirect)) return oerr("invalid_redirect_uri", "Give https, localhost or app redirect addresses.");
  const db = c.env.DB, now = Date.now();
  const ip = await sha256(`ai:${c.req.header("CF-Connecting-IP") ?? "local"}`);
  const n = await db.prepare(`SELECT COUNT(*) AS n FROM ai_clients WHERE ip=? AND fetched_at>?`).bind(ip, now - HOUR).first<{ n: number }>();
  if ((n?.n ?? 0) >= (c.env.LOCAL === "1" ? 500 : 30)) return oerr("temporarily_unavailable", "Too many registrations. Try again in an hour.", 429);
  // Registrations nobody ever approved are forgotten after a day.
  await db.prepare(`DELETE FROM ai_clients WHERE ip IS NOT NULL AND fetched_at<? AND id NOT IN (SELECT client_id FROM ai_grants)`).bind(now - DAY).run();
  const id = `shc_${randomToken(18)}`, name = str(b.client_name, 80) || "AI app";
  await db.prepare(`INSERT INTO ai_clients (id, name, redirect_uris, ip, fetched_at) VALUES (?,?,?,?,?)`).bind(id, name, JSON.stringify(redirects), ip, now).run();
  return open({ client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name: name, redirect_uris: redirects, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
});

async function form(c: any): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(await c.req.text())) out[k] = v;
  return out;
}
const newTokens = async () => {
  const access = `sh_at_${randomToken()}`, refresh = `sh_rt_${randomToken()}`;
  return { access, refresh, accessHash: await sha256(access), refreshHash: await sha256(refresh) };
};
const tokenAnswer = (t: { access: string; refresh: string }, write: number) =>
  open({ access_token: t.access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: t.refresh, scope: write ? "read write" : "read" });

oauth.post("/oauth/token", async (c) => {
  const b = await form(c);
  const db = c.env.DB, now = Date.now();
  if (b.grant_type === "authorization_code") {
    // Taken out in the same step it is read: a code works once.
    const code = await db.prepare(`DELETE FROM ai_codes WHERE id=? RETURNING *`).bind(await sha256(b.code ?? "")).first<any>();
    if (!code || code.expires_at < now) return oerr("invalid_grant", "This code is unknown or has expired.");
    if (b.client_id !== code.client_id || (b.redirect_uri ?? code.redirect_uri) !== code.redirect_uri) return oerr("invalid_grant", "This code was made for another app.");
    if ((await sha256b64(b.code_verifier ?? "")) !== code.challenge) return oerr("invalid_grant", "Wrong code_verifier.");
    const t = await newTokens();
    // Connecting the same web app again replaces the old connection instead of listing it twice.
    if (!["localhost"].includes(code.host)) await db.prepare(`DELETE FROM ai_grants WHERE user_id=? AND workspace_id=? AND client_id=?`).bind(code.user_id, code.workspace_id, code.client_id).run();
    await db.prepare(`INSERT INTO ai_grants (id, user_id, workspace_id, client_id, name, kind, host, write, access_hash, access_expires, refresh_hash, refresh_expires, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(uid(), code.user_id, code.workspace_id, code.client_id, code.name, code.kind, code.host, code.write, t.accessHash, now + ACCESS_SECONDS * 1000, t.refreshHash, now + REFRESH, now).run();
    return tokenAnswer(t, code.write);
  }
  if (b.grant_type === "refresh_token") {
    const hash = await sha256(b.refresh_token ?? "");
    const g = await db.prepare(`SELECT * FROM ai_grants WHERE refresh_hash=?1 OR prev_refresh_hash=?1`).bind(hash).first<any>();
    if (!g || g.refresh_expires < now || (b.client_id && b.client_id !== g.client_id)) return oerr("invalid_grant", "Sign in again.");
    // An old refresh token used again (after a minute of grace for a lost answer): someone copied it. Cut the connection.
    if (g.refresh_hash !== hash && (g.rotated_at ?? 0) < now - 60_000) {
      await db.prepare(`DELETE FROM ai_grants WHERE id=?`).bind(g.id).run();
      return oerr("invalid_grant", "Sign in again.");
    }
    const t = await newTokens();
    await db.prepare(`UPDATE ai_grants SET access_hash=?, access_expires=?, refresh_hash=?, refresh_expires=?, prev_refresh_hash=?, rotated_at=? WHERE id=?`)
      .bind(t.accessHash, now + ACCESS_SECONDS * 1000, t.refreshHash, now + REFRESH, hash, now, g.id).run();
    return tokenAnswer(t, g.write);
  }
  return oerr("unsupported_grant_type", "Use authorization_code or refresh_token.");
});

oauth.post("/oauth/revoke", async (c) => {
  const hash = await sha256((await form(c)).token ?? "");
  await c.env.DB.prepare(`DELETE FROM ai_grants WHERE access_hash=?1 OR refresh_hash=?1`).bind(hash).run();
  return new Response(null, { status: 200 });
});

/* ---------- logged in: the "allow" screen and the "Connect your AI" page ---------- */
export const ai = new Hono<Ctx>();

/** What the "allow" screen shows: who is asking, where the answer goes, and which workspaces it could get. */
ai.get("/ai/request", async (c) => {
  const r = await authRequest(c.env, origin(c), new URL(c.req.url).searchParams);
  if (!r || r.error) return fail("ai_request", 400);
  const rows = (await c.env.DB.prepare(`SELECT w.id, w.name, w.picture, w.plan, m.role, m.locked FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY w.created_at`).bind(c.get("user").id).all<any>()).results;
  return c.json({
    name: r.client.name, ...aiKind(r.client.name, r.redirectUri), write: r.write, current: c.get("ws").id,
    workspaces: rows.map((w) => ({ id: w.id, name: w.name, picture: w.picture, role: w.role, plan: w.plan, locked: !!w.locked, canSchedule: aiCanSchedule(w.plan) })),
  });
});

ai.post("/ai/authorize", async (c) => {
  const b = await read(c);
  const o = origin(c), me = c.get("user");
  const r = await authRequest(c.env, o, new URLSearchParams(String(b.query ?? "")));
  if (!r || r.error) return fail("ai_request", 400);
  if (b.allow !== true) return c.json({ redirect: backTo(o, r.redirectUri, r.state, { error: "access_denied" }) });
  const member = await c.env.DB.prepare(`SELECT locked FROM members WHERE user_id=? AND workspace_id=?`).bind(me.id, String(b.workspace ?? "")).first<{ locked: number }>();
  if (!member) return fail("not_found", 404);
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM ai_grants WHERE user_id=?`).bind(me.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 20) return fail("ai_too_many");
  const code = randomToken(), { kind, host } = aiKind(r.client.name, r.redirectUri);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM ai_codes WHERE expires_at<?`).bind(Date.now()),
    c.env.DB.prepare(`INSERT INTO ai_codes (id, client_id, redirect_uri, challenge, user_id, workspace_id, write, name, kind, host, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(await sha256(code), r.client.id, r.redirectUri, r.challenge, me.id, String(b.workspace), b.write === false || member.locked ? 0 : 1, r.client.name, kind, host, Date.now() + 5 * 60_000),
  ]);
  return c.json({ redirect: backTo(o, r.redirectUri, r.state, { code }) });
});

/** My connected AIs, plus (owners and admins) the ones other people connected to this workspace. */
ai.get("/ai", async (c) => {
  const me = c.get("user"), ws = c.get("ws"), boss = atLeast(c.get("role") as Role, "admin") ? 1 : 0;
  const rows = (await c.env.DB.prepare(
    `SELECT g.id, g.name, g.kind, g.host, g.write, g.created_at, g.last_used_at, g.user_id, g.workspace_id, u.name AS person, w.name AS workspace FROM ai_grants g JOIN users u ON u.id=g.user_id JOIN workspaces w ON w.id=g.workspace_id
     WHERE g.refresh_expires>?4 AND (g.user_id=?1 OR (?3=1 AND g.workspace_id=?2)) ORDER BY g.created_at DESC`,
  ).bind(me.id, ws.id, boss, Date.now()).all<any>()).results;
  return c.json({
    url: mcpUrl(origin(c)), canSchedule: aiCanSchedule(ws.plan),
    connections: rows.map(({ user_id, write, ...g }) => ({ ...g, write: !!write, mine: user_id === me.id })),
  });
});

ai.delete("/ai/:id", async (c) => {
  const boss = atLeast(c.get("role") as Role, "admin") ? 1 : 0;
  const r = await c.env.DB.prepare(`DELETE FROM ai_grants WHERE id=?1 AND (user_id=?2 OR (?4=1 AND workspace_id=?3))`).bind(c.req.param("id"), c.get("user").id, c.get("ws").id, boss).run();
  return r.meta.changes ? c.json({ ok: true }) : fail("not_found", 404);
});
