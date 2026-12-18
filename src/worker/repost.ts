/** Winners and reposting: a post that did much better than its channel's usual gets posted again, when you choose or by itself. */
import { RULES } from "./providers";
import { managers, notify } from "./notify";
import { nextSlots, timesOf } from "./queue";
import { parse, uid } from "./util";
import type { Env } from "./types";

export interface RepostRules { mode: "off" | "suggest" | "auto"; score: number; perWeek: number; gapDays: number; skipped: string[]; lastAuto?: number }
export const DEFAULT_RULES: RepostRules = { mode: "suggest", score: 1.5, perWeek: 1, gapDays: 60, skipped: [] };
const DAY = 864e5;

export function rulesOf(raw: unknown): RepostRules {
  const r = { ...DEFAULT_RULES, ...parse<Partial<RepostRules>>(raw, {}) };
  return cleanRules(r);
}
export function cleanRules(r: any): RepostRules {
  const n = (v: unknown, lo: number, hi: number, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  return {
    mode: ["off", "suggest", "auto"].includes(r?.mode) ? r.mode : DEFAULT_RULES.mode,
    score: Math.round(n(r?.score, 1.1, 5, 1.5) * 10) / 10,
    perWeek: Math.round(n(r?.perWeek, 1, 7, 1)),
    gapDays: Math.round(n(r?.gapDays, 7, 365, 60)),
    ...(Number(r?.lastAuto) > 0 ? { lastAuto: Number(r.lastAuto) } : {}),
    skipped: (Array.isArray(r?.skipped) ? r.skipped : []).map(String).filter((s: string) => /^[\w-]{1,64}$/.test(s)).slice(-300),
  };
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The post the automatic mode would repost now, or null. Same rules as the Winners page. */
async function pick(env: Env, wsId: string, r: RepostRules, now: number) {
  const db = env.DB;
  const rows = (await db.prepare(
    `SELECT p.id, p.channel_id, p.repost_of, p.published_at, m.views, m.likes, m.comments, m.shares FROM posts p JOIN metrics m ON m.post_id=p.id JOIN channels ch ON ch.id=p.channel_id
     WHERE p.workspace_id=? AND p.status='published' AND p.published_at>? AND ch.paused=0 AND ch.locked=0 AND ch.status='ok'`,
  ).bind(wsId, now - 180 * DAY).all<any>()).results;
  const recent = (await db.prepare(`SELECT id, repost_of, status, publish_at, published_at, created_at FROM posts WHERE workspace_id=? AND repost_of IS NOT NULL`).bind(wsId).all<any>()).results;
  if (recent.filter((p) => p.created_at > now - 7 * DAY).length >= r.perWeek) return null;
  const usual = new Map<string, { n: number; byViews: boolean }>();
  for (const ch of new Set(rows.map((x) => x.channel_id))) {
    const of = rows.filter((x) => x.channel_id === ch), byViews = of.some((x) => x.views > 0);
    if (of.length >= 3) usual.set(ch, { n: median(of.map((x) => RULES.reach(x, byViews))), byViews });
  }
  const times = (p: any) => { const u = usual.get(p.channel_id); return u ? RULES.timesUsual(p, u.n, u.byViews) : 0; };
  const root = (p: any) => p.repost_of || p.id;
  const lastUse = (id: string) => Math.max(0, ...rows.filter((x) => x.repost_of === id).map((x) => x.published_at), ...recent.filter((x) => x.repost_of === id).map((x) => x.publish_at || x.created_at));
  const best = rows
    .filter((p) => times(p) >= r.score && !r.skipped.includes(root(p)))
    .filter((p) => !recent.some((x) => x.repost_of === root(p) && ["scheduled", "pending", "sending", "draft"].includes(x.status)))
    .filter((p) => lastUse(root(p)) < now - r.gapDays * DAY)
    .sort((a, b) => times(b) - times(a))[0];
  return best ?? null;
}

/** Automatic mode, once an hour: plans one winner again in its channel's first free posting time at least a day ahead, and tells the admins so they can cancel. */
export async function autoRepost(env: Env, origin: string, now = Date.now(), onlyWs?: string) {
  const db = env.DB;
  const spaces = (onlyWs
    ? await db.prepare(`SELECT id, owner_id, repost FROM workspaces WHERE id=?`).bind(onlyWs).all<any>()
    : await db.prepare(`SELECT id, owner_id, repost FROM workspaces WHERE paused=0 AND demo=0 AND repost LIKE '%"auto"%'`).all<any>()).results;
  let planned = 0;
  for (const ws of spaces) {
    const r = rulesOf(ws.repost);
    if (r.mode !== "auto") continue;
    // Spaced out even if you cancel one: a cancelled repost is not planned again straight away.
    if (r.lastAuto && now - r.lastAuto < (7 * DAY) / r.perWeek) continue;
    const p = await pick(env, ws.id, r, now);
    if (!p) continue;
    const src = await db.prepare(`SELECT p.*, ch.timezone, ch.name AS channel_name FROM posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.id=?`).bind(p.id).first<any>();
    const times = await timesOf(env, src.channel_id);
    const taken = new Set((await db.prepare(`SELECT publish_at FROM posts WHERE channel_id=? AND status IN ('scheduled','pending','sending') AND publish_at>?`).bind(src.channel_id, now).all<{ publish_at: number }>()).results.map((x) => x.publish_at));
    const at = nextSlots(src.timezone, times, now + DAY, 1, taken)[0];
    if (!at) continue;
    const id = uid();
    const files = (await db.prepare(`SELECT * FROM media WHERE post_id=? ORDER BY position`).bind(src.id).all<any>()).results;
    await db.batch([
      db.prepare(`INSERT INTO posts (id, workspace_id, channel_id, author_id, status, text, options, publish_at, queued, repost_of, created_at, updated_at) VALUES (?,?,?,?,'scheduled',?,?,?,0,?,?,?)`)
        .bind(id, ws.id, src.channel_id, ws.owner_id, src.text, src.options, at, src.repost_of || src.id, now, now),
      ...files.map((m, i) => db.prepare(`INSERT INTO media (id, workspace_id, post_id, position, r2_key, mime, size, name, width, height, duration, alt, role, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'main',?)`)
        .bind(uid(), ws.id, id, i, m.r2_key, m.mime, m.size, m.name, m.width, m.height, m.duration, m.alt, now)),
    ]);
    const when = new Date(at).toLocaleString("en-GB", { timeZone: src.timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    await notify(env, { workspaceId: ws.id, users: await managers(env, ws.id), kind: "repost", data: { channel: src.channel_name, when }, link: `/winners`, origin });
    await db.prepare(`UPDATE workspaces SET repost=? WHERE id=?`).bind(JSON.stringify({ ...r, lastAuto: now }), ws.id).run();
    planned++;
  }
  return planned;
}
