/** The owner's control room, served only on the ADMIN_HOST address (see admin-auth.ts for who gets in).
 *  It shows accounts, plans, counts, states and error messages. Never: network tokens, password fingerprints, keys,
 *  AI tokens, and never what people write (post texts, captions, Studio ideas) or their files. Every action is logged. */
import { Hono } from "hono";
import { deleteUser } from "./account";
import { adminWho } from "./admin-auth";
import { billingOpen, PRICES, testMoney } from "./billing";
import { RANK, setPlan } from "./plan";
import { PROVIDERS } from "./providers";
import { saveSetting, siteSettings } from "./site";
import { PLANS, STUDIO, type Env } from "./types";

type AdminCtx = { Bindings: Env; Variables: { who: string } };
const DAY = 86400_000;
const PAGE_FILES = /^\/(admin\/[a-z0-9.-]+|style\.css|core\.js|i18n\.js|rules\.js|mark\.svg|icon\.svg|logo\.svg)$/;
const CSP = "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'";

export const admin = new Hono<AdminCtx>();

admin.use("*", async (c, next) => {
  const who = await adminWho(c.env, c.req.raw);
  // Same answer as an address that does not exist: nothing tells a stranger there is something here.
  if (!who) return c.text("Not found", 404, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("Origin");
    if (!origin || new URL(origin).host !== new URL(c.req.url).host) return c.text("Not allowed", 403);
    if (!(c.req.header("Content-Type") ?? "").startsWith("application/json")) return c.text("Not allowed", 415);
  }
  c.set("who", who);
  await next();
  const res = new Response(c.res.body, c.res);
  res.headers.set("Content-Security-Policy", CSP);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Cache-Control", "no-store");
  c.res = res;
});

const q = <T = any>(env: Env, sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).all<T>().then((r) => r.results);
const one = <T = any>(env: Env, sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).first<T>();
const n = async (env: Env, sql: string, ...args: unknown[]) => Number((await one<{ n: number }>(env, sql, ...args))?.n ?? 0);
const body = async (c: any) => { try { return (await c.req.json()) ?? {}; } catch { return {}; } };
const bad = (c: any, error: string, status = 400) => c.json({ error }, status);
async function log(c: any, action: string, target: string, detail = "") {
  await c.env.DB.prepare(`INSERT INTO admin_log (at, who, action, target, detail) VALUES (?,?,?,?,?)`).bind(Date.now(), c.get("who"), action, target, detail.slice(0, 500)).run();
}
/** Days back from today, oldest first, as YYYY-MM-DD (UTC). */
const lastDays = (k: number, now = Date.now()) => Array.from({ length: k }, (_, i) => new Date(now - (k - 1 - i) * DAY).toISOString().slice(0, 10));
const perDay = (rows: { d: string; n: number }[], days: string[]) => days.map((d) => ({ d, n: Number(rows.find((r) => r.d === d)?.n ?? 0) }));
/** Google's Limited Use rules: no person reads data that came from Google's APIs. A YouTube channel shows as a total only. */
const masked = <T extends Record<string, any>>(r: T): T => (r.provider === "youtube" ? { ...r, name: "YouTube channel", channel: r.channel ? "YouTube channel" : r.channel, handle: "", avatar: "" } : r);
const monthly = (plan: string) => (PRICES[plan] ?? 0) / 100;

admin.get("/api/me", (c) => c.json({ email: c.get("who"), local: c.env.LOCAL === "1" }));

/* ---------- overview ---------- */
admin.get("/api/overview", async (c) => {
  const env = c.env, now = Date.now(), days = lastDays(30, now), since = now - 30 * DAY;
  const [users, new7, new30, signups, active7, active30, plans, events, published7, failed7, scheduled, channels, needFix, withChannel, withPost, orders, grants, storage] = await Promise.all([
    n(env, `SELECT COUNT(*) AS n FROM users`),
    n(env, `SELECT COUNT(*) AS n FROM users WHERE created_at>?`, now - 7 * DAY),
    n(env, `SELECT COUNT(*) AS n FROM users WHERE created_at>?`, since),
    q(env, `SELECT date(created_at/1000,'unixepoch') AS d, COUNT(*) AS n FROM users WHERE created_at>? GROUP BY d`, since - DAY),
    // A session is extended at most once a day while someone uses the app: its end date tells when they were last seen.
    n(env, `SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE expires_at>?`, now + 23 * DAY),
    n(env, `SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE expires_at>?`, now),
    q(env, `SELECT plan, (stripe_sub IS NOT NULL) AS paying, COUNT(*) AS n FROM workspaces WHERE demo=0 GROUP BY plan, paying`),
    q(env, `SELECT plan_from, plan_to, source, at FROM plan_events WHERE at>? ORDER BY at`, since),
    n(env, `SELECT COUNT(*) AS n FROM posts WHERE status='published' AND demo=0 AND published_at>?`, now - 7 * DAY),
    n(env, `SELECT COUNT(*) AS n FROM posts WHERE status='failed' AND demo=0 AND updated_at>?`, now - 7 * DAY),
    n(env, `SELECT COUNT(*) AS n FROM posts WHERE status='scheduled' AND demo=0`),
    n(env, `SELECT COUNT(*) AS n FROM channels WHERE demo=0`),
    n(env, `SELECT COUNT(*) AS n FROM channels WHERE demo=0 AND status!='ok'`),
    n(env, `SELECT COUNT(DISTINCT m.user_id) AS n FROM members m JOIN channels ch ON ch.workspace_id=m.workspace_id WHERE ch.demo=0`),
    n(env, `SELECT COUNT(DISTINCT p.author_id) AS n FROM posts p WHERE p.status='published' AND p.demo=0`),
    n(env, `SELECT COUNT(*) AS n FROM studio_orders WHERE status='open'`),
    n(env, `SELECT COUNT(*) AS n FROM ai_grants WHERE refresh_expires>?`, now),
    n(env, `SELECT COALESCE(SUM(size),0) AS n FROM media`),
  ]);
  const byPlan: Record<string, { all: number; paying: number }> = { free: { all: 0, paying: 0 }, essentials: { all: 0, paying: 0 }, team: { all: 0, paying: 0 } };
  let mrr = 0;
  for (const r of plans as any[]) {
    const p = (byPlan[r.plan] ??= { all: 0, paying: 0 });
    p.all += r.n;
    if (r.paying) { p.paying += r.n; mrr += monthly(r.plan) * r.n; }
  }
  const up = events.filter((e: any) => (RANK[e.plan_to] ?? 0) > (RANK[e.plan_from] ?? 0)).length;
  const churn = events.filter((e: any) => e.plan_to === "free" && e.plan_from !== "free").length;
  const site = await siteSettings(env, true);
  return c.json({
    users, new7, new30, active7, active30, signups: perDay(signups as any, days),
    plans: byPlan, mrr, paying: Object.values(byPlan).reduce((a, p) => a + p.paying, 0),
    gifted: Object.entries(byPlan).reduce((a, [k, p]) => a + (k === "free" ? 0 : p.all - p.paying), 0),
    planEvents: { collected: events.length > 0, up, churn, since: Number((await one<{ at: number }>(env, `SELECT MIN(at) AS at FROM plan_events`))?.at ?? 0) },
    billing: { open: billingOpen(env), test: testMoney(env) },
    posts: { published7, failed7, scheduled }, channels, needFix,
    activation: { withChannel, withPost }, orders, grants, storage,
    banner: site.banner, networksOff: site.networksOff,
  });
});

/* ---------- people ---------- */
admin.get("/api/people", async (c) => {
  const now = Date.now();
  const rows = await q(c.env, `
    SELECT u.id, u.email, u.name, u.avatar, u.lang, u.created_at, u.suspended, u.email_ok, (u.pass != '') AS has_password,
      (SELECT group_concat(provider) FROM identities i WHERE i.user_id=u.id) AS methods,
      (SELECT MAX(expires_at) FROM sessions s WHERE s.user_id=u.id) AS s_end,
      (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id) AS spaces,
      (SELECT MAX(CASE w.plan WHEN 'team' THEN 2 WHEN 'essentials' THEN 1 ELSE 0 END) FROM workspaces w WHERE w.owner_id=u.id AND w.demo=0) AS best,
      (SELECT COUNT(*) FROM workspaces w WHERE w.owner_id=u.id AND w.stripe_sub IS NOT NULL) AS paying,
      (SELECT COUNT(*) FROM channels ch JOIN members m ON m.workspace_id=ch.workspace_id WHERE m.user_id=u.id AND ch.demo=0) AS channels,
      (SELECT COUNT(*) FROM posts p WHERE p.author_id=u.id AND p.status='published' AND p.demo=0) AS published
    FROM users u ORDER BY u.created_at DESC LIMIT 2000`);
  return c.json({
    people: rows.map((r: any) => ({
      ...r, s_end: undefined, plan: ["free", "essentials", "team"][r.best ?? 0],
      last_seen: r.s_end && r.s_end > now ? Math.min(now, r.s_end - 30 * DAY) : null,
      methods: [...(r.has_password ? ["password"] : []), ...String(r.methods ?? "").split(",").filter(Boolean)],
    })),
  });
});

admin.get("/api/people/:id", async (c) => {
  const env = c.env, id = c.req.param("id"), now = Date.now();
  const u = await one(env, `SELECT id, email, name, avatar, lang, timezone, created_at, suspended, email_ok, (pass != '') AS has_password FROM users WHERE id=?`, id);
  if (!u) return bad(c, "not_found", 404);
  const [ids, spaces, sessions, grants, channels, logRows, attempts] = await Promise.all([
    q(env, `SELECT provider, created_at FROM identities WHERE user_id=?`, id),
    q(env, `SELECT w.id, w.name, w.plan, w.paused, w.demo, w.picture, m.role, (w.stripe_sub IS NOT NULL) AS paying,
      (SELECT COUNT(*) FROM channels ch WHERE ch.workspace_id=w.id) AS channels,
      (SELECT COUNT(*) FROM members mm WHERE mm.workspace_id=w.id) AS members
      FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY w.created_at`, id),
    q(env, `SELECT agent, created_at, expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC LIMIT 20`, id, now),
    q(env, `SELECT g.name, g.kind, g.host, g.write, g.created_at, g.last_used_at, w.name AS ws FROM ai_grants g LEFT JOIN workspaces w ON w.id=g.workspace_id WHERE g.user_id=? ORDER BY g.last_used_at DESC`, id),
    q(env, `SELECT ch.provider, ch.name, ch.handle, ch.avatar, ch.status, ch.error, ch.paused, ch.locked, w.name AS ws FROM channels ch JOIN members m ON m.workspace_id=ch.workspace_id JOIN workspaces w ON w.id=ch.workspace_id WHERE m.user_id=? AND ch.demo=0 ORDER BY ch.provider`, id),
    q(env, `SELECT at, action, detail FROM admin_log WHERE target=? ORDER BY at DESC LIMIT 20`, id),
    n(env, `SELECT COUNT(*) AS n FROM login_attempts WHERE key=?`, `e:${(u as any).email}`),
  ]);
  return c.json({
    person: { ...u, owner: (u as any).email === (env.OWNER_EMAIL ?? "").trim().toLowerCase() },
    identities: ids, workspaces: spaces, grants, channels: channels.map(masked), log: logRows, failedLogins: attempts,
    sessions: sessions.map((s: any) => ({ agent: s.agent, started: s.created_at, seen: Math.min(now, s.expires_at - 30 * DAY) })),
  });
});

admin.post("/api/people/:id/suspend", async (c) => {
  const id = c.req.param("id"), on = !!(await body(c)).on;
  const u = await one<{ email: string }>(c.env, `SELECT email FROM users WHERE id=?`, id);
  if (!u) return bad(c, "not_found", 404);
  if (on && u.email === (c.env.OWNER_EMAIL ?? "").trim().toLowerCase()) return bad(c, "not_yourself");
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET suspended=? WHERE id=?`).bind(on ? 1 : 0, id),
    ...(on ? [c.env.DB.prepare(`DELETE FROM sessions WHERE user_id=?`).bind(id)] : []),
  ]);
  await log(c, on ? "suspend" : "restore", id, u.email);
  return c.json({ ok: true });
});

admin.post("/api/people/:id/signout", async (c) => {
  const id = c.req.param("id");
  const u = await one<{ email: string }>(c.env, `SELECT email FROM users WHERE id=?`, id);
  if (!u) return bad(c, "not_found", 404);
  const r = await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id=?`).bind(id).run();
  await log(c, "signout", id, `${u.email} · ${r.meta.changes} sessions`);
  return c.json({ ok: true, ended: r.meta.changes });
});

admin.post("/api/people/:id/delete", async (c) => {
  const id = c.req.param("id");
  const u = await one<{ email: string }>(c.env, `SELECT email FROM users WHERE id=?`, id);
  if (!u) return bad(c, "not_found", 404);
  if (String((await body(c)).confirm ?? "").trim().toLowerCase() !== u.email) return bad(c, "confirm_email");
  if (u.email === (c.env.OWNER_EMAIL ?? "").trim().toLowerCase()) return bad(c, "not_yourself");
  try { await deleteUser(c.env, id); } catch { return bad(c, "stripe_refused", 502); }
  await log(c, "delete_user", id, u.email);
  return c.json({ ok: true });
});

/* ---------- workspaces ---------- */
const WS_COLS = `w.id, w.name, w.plan, w.next_plan, w.period_end, w.paused, w.demo, w.picture, w.created_at, w.stripe_customer, (w.stripe_sub IS NOT NULL) AS paying,
  u.email AS owner_email, u.name AS owner_name, u.id AS owner_id,
  (SELECT COUNT(*) FROM members m WHERE m.workspace_id=w.id) AS members,
  (SELECT COUNT(*) FROM channels ch WHERE ch.workspace_id=w.id) AS channels,
  (SELECT COUNT(*) FROM posts p WHERE p.workspace_id=w.id AND p.status='scheduled') AS scheduled,
  (SELECT COUNT(*) FROM posts p WHERE p.workspace_id=w.id AND p.status='published') AS published,
  (SELECT COUNT(*) FROM posts p WHERE p.workspace_id=w.id AND p.status='failed') AS failed,
  (SELECT COALESCE(SUM(size),0) FROM media md WHERE md.workspace_id=w.id) AS storage,
  (SELECT COUNT(*) FROM studio_orders o WHERE o.workspace_id=w.id AND o.status!='deleted') AS orders`;
const wsOut = (r: any, test: boolean) => ({
  ...r, stripe_customer: undefined,
  stripe: r.stripe_customer ? `https://dashboard.stripe.com/${test ? "test/" : ""}customers/${encodeURIComponent(r.stripe_customer)}` : null,
  storageMax: (STUDIO[r.plan] ?? STUDIO.free).storage, limits: PLANS[r.plan] ?? PLANS.free,
});

admin.get("/api/workspaces", async (c) => {
  const rows = await q(c.env, `SELECT ${WS_COLS} FROM workspaces w LEFT JOIN users u ON u.id=w.owner_id ORDER BY w.created_at DESC LIMIT 2000`);
  return c.json({ workspaces: rows.map((r) => wsOut(r, testMoney(c.env))) });
});

admin.get("/api/workspaces/:id", async (c) => {
  const env = c.env, id = c.req.param("id");
  const w = await one(env, `SELECT ${WS_COLS} FROM workspaces w LEFT JOIN users u ON u.id=w.owner_id WHERE w.id=?`, id);
  if (!w) return bad(c, "not_found", 404);
  const [members, channels, videos, events, logRows, voice] = await Promise.all([
    q(env, `SELECT u.id, u.email, u.name, u.avatar, m.role, m.locked FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY m.created_at`, id),
    q(env, `SELECT provider, name, handle, avatar, status, error, paused, locked, created_at,
      (SELECT COUNT(*) FROM posts p WHERE p.channel_id=ch.id AND p.status='published') AS published FROM channels ch WHERE workspace_id=? ORDER BY position`, id),
    q(env, `SELECT state, COUNT(*) AS n FROM studio_videos WHERE workspace_id=? GROUP BY state`, id),
    q(env, `SELECT plan_from, plan_to, source, at FROM plan_events WHERE workspace_id=? ORDER BY at DESC LIMIT 20`, id),
    q(env, `SELECT at, action, detail FROM admin_log WHERE target=? ORDER BY at DESC LIMIT 20`, id),
    n(env, `SELECT COUNT(*) AS n FROM eleven_keys WHERE workspace_id=?`, id),
  ]);
  return c.json({ workspace: wsOut(w, testMoney(env)), members, channels: channels.map(masked), videos, planEvents: events, log: logRows, voice: voice > 0 });
});

/** Change or gift a plan. With "until", it goes back to Free on that date (the every-minute clock does it). */
admin.post("/api/workspaces/:id/plan", async (c) => {
  const id = c.req.param("id"), b = await body(c), plan = String(b.plan ?? "");
  if (!PLANS[plan]) return bad(c, "bad_plan");
  const w = await one<{ name: string; plan: string; stripe_sub: string | null }>(c.env, `SELECT name, plan, stripe_sub FROM workspaces WHERE id=?`, id);
  if (!w) return bad(c, "not_found", 404);
  if (w.stripe_sub && !b.force) return bad(c, "pays_with_stripe", 409);
  const until = Number(b.until) || 0;
  if (until && (until < Date.now() + 3600_000 || plan === "free")) return bad(c, "bad_date");
  await setPlan(c.env, id, plan, "admin");
  if (until) await c.env.DB.prepare(`UPDATE workspaces SET next_plan='free', period_end=? WHERE id=?`).bind(until, id).run();
  await log(c, "plan", id, `${w.name}: ${w.plan} → ${plan}${until ? ` until ${new Date(until).toISOString().slice(0, 10)}` : ""}`);
  return c.json({ ok: true });
});

admin.post("/api/workspaces/:id/pause", async (c) => {
  const id = c.req.param("id"), on = !!(await body(c)).on;
  const w = await one<{ name: string }>(c.env, `SELECT name FROM workspaces WHERE id=?`, id);
  if (!w) return bad(c, "not_found", 404);
  await c.env.DB.prepare(`UPDATE workspaces SET paused=? WHERE id=?`).bind(on ? 1 : 0, id).run();
  await log(c, on ? "pause_ws" : "resume_ws", id, w.name);
  return c.json({ ok: true });
});

/* ---------- networks ---------- */
admin.get("/api/networks", async (c) => {
  const env = c.env, since = Date.now() - 30 * DAY;
  const [chans, pub, fail, broken] = await Promise.all([
    q(env, `SELECT provider, COUNT(*) AS n, SUM(status!='ok') AS broken, SUM(paused) AS paused, COUNT(DISTINCT workspace_id) AS spaces FROM channels WHERE demo=0 GROUP BY provider`),
    q(env, `SELECT ch.provider, COUNT(*) AS n FROM posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.status='published' AND p.demo=0 AND p.published_at>? GROUP BY ch.provider`, since),
    q(env, `SELECT ch.provider, COUNT(*) AS n FROM posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.status='failed' AND p.demo=0 AND p.updated_at>? GROUP BY ch.provider`, since),
    q(env, `SELECT ch.provider, ch.name, ch.handle, ch.avatar, ch.status, ch.error, w.name AS ws, w.id AS ws_id FROM channels ch JOIN workspaces w ON w.id=ch.workspace_id WHERE ch.demo=0 AND ch.status!='ok' ORDER BY ch.provider LIMIT 200`),
  ]);
  const off = (await siteSettings(env, true)).networksOff;
  const get = (rows: any[], p: string, k = "n") => Number(rows.find((r) => r.provider === p)?.[k] ?? 0);
  const networks = Object.values(PROVIDERS).map((p: any) => ({
    id: p.id, ready: !!p.ready(env), off: off.includes(p.id),
    channels: get(chans, p.id), broken: get(chans, p.id, "broken"), paused: get(chans, p.id, "paused"), spaces: get(chans, p.id, "spaces"),
    published30: get(pub, p.id), failed30: get(fail, p.id),
  }));
  return c.json({ networks, broken: broken.map(masked) });
});

/* ---------- posts (states, dates and errors; never the text) ---------- */
admin.get("/api/posts", async (c) => {
  const env = c.env, now = Date.now(), past = lastDays(30, now);
  const ahead = Array.from({ length: 14 }, (_, i) => new Date(now + i * DAY).toISOString().slice(0, 10));
  const [states, published, upcoming, failed] = await Promise.all([
    q(env, `SELECT status, COUNT(*) AS n FROM posts WHERE demo=0 GROUP BY status`),
    q(env, `SELECT date(published_at/1000,'unixepoch') AS d, COUNT(*) AS n FROM posts WHERE status='published' AND demo=0 AND published_at>? GROUP BY d`, now - 31 * DAY),
    q(env, `SELECT date(publish_at/1000,'unixepoch') AS d, COUNT(*) AS n FROM posts WHERE status='scheduled' AND demo=0 AND publish_at<? GROUP BY d`, now + 14 * DAY),
    q(env, `SELECT p.id, p.error, p.attempts, p.updated_at, p.publish_at, ch.provider, ch.name AS channel, ch.avatar, w.name AS ws, w.id AS ws_id
      FROM posts p LEFT JOIN channels ch ON ch.id=p.channel_id LEFT JOIN workspaces w ON w.id=p.workspace_id
      WHERE p.status='failed' AND p.demo=0 ORDER BY p.updated_at DESC LIMIT 100`),
  ]);
  const late = await n(env, `SELECT COUNT(*) AS n FROM posts WHERE status='scheduled' AND demo=0 AND publish_at<?`, now - 10 * 60_000);
  return c.json({ states, published: perDay(published as any, past), upcoming: perDay(upcoming as any, ahead), failed: failed.map(masked), late });
});

/* ---------- Studio and AI apps ---------- */
admin.get("/api/studio", async (c) => {
  const env = c.env, now = Date.now();
  const [orders, videos, voice, top, grants, kinds] = await Promise.all([
    q(env, `SELECT status, COUNT(*) AS n, COALESCE(SUM(count),0) AS videos FROM studio_orders GROUP BY status`),
    q(env, `SELECT state, COUNT(*) AS n FROM studio_videos GROUP BY state`),
    n(env, `SELECT COUNT(*) AS n FROM eleven_keys`),
    q(env, `SELECT w.id, w.name, w.plan, COUNT(*) AS orders, COALESCE(SUM(o.count),0) AS videos FROM studio_orders o JOIN workspaces w ON w.id=o.workspace_id WHERE o.status!='deleted' GROUP BY w.id ORDER BY videos DESC LIMIT 10`),
    q(env, `SELECT g.name, g.kind, g.host, g.write, g.created_at, g.last_used_at, u.email, w.name AS ws FROM ai_grants g LEFT JOIN users u ON u.id=g.user_id LEFT JOIN workspaces w ON w.id=g.workspace_id WHERE g.refresh_expires>? ORDER BY g.last_used_at DESC LIMIT 200`, now),
    q(env, `SELECT kind, COUNT(*) AS n, SUM(last_used_at>?) AS week FROM ai_grants WHERE refresh_expires>? GROUP BY kind ORDER BY n DESC`, now - 7 * DAY, now),
  ]);
  return c.json({ orders, videos, voice, top, grants, kinds });
});

/* ---------- health ---------- */
admin.get("/api/health", async (c) => {
  const env = c.env, now = Date.now();
  const [clock, failed24, sending, broken, outbox, oldest, attempts, storage, files] = await Promise.all([
    one<{ updated_at: number }>(env, `SELECT updated_at FROM site_settings WHERE key='clock'`),
    n(env, `SELECT COUNT(*) AS n FROM posts WHERE status='failed' AND demo=0 AND updated_at>?`, now - DAY),
    n(env, `SELECT COUNT(*) AS n FROM posts WHERE status='sending'`),
    n(env, `SELECT COUNT(*) AS n FROM channels WHERE status!='ok' AND demo=0`),
    n(env, `SELECT COUNT(*) AS n FROM outbox WHERE sent_at IS NULL`),
    one<{ at: number }>(env, `SELECT MIN(created_at) AS at FROM outbox WHERE sent_at IS NULL`),
    n(env, `SELECT COUNT(*) AS n FROM login_attempts WHERE at>?`, now - DAY),
    n(env, `SELECT COALESCE(SUM(size),0) AS n FROM media`),
    n(env, `SELECT COUNT(*) AS n FROM media`),
  ]);
  // Only whether each setting is there, never its value.
  const set = (v?: string) => !!(v && v.trim());
  return c.json({
    clock: clock?.updated_at ?? null, failed24, sending, broken, outbox, outboxOldest: oldest?.at ?? null, attempts, storage, files,
    config: {
      stripe: billingOpen(env) ? (testMoney(env) ? "test" : "live") : "off", email: set(env.RESEND_API_KEY), tokenKey: set(env.TOKEN_KEY),
      backblaze: set(env.B2_ENDPOINT) && set(env.B2_BUCKET) && set(env.B2_KEY_ID) && set(env.B2_APP_KEY), signupClosed: set(env.SIGNUP_EMAILS),
      access: set(env.OWNER_EMAIL) && set(env.ACCESS_AUD) && set(env.ACCESS_TEAM),
    },
  });
});

/* ---------- settings and the action log ---------- */
admin.get("/api/settings", async (c) => c.json({ ...(await siteSettings(c.env, true)), networks: Object.keys(PROVIDERS) }));

admin.post("/api/settings/banner", async (c) => {
  const b = await body(c), text = String(b.text ?? "").trim().slice(0, 280);
  const value = text ? { text, kind: b.kind === "warn" ? "warn" : "info" } : null;
  await saveSetting(c.env, "banner", value);
  await log(c, "banner", "site", text ? `${value!.kind}: ${text}` : "removed");
  return c.json({ ok: true });
});

admin.post("/api/settings/network", async (c) => {
  const b = await body(c), id = String(b.id ?? "");
  if (!PROVIDERS[id]) return bad(c, "bad_value");
  const off = new Set((await siteSettings(c.env, true)).networksOff);
  b.off ? off.add(id) : off.delete(id);
  await saveSetting(c.env, "networks_off", [...off]);
  await log(c, "network", id, b.off ? "switched off" : "switched on");
  return c.json({ ok: true });
});

admin.get("/api/log", async (c) => c.json({ log: await q(c.env, `SELECT at, who, action, target, detail FROM admin_log ORDER BY at DESC LIMIT 300`) }));

admin.all("/api/*", (c) => bad(c, "not_found", 404));

/* ---------- the page ---------- */
admin.get("*", async (c) => {
  const url = new URL(c.req.url);
  if (PAGE_FILES.test(url.pathname)) return c.env.ASSETS.fetch(new Request(url, c.req.raw));
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return c.text("Not found", 404);
  const res = await c.env.ASSETS.fetch(new Request(new URL("/admin/", url)));
  return new Response(res.body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
});
