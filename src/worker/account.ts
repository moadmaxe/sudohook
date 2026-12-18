/** Signing up, logging in, passwords, the person's own profile, export and deletion. */
import { applyLimits } from "./plan";
import { Hono } from "hono";
import { checkPassword, hashPassword, randomToken, sha256 } from "./crypto";
import { NOTE_KINDS, sendEmail } from "./notify";
import { currentUser, endSession, newWorkspace, noteFailure, startSession, tooMany } from "./session";
import { validZone } from "./time";
import { deleteWorkspace } from "./team";
import { EMAIL, fail, read, str, uid } from "./util";
import type { Ctx, Env } from "./types";

const LANGS = ["en", "fr"];
const COMMON = ["password", "12345678", "123456789", "azertyuiop", "motdepasse", "qwertyuiop", "11111111", "password1", "iloveyou"];
const weak = (p: string) => p.length < 8 || p.length > 200 || COMMON.includes(p.toLowerCase());
const ip = (c: any) => c.req.header("CF-Connecting-IP") ?? "local";

export const account = new Hono<Ctx>();

/* ---------- open to everyone ---------- */
account.post("/auth/signup", async (c) => {
  const b = await read(c);
  const email = str(b.email, 254).toLowerCase();
  const name = str(b.name, 60);
  const password = String(b.password ?? "");
  if (!name) return fail("name_needed");
  if (!EMAIL.test(email)) return fail("email_bad");
  // Online, only the emails on the list may sign up (or someone with an invitation). The laptop stays open for tests.
  const allowed = (c.env.SIGNUP_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  if (c.env.LOCAL !== "1" && !allowed.includes(email)) {
    const inv = b.invite ? await c.env.DB.prepare(`SELECT email FROM invites WHERE token=? AND expires_at>?`).bind(await sha256(String(b.invite)), Date.now()).first<{ email: string }>() : null;
    if (inv?.email !== email) return fail("signup_closed", 403);
  }
  if (weak(password)) return fail("password_weak");
  if (await c.env.DB.prepare(`SELECT 1 FROM users WHERE email=?`).bind(email).first()) return fail("email_taken", 409);
  const lang = LANGS.includes(b.lang) ? b.lang : "en";
  const timezone = validZone(b.timezone) ? b.timezone : "Europe/Paris";
  const id = uid();
  await c.env.DB.prepare(`INSERT INTO users (id, email, name, pass, lang, timezone, created_at) VALUES (?,?,?,?,?,?,?)`)
    .bind(id, email, name, await hashPassword(password), lang, timezone, Date.now()).run();
  // Coming from an invitation: join that workspace instead of getting an empty one.
  const joined = b.invite ? await acceptInvite(c.env, String(b.invite), { id, email }) : null;
  if (!joined) await newWorkspace(c.env, { id, name, timezone }, lang === "fr" ? `Espace de ${name}` : `${name}'s workspace`);
  await startSession(c as any, id);
  return c.json({ ok: true }, 201);
});

account.post("/auth/login", async (c) => {
  const b = await read(c);
  const email = str(b.email, 254).toLowerCase();
  const keys = [`e:${email}`, `i:${ip(c)}`];
  if (await tooMany(c.env, keys)) return fail("too_many", 429);
  const row = await c.env.DB.prepare(`SELECT id, pass, suspended FROM users WHERE email=?`).bind(email).first<{ id: string; pass: string; suspended: number }>();
  // Same answer and similar time whether the email exists or not.
  const ok = row ? await checkPassword(String(b.password ?? ""), row.pass) : (await hashPassword("x"), false);
  if (!ok || !row) { await noteFailure(c.env, keys); return fail("login_wrong", 401); }
  if (row.suspended) return fail("suspended", 403);
  await startSession(c as any, row.id);
  return c.json({ ok: true });
});

account.post("/auth/logout", async (c) => { await endSession(c as any); return c.json({ ok: true }); });

account.post("/auth/forgot", async (c) => {
  const b = await read(c);
  const email = str(b.email, 254).toLowerCase();
  if (await tooMany(c.env, [`f:${ip(c)}`])) return fail("too_many", 429);
  await noteFailure(c.env, [`f:${ip(c)}`]);
  const u = await c.env.DB.prepare(`SELECT id, lang FROM users WHERE email=?`).bind(email).first<{ id: string; lang: string }>();
  if (u) {
    const token = randomToken();
    await c.env.DB.prepare(`INSERT INTO resets (id, user_id, expires_at) VALUES (?,?,?)`).bind(await sha256(token), u.id, Date.now() + 3600_000).run();
    await sendEmail(c.env, email, "reset", u.lang, { link: `${new URL(c.req.url).origin}/reset/${token}` });
  }
  return c.json({ ok: true }); // never says whether the email has an account
});

account.post("/auth/reset", async (c) => {
  const b = await read(c);
  const password = String(b.password ?? "");
  if (weak(password)) return fail("password_weak");
  const id = await sha256(String(b.token ?? ""));
  const r = await c.env.DB.prepare(`SELECT user_id FROM resets WHERE id=? AND used=0 AND expires_at>?`).bind(id, Date.now()).first<{ user_id: string }>();
  if (!r) return fail("reset_expired");
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET pass=?, email_ok=1 WHERE id=?`).bind(await hashPassword(password), r.user_id), // the link came by email
    c.env.DB.prepare(`UPDATE resets SET used=1 WHERE id=?`).bind(id),
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id=?`).bind(r.user_id), // logs out everywhere
    c.env.DB.prepare(`DELETE FROM ai_grants WHERE user_id=?`).bind(r.user_id), // and disconnects the AI apps
  ]);
  await startSession(c as any, r.user_id);
  return c.json({ ok: true });
});

/** What an invitation link is about, so the page can say "Ana invited you to Fern & Fable". */
account.get("/auth/invite/:token", async (c) => {
  const inv = await c.env.DB.prepare(
    `SELECT i.email, i.role, w.name AS workspace, u.name AS inviter FROM invites i JOIN workspaces w ON w.id=i.workspace_id JOIN users u ON u.id=i.invited_by WHERE i.token=? AND i.expires_at>?`,
  ).bind(await sha256(c.req.param("token")), Date.now()).first<any>();
  if (!inv) return fail("invite_expired", 404);
  const exists = !!(await c.env.DB.prepare(`SELECT 1 FROM users WHERE email=?`).bind(inv.email).first());
  const me = await currentUser(c as any);
  return c.json({ ...inv, exists, loggedInAs: me?.email ?? null });
});

/** Adds the person to the invitation's workspace. The invitation is for one email address only. */
export async function acceptInvite(env: any, token: string, user: { id: string; email: string }) {
  const hash = await sha256(token);
  const inv = await env.DB.prepare(`SELECT * FROM invites WHERE token=? AND expires_at>?`).bind(hash, Date.now()).first();
  if (!inv || inv.email !== user.email) return null;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO members (workspace_id, user_id, role, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING`).bind(inv.workspace_id, user.id, inv.role, Date.now()),
    env.DB.prepare(`DELETE FROM invites WHERE id=?`).bind(inv.id),
    env.DB.prepare(`UPDATE users SET current_ws=? WHERE id=?`).bind(inv.workspace_id, user.id),
  ]);
  await applyLimits(env, inv.workspace_id);
  return inv.workspace_id as string;
}

/* ---------- logged in ---------- */

account.post("/invites/:token/accept", async (c) => {
  const u = c.get("user");
  const ws = await acceptInvite(c.env, c.req.param("token"), u);
  return ws ? c.json({ ok: true }) : fail("invite_other_email", 403, { email: u.email });
});

account.patch("/me", async (c) => {
  const u = c.get("user");
  const b = await read(c);
  const sets: string[] = [], vals: unknown[] = [];
  if (b.name !== undefined) { const n = str(b.name, 60); if (!n) return fail("name_needed"); sets.push("name=?"); vals.push(n); }
  if (b.lang !== undefined) { if (!LANGS.includes(b.lang)) return fail("bad_value"); sets.push("lang=?"); vals.push(b.lang); }
  if (b.timezone !== undefined) { if (!validZone(b.timezone)) return fail("zone_bad"); sets.push("timezone=?"); vals.push(b.timezone); }
  if (b.avatar !== undefined) {
    if (b.avatar && !(await c.env.DB.prepare(`SELECT 1 FROM media WHERE id=? AND workspace_id=? AND mime LIKE 'image/%'`).bind(String(b.avatar), c.get("ws").id).first())) return fail("picture_needed");
    sets.push("avatar=?"); vals.push(b.avatar ? `/api/media/${b.avatar}` : "");
  }
  if (b.email !== undefined) {
    const email = str(b.email, 254).toLowerCase();
    if (!EMAIL.test(email)) return fail("email_bad");
    const row = await c.env.DB.prepare(`SELECT pass FROM users WHERE id=?`).bind(u.id).first<{ pass: string }>();
    if (!row!.pass) return fail("password_first", 403);
    if (!(await checkPassword(String(b.password ?? ""), row!.pass))) return fail("password_wrong", 403);
    if (email !== u.email && (await c.env.DB.prepare(`SELECT 1 FROM users WHERE email=?`).bind(email).first())) return fail("email_taken", 409);
    sets.push("email=?"); vals.push(email);
    if (email !== u.email) sets.push("email_ok=0");
  }
  if (b.prefs && typeof b.prefs === "object") {
    const p = { ...u.prefs };
    if (["light", "dark", "auto"].includes(b.prefs.theme)) p.theme = b.prefs.theme;
    if (["24", "12"].includes(b.prefs.clock)) p.clock = b.prefs.clock;
    if (["week", "hours", "month", "list"].includes(b.prefs.view)) p.view = b.prefs.view;
    if (b.prefs.notify && typeof b.prefs.notify === "object") {
      p.notify = {};
      for (const k of NOTE_KINDS) { const n = b.prefs.notify[k] ?? {}; p.notify[k] = { app: n.app !== false, email: n.email !== false }; }
    }
    if (typeof b.prefs.onboarded === "boolean") p.onboarded = b.prefs.onboarded;
    sets.push("prefs=?"); vals.push(JSON.stringify(p));
  }
  if (sets.length) await c.env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id=?`).bind(...vals, u.id).run();
  return c.json({ ok: true });
});

account.post("/me/password", async (c) => {
  const u = c.get("user");
  const b = await read(c);
  const row = await c.env.DB.prepare(`SELECT pass FROM users WHERE id=?`).bind(u.id).first<{ pass: string }>();
  // Signed up through a network: there is no current password to give, this sets the first one.
  if (row!.pass && !(await checkPassword(String(b.current ?? ""), row!.pass))) return fail("password_wrong", 403);
  if (weak(String(b.next ?? ""))) return fail("password_weak");
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET pass=? WHERE id=?`).bind(await hashPassword(String(b.next)), u.id),
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id=?`).bind(u.id),
  ]);
  await startSession(c as any, u.id); // other devices are logged out, this one stays in
  return c.json({ ok: true });
});

/** Everything SudoHook keeps about you, as one file (GDPR article 20). Network logins are never included. */
account.get("/me/export", async (c) => {
  const u = c.get("user");
  const db = c.env.DB;
  const spaces = (await db.prepare(`SELECT w.id, w.name, w.plan, w.timezone, w.created_at, m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=?`).bind(u.id).all<any>()).results;
  const out: any = { exported_at: new Date().toISOString(), profile: { name: u.name, email: u.email, language: u.lang, timezone: u.timezone, preferences: u.prefs, created_at: new Date(u.created_at).toISOString() }, workspaces: [] };
  for (const w of spaces) {
    const q = (sql: string) => db.prepare(sql).bind(w.id).all<any>().then((r) => r.results);
    const own = w.role === "owner" || w.role === "admin";
    out.workspaces.push({
      ...w,
      channels: await q(`SELECT id, provider, name, handle, timezone, paused, status, created_at FROM channels WHERE workspace_id=?`),
      posting_times: await q(`SELECT t.channel_id, t.days, t.time FROM posting_times t JOIN channels ch ON ch.id=t.channel_id WHERE ch.workspace_id=?`),
      posts: await db.prepare(`SELECT id, channel_id, status, text, options, publish_at, published_at, external_url, created_at FROM posts WHERE workspace_id=? ${own ? "" : "AND author_id=?"}`).bind(...(own ? [w.id] : [w.id, u.id])).all<any>().then((r) => r.results),
      media: await q(`SELECT id, post_id, name, mime, size, created_at FROM media WHERE workspace_id=?`),
      tags: await q(`SELECT name, color FROM tags WHERE workspace_id=?`),
      snippets: await q(`SELECT kind, name, text FROM snippets WHERE workspace_id=?`),
      commentCards: await q(`SELECT text, channels, tag_id, paused FROM comment_cards WHERE workspace_id=?`),
      members: own ? await q(`SELECT u.name, u.email, m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?`) : undefined,
    });
  }
  out.sign_in_with = (await db.prepare(`SELECT provider, created_at FROM identities WHERE user_id=?`).bind(u.id).all()).results;
  out.studio = {
    orders: (await db.prepare(`SELECT id, idea, format, count, start_date, end_date, language, answers, status, created_at FROM studio_orders WHERE created_by=?`).bind(u.id).all()).results,
    notes: (await db.prepare(`SELECT video_id, version_n, at_seconds, text, created_at FROM studio_notes WHERE author_id=?`).bind(u.id).all()).results,
  };
  out.connected_ai = (await db.prepare(`SELECT name, host, write, created_at, last_used_at FROM ai_grants WHERE user_id=?`).bind(u.id).all()).results;
  out.notifications = (await db.prepare(`SELECT kind, data, created_at, read_at FROM notifications WHERE user_id=?`).bind(u.id).all()).results;
  return new Response(JSON.stringify(out, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="sudohook-export-${new Date().toISOString().slice(0, 10)}.json"` } });
});

/** Deletes the person and every workspace they own (with its channels, posts and files). Needs the password and the word DELETE. */
account.post("/me/delete", async (c) => {
  const u = c.get("user");
  const b = await read(c);
  const row = await c.env.DB.prepare(`SELECT pass FROM users WHERE id=?`).bind(u.id).first<{ pass: string }>();
  if (row!.pass && !(await checkPassword(String(b.password ?? ""), row!.pass))) return fail("password_wrong", 403);
  if (!["DELETE", "SUPPRIMER"].includes(String(b.confirm ?? "").trim().toUpperCase())) return fail("confirm_word");
  await deleteUser(c.env, u.id);
  await endSession(c as any);
  return c.json({ ok: true });
});

/** The person and every workspace they own, for good (Settings → Your data, or the owner's control room). */
export async function deleteUser(env: Env, id: string) {
  const db = env.DB;
  const owned = (await db.prepare(`SELECT id FROM workspaces WHERE owner_id=?`).bind(id).all<{ id: string }>()).results;
  for (const w of owned) await deleteWorkspace(env, w.id);
  await db.batch([
    db.prepare(`DELETE FROM members WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM notifications WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM sessions WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM resets WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM identities WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM ai_grants WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM ai_codes WHERE user_id=?`).bind(id),
    db.prepare(`DELETE FROM eleven_keys WHERE created_by=?`).bind(id), // their key, their credits
    db.prepare(`UPDATE posts SET author_id=NULL WHERE author_id=?`).bind(id),
    db.prepare(`DELETE FROM users WHERE id=?`).bind(id),
  ]);
}

