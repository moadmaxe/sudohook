import type { Context, Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { randomToken, sha256 } from "./crypto";
import { fail, parse, uid } from "./util";
import { PLANS, type Ctx, type Env, type Role, type User, type Workspace } from "./types";

const COOKIE = "sh_session";
const DAYS = 30;
const DAY = 86400_000;

/** Opens a session: a random secret in an HttpOnly cookie; only its SHA-256 is stored. */
export async function startSession(c: Context<Ctx>, userId: string) {
  const token = randomToken();
  const now = Date.now();
  await c.env.DB.prepare(`INSERT INTO sessions (id, user_id, created_at, expires_at, agent) VALUES (?,?,?,?,?)`)
    .bind(await sha256(token), userId, now, now + DAYS * DAY, (c.req.header("User-Agent") ?? "").slice(0, 200)).run();
  setCookie(c, COOKIE, token, {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: DAYS * 86400,
    secure: new URL(c.req.url).protocol === "https:",
  });
}

export async function endSession(c: Context<Ctx>) {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare(`DELETE FROM sessions WHERE id=?`).bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: "/" });
}

export async function currentUser(c: Context<Ctx>): Promise<User | null> {
  const token = getCookie(c, COOKIE);
  if (!token || token.length > 100) return null;
  const id = await sha256(token);
  const now = Date.now();
  const row = await c.env.DB.prepare(
    `SELECT u.*, s.expires_at AS s_exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id=? AND s.expires_at>?`,
  ).bind(id, now).first<any>();
  if (!row || row.suspended) return null; // suspended from the control room: logged out everywhere
  // Sliding: someone who uses the app stays logged in; 30 days without a visit logs out.
  if (row.s_exp - now < (DAYS - 1) * DAY) await c.env.DB.prepare(`UPDATE sessions SET expires_at=? WHERE id=?`).bind(now + DAYS * DAY, id).run();
  const { pass, s_exp, suspended, ...user } = row;
  return { ...user, has_password: !!pass, prefs: parse(user.prefs, {}) };
}

/** Makes a workspace for a new person (or one who left every other workspace). */
export async function newWorkspace(env: Env, user: { id: string; name: string; timezone?: string }, name?: string, demo = 0) {
  const id = uid();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO workspaces (id, name, owner_id, timezone, demo, created_at, plan) VALUES (?,?,?,?,?,?,?)`)
      .bind(id, name || `${user.name || "My"} workspace`.slice(0, 60), user.id, user.timezone || "Europe/Paris", demo, now, demo ? "team" : (PLANS[env.DEFAULT_PLAN ?? ""] ? env.DEFAULT_PLAN : "free")),
    env.DB.prepare(`INSERT INTO members (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)`).bind(id, user.id, "owner", now),
    env.DB.prepare(`UPDATE users SET current_ws=? WHERE id=?`).bind(id, user.id),
  ]);
  return id;
}

/** Every /api route behind this needs a logged-in person, and works inside their current workspace. */
export async function needUser(c: Context<Ctx>, next: Next) {
  const user = await currentUser(c);
  if (!user) return fail("login", 401);
  const db = c.env.DB;
  let m = user.current_ws
    ? await db.prepare(`SELECT w.*, m.role, m.channels AS access, m.locked AS over_plan FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? AND m.workspace_id=?`).bind(user.id, user.current_ws).first<any>()
    : null;
  if (!m) {
    m = await db.prepare(`SELECT w.*, m.role, m.channels AS access, m.locked AS over_plan FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY m.created_at LIMIT 1`).bind(user.id).first<any>();
    if (!m) {
      await newWorkspace(c.env, user);
      return needUser(c, next);
    }
    await db.prepare(`UPDATE users SET current_ws=? WHERE id=?`).bind(m.id, user.id).run();
    user.current_ws = m.id;
  }
  const { role, access, over_plan, ...ws } = m;
  // More people than the plan allows: the extra ones can look, leave or switch, not change the workspace.
  if (over_plan && c.req.method !== "GET" && !/^\/api\/(workspaces|workspace\/leave|me|account|notifications|ai)/.test(c.req.path)) return fail("over_plan", 402);
  c.set("user", user);
  c.set("ws", ws as Workspace);
  c.set("role", role as Role);
  c.set("access", access ? parse<string[]>(access, []) : null);
  await next();
}

/** Too many wrong passwords from one address or for one email: wait 15 minutes. */
export async function tooMany(env: Env, keys: string[]) {
  const since = Date.now() - 15 * 60_000;
  for (const k of keys) {
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM login_attempts WHERE key=? AND at>?`).bind(k, since).first<{ n: number }>();
    if ((n?.n ?? 0) >= 8) return true;
  }
  return false;
}
export async function noteFailure(env: Env, keys: string[]) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM login_attempts WHERE at<?`).bind(now - DAY),
    ...keys.map((k) => env.DB.prepare(`INSERT INTO login_attempts (key, at) VALUES (?,?)`).bind(k, now)),
  ]);
}
