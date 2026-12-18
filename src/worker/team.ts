/** Workspaces, the people in them, invitations and roles. */
import { isTester } from "./channels";
import { billingOpen, cancelSubscription, testMoney } from "./billing";
import { applyLimits, setPlan } from "./plan";
import { Hono } from "hono";
import { cleanRules, rulesOf } from "./repost";
import { randomToken, sha256 } from "./crypto";
import { sendEmail } from "./notify";
import { newWorkspace } from "./session";
import { siteSettings } from "./site";
import { validZone } from "./time";
import { atLeast, EMAIL, fail, parse, read, str, uid } from "./util";
import { PLANS, type Ctx, type Env, type Role } from "./types";

const ROLES: Role[] = ["admin", "editor", "contributor"];

export const team = new Hono<Ctx>();

/** Everything the app needs to start: who you are, where you are, what you may do. */
team.get("/me", async (c) => {
  const u = c.get("user"), ws = c.get("ws");
  const db = c.env.DB;
  const [spaces, unread, channels, members] = await db.batch<any>([
    db.prepare(`SELECT w.id, w.name, w.demo, w.picture, m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY w.created_at`).bind(u.id),
    db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL`).bind(u.id),
    db.prepare(`SELECT COUNT(*) AS n FROM channels WHERE workspace_id=?`).bind(ws.id),
    db.prepare(`SELECT COUNT(*) AS n FROM members WHERE workspace_id=?`).bind(ws.id),
  ]);
  const { stripe_customer, stripe_sub, ...mine } = ws as any;
  return c.json({
    billing: { open: billingOpen(c.env), test: testMoney(c.env), customer: !!stripe_customer, subscribed: !!stripe_sub },
    user: u, workspace: { ...mine, repost: rulesOf((ws as any).repost) }, role: c.get("role"), access: c.get("access"),
    workspaces: spaces.results, unread: unread.results[0].n,
    plan: { id: ws.plan, ...(PLANS[ws.plan] ?? PLANS.free), usedChannels: channels.results[0].n, usedMembers: members.results[0].n },
    testMode: c.env.LOCAL === "1",
    tester: isTester(c),
    contact: c.env.CONTACT_EMAIL || "",
    site: await siteSettings(c.env),
  });
});

team.post("/workspaces", async (c) => {
  const b = await read(c);
  const name = str(b.name, 60);
  if (!name) return fail("name_needed");
  const id = await newWorkspace(c.env, c.get("user"), name);
  return c.json({ id }, 201);
});

team.post("/workspaces/switch", async (c) => {
  const b = await read(c);
  const ok = await c.env.DB.prepare(`SELECT 1 FROM members WHERE user_id=? AND workspace_id=?`).bind(c.get("user").id, String(b.id)).first();
  if (!ok) return fail("not_found", 404);
  await c.env.DB.prepare(`UPDATE users SET current_ws=? WHERE id=?`).bind(String(b.id), c.get("user").id).run();
  return c.json({ ok: true });
});

team.patch("/workspace", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const b = await read(c);
  const ws = c.get("ws");
  if (b.name !== undefined) { const n = str(b.name, 60); if (!n) return fail("name_needed"); await c.env.DB.prepare(`UPDATE workspaces SET name=? WHERE id=?`).bind(n, ws.id).run(); }
  if (b.picture !== undefined) {
    const pic = b.picture === null ? null : String(b.picture);
    if (pic !== null && !(pic.length <= 80_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(pic))) return fail("bad_value");
    await c.env.DB.prepare(`UPDATE workspaces SET picture=? WHERE id=?`).bind(pic, ws.id).run();
  }
  if (b.timezone !== undefined) { if (!validZone(b.timezone)) return fail("zone_bad"); await c.env.DB.prepare(`UPDATE workspaces SET timezone=? WHERE id=?`).bind(b.timezone, ws.id).run(); }
  if (typeof b.paused === "boolean") await c.env.DB.prepare(`UPDATE workspaces SET paused=? WHERE id=?`).bind(b.paused ? 1 : 0, ws.id).run();
  if (b.repost && typeof b.repost === "object") await c.env.DB.prepare(`UPDATE workspaces SET repost=? WHERE id=?`).bind(JSON.stringify(cleanRules({ ...rulesOf((ws as any).repost), ...b.repost })), ws.id).run();
  return c.json({ ok: true });
});

/** Test mode only: try the paid plans before payments exist. */
team.post("/workspace/plan", async (c) => {
  if (c.env.LOCAL !== "1") return fail("payments_later", 403);
  if (c.get("role") !== "owner") return fail("forbidden", 403);
  const plan = String((await read(c)).plan);
  if (!PLANS[plan]) return fail("bad_value");
  await setPlan(c.env, c.get("ws").id, plan, "test");
  return c.json({ ok: true });
});

team.delete("/workspace", async (c) => {
  if (c.get("role") !== "owner") return fail("forbidden", 403);
  const b = await read(c);
  if (String(b.confirm ?? "").trim() !== c.get("ws").name) return fail("confirm_name");
  await deleteWorkspace(c.env, c.get("ws").id);
  return c.json({ ok: true });
});

team.post("/workspace/leave", async (c) => {
  if (c.get("role") === "owner") return fail("owner_cannot_leave");
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM members WHERE workspace_id=? AND user_id=?`).bind(c.get("ws").id, c.get("user").id),
    c.env.DB.prepare(`UPDATE users SET current_ws=NULL WHERE id=?`).bind(c.get("user").id),
    c.env.DB.prepare(`DELETE FROM ai_grants WHERE workspace_id=? AND user_id=?`).bind(c.get("ws").id, c.get("user").id),
    c.env.DB.prepare(`DELETE FROM eleven_keys WHERE workspace_id=? AND created_by=?`).bind(c.get("ws").id, c.get("user").id), // their key, their credits
  ]);
  return c.json({ ok: true });
});

team.get("/team", async (c) => {
  const ws = c.get("ws");
  const members = (await c.env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.avatar, m.role, m.channels, m.locked, m.created_at FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY m.created_at`,
  ).bind(ws.id).all<any>()).results.map((m) => ({ ...m, channels: m.channels ? parse(m.channels, []) : null }));
  const invites = atLeast(c.get("role"), "admin")
    ? (await c.env.DB.prepare(`SELECT id, email, role, created_at, expires_at FROM invites WHERE workspace_id=? ORDER BY created_at DESC`).bind(ws.id).all()).results
    : [];
  return c.json({ members, invites });
});

team.post("/team/invites", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ws = c.get("ws"), me = c.get("user");
  const b = await read(c);
  const email = str(b.email, 254).toLowerCase();
  const role = ROLES.includes(b.role) ? (b.role as Role) : "editor";
  if (!EMAIL.test(email)) return fail("email_bad");
  if (role === "admin" && c.get("role") !== "owner") return fail("forbidden", 403);
  if (await c.env.DB.prepare(`SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.email=?`).bind(ws.id, email).first()) return fail("already_member", 409);
  const limit = (PLANS[ws.plan] ?? PLANS.free).members;
  const used = await c.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM members WHERE workspace_id=?1) + (SELECT COUNT(*) FROM invites WHERE workspace_id=?1 AND expires_at>?2 AND email!=?3) AS n`).bind(ws.id, Date.now(), email).first<{ n: number }>();
  if ((used?.n ?? 0) >= limit) return fail("plan_members", 402, { max: limit });
  const token = randomToken();
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM invites WHERE workspace_id=? AND email=?`).bind(ws.id, email),
    c.env.DB.prepare(`INSERT INTO invites (id, workspace_id, email, role, token, invited_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(uid(), ws.id, email, role, await sha256(token), me.id, Date.now(), Date.now() + 7 * 86400_000),
  ]);
  const link = `${new URL(c.req.url).origin}/invite/${token}`;
  const lang = (await c.env.DB.prepare(`SELECT lang FROM users WHERE email=?`).bind(email).first<{ lang: string }>())?.lang ?? me.lang;
  await sendEmail(c.env, email, "invite", lang, { who: me.name, ws: ws.name, link });
  return c.json({ link }, 201); // shown once, so the link can also be sent by hand
});

team.delete("/team/invites/:id", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  await c.env.DB.prepare(`DELETE FROM invites WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).run();
  return c.json({ ok: true });
});

/** Change someone's role or the channels they may use. Nobody changes the owner. */
team.patch("/team/:user", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ws = c.get("ws");
  const target = await c.env.DB.prepare(`SELECT role FROM members WHERE workspace_id=? AND user_id=?`).bind(ws.id, c.req.param("user")).first<{ role: Role }>();
  if (!target) return fail("not_found", 404);
  if (target.role === "owner") return fail("owner_fixed", 403);
  const b = await read(c);
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) return fail("bad_value");
    if ((b.role === "admin" || target.role === "admin") && c.get("role") !== "owner") return fail("forbidden", 403);
    await c.env.DB.prepare(`UPDATE members SET role=? WHERE workspace_id=? AND user_id=?`).bind(b.role, ws.id, c.req.param("user")).run();
  }
  if (b.channels !== undefined) {
    const list = b.channels === null ? null : Array.isArray(b.channels) ? b.channels.map(String).slice(0, 100) : undefined;
    if (list === undefined) return fail("bad_value");
    await c.env.DB.prepare(`UPDATE members SET channels=? WHERE workspace_id=? AND user_id=?`).bind(list ? JSON.stringify(list) : null, ws.id, c.req.param("user")).run();
  }
  return c.json({ ok: true });
});

team.delete("/team/:user", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ws = c.get("ws");
  const target = await c.env.DB.prepare(`SELECT role FROM members WHERE workspace_id=? AND user_id=?`).bind(ws.id, c.req.param("user")).first<{ role: Role }>();
  if (!target) return fail("not_found", 404);
  if (target.role === "owner") return fail("owner_fixed", 403);
  if (target.role === "admin" && c.get("role") !== "owner") return fail("forbidden", 403);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM members WHERE workspace_id=? AND user_id=?`).bind(ws.id, c.req.param("user")),
    c.env.DB.prepare(`UPDATE users SET current_ws=NULL WHERE id=? AND current_ws=?`).bind(c.req.param("user"), ws.id),
    c.env.DB.prepare(`DELETE FROM ai_grants WHERE workspace_id=? AND user_id=?`).bind(ws.id, c.req.param("user")),
    c.env.DB.prepare(`DELETE FROM eleven_keys WHERE workspace_id=? AND created_by=?`).bind(ws.id, c.req.param("user")),
  ]);
  await applyLimits(c.env, ws.id);
  return c.json({ ok: true });
});

/** Removes a workspace and everything in it, stored files included (when no other workspace uses them). */
export async function deleteWorkspace(env: Env, id: string) {
  await cancelSubscription(env, id);
  const db = env.DB;
  const keys = (await db.prepare(`SELECT DISTINCT r2_key FROM media WHERE workspace_id=?`).bind(id).all<{ r2_key: string }>()).results;
  const del = (sql: string) => db.prepare(sql).bind(id);
  await db.batch([
    del(`DELETE FROM post_tags WHERE post_id IN (SELECT id FROM posts WHERE workspace_id=?)`),
    del(`DELETE FROM metrics WHERE post_id IN (SELECT id FROM posts WHERE workspace_id=?)`),
    del(`DELETE FROM publish_events WHERE post_id IN (SELECT id FROM posts WHERE workspace_id=?)`),
    del(`DELETE FROM posting_times WHERE channel_id IN (SELECT id FROM channels WHERE workspace_id=?)`),
    del(`DELETE FROM posts WHERE workspace_id=?`), del(`DELETE FROM media WHERE workspace_id=?`), del(`DELETE FROM comments WHERE workspace_id=?`),
    del(`DELETE FROM tags WHERE workspace_id=?`), del(`DELETE FROM channel_groups WHERE workspace_id=?`), del(`DELETE FROM snippets WHERE workspace_id=?`), del(`DELETE FROM comment_cards WHERE workspace_id=?`),
    del(`DELETE FROM channels WHERE workspace_id=?`), del(`DELETE FROM invites WHERE workspace_id=?`), del(`DELETE FROM notifications WHERE workspace_id=?`),
    del(`DELETE FROM oauth_states WHERE workspace_id=?`), del(`DELETE FROM ai_grants WHERE workspace_id=?`),
    del(`DELETE FROM studio_notes WHERE workspace_id=?`), del(`DELETE FROM studio_versions WHERE workspace_id=?`), del(`DELETE FROM studio_videos WHERE workspace_id=?`), del(`DELETE FROM studio_orders WHERE workspace_id=?`),
    del(`DELETE FROM studio_uploads WHERE workspace_id=?`), del(`DELETE FROM studio_audio WHERE workspace_id=?`), del(`DELETE FROM eleven_keys WHERE workspace_id=?`), del(`DELETE FROM eleven_samples WHERE workspace_id=?`), del(`DELETE FROM ai_codes WHERE workspace_id=?`), del(`DELETE FROM members WHERE workspace_id=?`),
    del(`UPDATE users SET current_ws=NULL WHERE current_ws=?`), del(`DELETE FROM workspaces WHERE id=?`),
  ]);
  for (const k of keys) if (!(await db.prepare(`SELECT 1 FROM media WHERE r2_key=? LIMIT 1`).bind(k.r2_key).first())) { await env.MEDIA.delete(k.r2_key); await env.MEDIA.delete(`${k.r2_key}.thumb`); }
}
