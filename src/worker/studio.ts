/**
 * SudoHook Studio: the order desk. A person orders videos, their own AI makes them on their computer and sends drafts
 * here, the person leaves notes (also at a precise second), and only what they approve goes to the calendar (unless they
 * switched that off for one order). Scheduling goes through the app's own posts route: same rules, roles and plan limits.
 *
 * Card states: todo, working, draft, changes, approved, scheduled, removed. "published" is read from the posts.
 */
import "../../public/library.js";
import { Hono, type Context } from "hono";
import { sha256, randomToken, signMedia } from "./crypto";
import { callApp } from "./internal";
import { posts } from "./posts";
import { RULES } from "./providers";
import { partsIn, zonedIn } from "./time";
import { studioPlan, type Ctx, type Env } from "./types";
import { atLeast, fail, mayUse, parse, read, str, uid } from "./util";
import { LANGUAGES, speak, VOICE_ID, voiceFail, voiceState } from "./voice";

type C = Context<Ctx>;
const STALE = 30 * 60_000;       // an AI that says nothing for this long loses its claim
const MAX_COUNT = 20;            // videos in one order
const MAX_VERSIONS = 30;
const MAX_NOTES = 100;           // open notes on one video
const VOICE_PER_VIDEO = 6000;    // characters of speech one video may cost
const FORMATS: Record<string, string> = { vertical: "1080x1920 (9:16)", square: "1080x1080 (1:1)", wide: "1920x1080 (16:9)" };
const origin = (c: C) => new URL(c.req.url).origin;
const who = (c: C) => ({ user: c.get("user"), ws: c.get("ws"), role: c.get("role"), access: c.get("access") });

/* ---------- what the workspace has used ---------- */
export async function usage(env: Env, ws: string, plan: string) {
  const now = new Date();
  const month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const p = studioPlan(plan);
  const [v, s, t] = await env.DB.batch<any>([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM studio_videos WHERE workspace_id=? AND created_at>=?`).bind(ws, month),
    env.DB.prepare(`SELECT COALESCE(SUM(size),0) AS n FROM (SELECT r2_key, MAX(size) AS size FROM media WHERE workspace_id=? GROUP BY r2_key)`).bind(ws),
    env.DB.prepare(`SELECT COALESCE(SUM(size),0) AS n FROM studio_uploads WHERE workspace_id=? AND expires_at>?`).bind(ws, Date.now()),
  ]);
  return { videos: { used: v.results[0].n as number, max: p.videos }, storage: { used: (s.results[0].n + t.results[0].n) as number, max: p.storage }, file: p.file };
}

/* ---------- finding things, only what this person may see ---------- */
const channelsOf = async (env: Env, ws: string) => (await env.DB.prepare(`SELECT id, provider, name, handle, locked FROM channels WHERE workspace_id=? ORDER BY position, created_at`).bind(ws).all<any>()).results;
/** An order's channels that still exist. Someone limited to some channels only sees orders that stay inside them. */
const chosen = (order: any, chans: any[]) => parse<string[]>(order.channels, []).map((id) => chans.find((x) => x.id === id)).filter(Boolean) as any[];
const visible = (c: C, order: any, chans: any[]) => order.status !== "deleted" && chosen(order, chans).every((ch) => mayUse(c, ch.id));

async function videoOf(c: C, id: string) {
  const video = await c.env.DB.prepare(`SELECT * FROM studio_videos WHERE id=? AND workspace_id=? AND state!='removed'`).bind(id, c.get("ws").id).first<any>();
  if (!video) return null;
  const order = await c.env.DB.prepare(`SELECT * FROM studio_orders WHERE id=?`).bind(video.order_id).first<any>();
  const chans = await channelsOf(c.env, c.get("ws").id);
  if (!order || !visible(c, order, chans)) return null;
  const [live] = await refresh(c.env, [video]);
  return { video: live, order, chans };
}
const mayManage = (c: C, order: any) => atLeast(c.get("role"), "editor") || order.created_by === c.get("user").id;

/** A scheduled card follows its posts: published when they all are, back to approved when they were taken off. */
async function refresh(env: Env, videos: any[]) {
  const ids = videos.filter((v) => v.state === "scheduled").flatMap((v) => parse<string[]>(v.post_ids, []));
  const found: any[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    found.push(...(await env.DB.prepare(`SELECT id, channel_id, status, publish_at, published_at, external_url, error FROM posts WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all<any>()).results);
  }
  const byId = new Map(found.map((p) => [p.id, p]));
  const back: D1PreparedStatement[] = [];
  const out = videos.map((v) => {
    if (v.state !== "scheduled") return { ...v, posts: [] as any[] };
    const mine = parse<string[]>(v.post_ids, []).map((id) => byId.get(id)).filter((p) => p && p.status !== "draft");
    if (!mine.length) {
      back.push(env.DB.prepare(`UPDATE studio_videos SET state='approved' WHERE id=? AND state='scheduled'`).bind(v.id));
      return { ...v, state: "approved", posts: [] };
    }
    return { ...v, posts: mine, state: mine.every((p: any) => p.status === "published") ? "published" : "scheduled", failed: mine.some((p: any) => p.status === "failed"), waiting: mine.some((p: any) => p.status === "pending") };
  });
  if (back.length) await env.DB.batch(back);
  return out;
}

declare global { var SH_LIB: any }
const mediaOf = (m: any) => (m ? { id: m.media_id ?? m.id, mime: m.mime, width: m.width, height: m.height, duration: m.duration, size: m.size } : null);
const orderView = (o: any, chans: any[], names: Map<string, string>) => ({
  id: o.id, idea: o.idea, format: o.format, count: o.count, start: o.start_date, end: o.end_date, channels: chosen(o, chans).map((x) => x.id), language: o.language,
  seconds: o.seconds, answers: parse(o.answers, {}), voice: o.voice_id ? { id: o.voice_id, name: o.voice_name } : null, auto: !!o.auto, status: o.status,
  created_at: o.created_at, created_by: o.created_by, by: names.get(o.created_by) ?? "",
});
const videoView = (v: any) => ({
  id: v.id, order_id: v.order_id, n: v.n, state: v.state, title: v.title, caption: v.caption, planned_at: v.planned_at, version: v.version, problem: v.problem,
  ai: v.state === "working" ? { name: v.claim_name, at: v.claim_at, quiet: Date.now() - (v.claim_at ?? 0) > STALE } : null,
  failed: !!v.failed, waiting: !!v.waiting, posts: v.posts ?? [],
});

export const studio = new Hono<Ctx>();

/* ---------- the Studio page ---------- */
studio.get("/studio", async (c) => {
  const ws = c.get("ws");
  const db = c.env.DB;
  const chans = await channelsOf(c.env, ws.id);
  const orders = (await db.prepare(`SELECT * FROM studio_orders WHERE workspace_id=? AND status!='deleted' ORDER BY created_at DESC LIMIT 300`).bind(ws.id).all<any>()).results.filter((o) => visible(c, o, chans));
  const [vids, latest, notes, people] = await db.batch<any>([
    db.prepare(`SELECT * FROM studio_videos WHERE workspace_id=? AND state!='removed' ORDER BY n`).bind(ws.id),
    db.prepare(`SELECT s.video_id, s.media_id, m.mime, m.width, m.height, m.duration, m.size FROM studio_versions s JOIN studio_videos v ON v.id=s.video_id AND v.version=s.n JOIN media m ON m.id=s.media_id WHERE s.workspace_id=?`).bind(ws.id),
    db.prepare(`SELECT video_id, COUNT(*) AS n FROM studio_notes WHERE workspace_id=? AND done_version IS NULL GROUP BY video_id`).bind(ws.id),
    db.prepare(`SELECT u.id, u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?`).bind(ws.id),
  ]);
  const videos = await refresh(c.env, vids.results);
  const M = new Map(latest.results.map((r: any) => [r.video_id, mediaOf(r)]));
  const N = new Map(notes.results.map((r: any) => [r.video_id, r.n]));
  const names = new Map<string, string>(people.results.map((p: any) => [p.id, p.name]));
  const ai = await db.prepare(`SELECT COUNT(*) AS n FROM ai_grants WHERE workspace_id=? AND write=1 AND refresh_expires>?`).bind(ws.id, Date.now()).first<{ n: number }>();
  return c.json({
    orders: orders.map((o) => ({ ...orderView(o, chans, names), videos: videos.filter((v) => v.order_id === o.id).map((v) => ({ ...videoView(v), media: M.get(v.id) ?? null, notes: N.get(v.id) ?? 0 })) })),
    usage: await usage(c.env, ws.id, ws.plan), voice: await voiceState(c.env, ws.id), canAuto: ws.plan !== "free", aiConnected: !!ai?.n,
  });
});

/* ---------- a new order ---------- */
const ymd = (v: unknown) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(v ?? "")); if (!m) return null; const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return new Date(t).toISOString().slice(0, 10) === m[0] ? { y: +m[1], m: +m[2], d: +m[3], t } : null; };

studio.post("/studio/orders", async (c) => {
  const b = await read(c);
  const ws = c.get("ws"), me = c.get("user"), db = c.env.DB;
  const idea = str(b.idea, 2000);
  if (!idea) return fail("studio_idea");
  const format = FORMATS[b.format] ? (b.format as string) : "vertical";
  const count = Number(b.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) return fail("studio_count", 400, { max: MAX_COUNT });
  const start = ymd(b.start), end = ymd(b.end);
  const t = partsIn(me.timezone, Date.now()), today = Date.UTC(t.y, t.m - 1, t.d);
  if (!start || !end || start.t < today || end.t < start.t || end.t - today > 366 * 86400_000) return fail("studio_dates");
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time) ? (b.time as string) : "18:00";
  const chans = await channelsOf(c.env, ws.id);
  const ids = [...new Set<string>((Array.isArray(b.channels) ? b.channels : []).map(String))].slice(0, 30);
  if (!ids.length) return fail("channel_needed");
  for (const id of ids) {
    const ch = chans.find((x) => x.id === id);
    if (!ch || !mayUse(c, id)) return fail("not_found", 404);
    if (ch.locked) return fail("channel_locked", 402, { channel: ch.name });
  }
  const language = LANGUAGES.includes(b.language) ? (b.language as string) : "en";
  const seconds = Math.min(600, Math.max(5, Math.round(Number(b.seconds)) || 30));
  const answers: Record<string, string> = {};
  for (const k of ["audience", "tone", "action", "extra"]) if (str(b.answers?.[k], 500)) answers[k] = str(b.answers[k], 500);
  if (b.style) {
    if (!globalThis.SH_LIB.get(String(b.style))) return fail("studio_style");
    answers.style = String(b.style);
  }
  let voiceId: string | null = null, voiceName: string | null = null;
  if (b.voice_id) {
    const v = VOICE_ID.test(String(b.voice_id)) ? await db.prepare(`SELECT s.voice_name FROM eleven_samples s JOIN eleven_keys k ON k.workspace_id=s.workspace_id WHERE s.workspace_id=? AND s.voice_id=? AND s.language=? AND s.confirmed_at IS NOT NULL`).bind(ws.id, String(b.voice_id), language).first<{ voice_name: string }>() : null;
    if (!v) return fail("voice_not_confirmed");
    voiceId = String(b.voice_id); voiceName = v.voice_name;
  }
  const auto = b.auto === true ? 1 : 0;
  if (auto && !atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  if (auto && ws.plan === "free") return fail("studio_auto_plan", 402);
  const used = await usage(c.env, ws.id, ws.plan);
  if (used.videos.used + count > used.videos.max) return fail("studio_quota", 402, { max: used.videos.max, left: Math.max(0, used.videos.max - used.videos.used) });

  const [h, min] = time.split(":").map(Number);
  const days = Math.round((end.t - start.t) / 86400_000) + 1;
  const now = Date.now(), orderId = uid();
  const perDay = new Map<number, number>();
  const videos = Array.from({ length: count }, (_, i) => {
    const d = Math.floor((i * days) / count), k = perDay.get(d) ?? 0;
    perDay.set(d, k + 1);
    const at = Math.max(zonedIn(me.timezone, start.y, start.m, start.d + d, h + 2 * k, min), now + (k + 1) * 3600_000);
    return db.prepare(`INSERT INTO studio_videos (id, workspace_id, order_id, n, state, planned_at, created_at, updated_at) VALUES (?,?,?,?,'todo',?,?,?)`).bind(uid(), ws.id, orderId, i + 1, at, now, now);
  });
  await db.batch([
    db.prepare(`INSERT INTO studio_orders (id, workspace_id, created_by, idea, format, count, start_date, end_date, channels, language, seconds, answers, voice_id, voice_name, auto, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(orderId, ws.id, me.id, idea, format, count, String(b.start), String(b.end), JSON.stringify(ids), language, seconds, JSON.stringify(answers), voiceId, voiceName, auto, now),
    ...videos,
  ]);
  // Two orders sent at the same moment must not both slip under the limit.
  if ((await usage(c.env, ws.id, ws.plan)).videos.used > used.videos.max) {
    await db.batch([db.prepare(`DELETE FROM studio_videos WHERE order_id=?`).bind(orderId), db.prepare(`DELETE FROM studio_orders WHERE id=?`).bind(orderId)]);
    return fail("studio_quota", 402, { max: used.videos.max, left: 0 });
  }
  return c.json({ id: orderId }, 201);
});

async function orderOf(c: C) {
  const order = await c.env.DB.prepare(`SELECT * FROM studio_orders WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).first<any>();
  return order && visible(c, order, await channelsOf(c.env, c.get("ws").id)) ? order : null;
}

/** The one switch of an order: send new drafts to the calendar without asking. */
studio.patch("/studio/orders/:id", async (c) => {
  const order = await orderOf(c);
  if (!order) return fail("not_found", 404);
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const auto = (await read(c)).auto === true ? 1 : 0;
  if (auto && c.get("ws").plan === "free") return fail("studio_auto_plan", 402);
  await c.env.DB.prepare(`UPDATE studio_orders SET auto=? WHERE id=?`).bind(auto, order.id).run();
  return c.json({ ok: true });
});

/** Stop making: cards without a draft go away (and give their place in the month's count back). */
async function cancel(env: Env, orderId: string) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE studio_orders SET status='cancelled', auto=0 WHERE id=?`).bind(orderId),
    env.DB.prepare(`DELETE FROM studio_videos WHERE order_id=? AND version=0`).bind(orderId),
    env.DB.prepare(`UPDATE studio_videos SET state=COALESCE(prev_state,'draft'), claim_grant=NULL, claim_name=NULL, claim_at=NULL WHERE order_id=? AND state='working'`).bind(orderId),
    env.DB.prepare(`UPDATE studio_videos SET state='draft' WHERE order_id=? AND state='changes'`).bind(orderId),
  ]);
}
studio.post("/studio/orders/:id/cancel", async (c) => {
  const order = await orderOf(c);
  if (!order) return fail("not_found", 404);
  if (!mayManage(c, order)) return fail("forbidden", 403);
  await cancel(c.env, order.id);
  return c.json({ ok: true });
});

/** Remove the order and its drafts' files. Scheduled videos have to come off the calendar first. */
studio.delete("/studio/orders/:id", async (c) => {
  const order = await orderOf(c);
  if (!order) return fail("not_found", 404);
  if (!mayManage(c, order)) return fail("forbidden", 403);
  const db = c.env.DB;
  const videos = await refresh(c.env, (await db.prepare(`SELECT * FROM studio_videos WHERE order_id=?`).bind(order.id).all<any>()).results);
  if (videos.some((v) => v.state === "scheduled")) return fail("studio_unschedule_first");
  await cancel(c.env, order.id);
  const files = (await db.prepare(`SELECT DISTINCT m.id, m.r2_key FROM studio_versions s JOIN media m ON m.id=s.media_id WHERE s.video_id IN (SELECT id FROM studio_videos WHERE order_id=?)`).bind(order.id).all<{ id: string; r2_key: string }>()).results;
  await db.batch([
    db.prepare(`DELETE FROM studio_notes WHERE video_id IN (SELECT id FROM studio_videos WHERE order_id=?)`).bind(order.id),
    db.prepare(`DELETE FROM studio_versions WHERE video_id IN (SELECT id FROM studio_videos WHERE order_id=?)`).bind(order.id),
    db.prepare(`UPDATE studio_videos SET state='removed', caption='', title='', post_ids='[]' WHERE order_id=?`).bind(order.id),
    db.prepare(`UPDATE studio_orders SET status='deleted', idea='', answers='{}' WHERE id=?`).bind(order.id),
  ]);
  for (const f of files) {
    await db.prepare(`DELETE FROM media WHERE id=? AND post_id IS NULL`).bind(f.id).run();
    if (!(await db.prepare(`SELECT 1 FROM media WHERE r2_key=? LIMIT 1`).bind(f.r2_key).first())) { await c.env.MEDIA.delete(f.r2_key); await c.env.MEDIA.delete(`${f.r2_key}.thumb`); }
  }
  return c.json({ ok: true });
});

/* ---------- one video ---------- */
studio.get("/studio/videos/:id", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  const db = c.env.DB;
  const [versions, notes, people, siblings] = await db.batch<any>([
    db.prepare(`SELECT s.*, m.mime, m.width, m.height, m.duration, m.size FROM studio_versions s JOIN media m ON m.id=s.media_id WHERE s.video_id=? ORDER BY s.n DESC`).bind(x.video.id),
    db.prepare(`SELECT id, version_n, at_seconds, text, author_id, author_name, created_at, seen_at, done_version FROM studio_notes WHERE video_id=? ORDER BY created_at`).bind(x.video.id),
    db.prepare(`SELECT u.id, u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?`).bind(c.get("ws").id),
    db.prepare(`SELECT id, n FROM studio_videos WHERE order_id=? AND state!='removed' ORDER BY n`).bind(x.order.id),
  ]);
  return c.json({
    video: videoView(x.video),
    order: orderView(x.order, x.chans, new Map(people.results.map((p: any) => [p.id, p.name]))),
    versions: versions.results.map((v: any) => ({ n: v.n, title: v.title, caption: v.caption, summary: v.summary, ai_name: v.ai_name, created_at: v.created_at, media: mediaOf(v) })),
    notes: notes.results, siblings: siblings.results,
  });
});

/** The person rewrites the caption or title, or moves the planned time, before it goes to the calendar. */
studio.patch("/studio/videos/:id", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  const b = await read(c);
  const v = x.video;
  if (!["todo", "draft", "changes", "approved"].includes(v.state)) return fail("studio_state");
  if (v.state === "approved" && !atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const caption = typeof b.caption === "string" ? str(b.caption, 5000) : v.caption;
  const title = typeof b.title === "string" ? str(b.title, 100) : v.title;
  let planned = v.planned_at;
  if (b.plannedAt !== undefined) {
    if (typeof b.plannedAt !== "number" || !Number.isFinite(b.plannedAt)) return fail("time_needed");
    if (b.plannedAt < Date.now()) return fail("time_past");
    if (b.plannedAt > Date.now() + 366 * 86400_000) return fail("time_far");
    planned = b.plannedAt;
  }
  await c.env.DB.prepare(`UPDATE studio_videos SET caption=?, title=?, planned_at=?, updated_at=? WHERE id=?`).bind(caption, title, planned, Date.now(), v.id).run();
  return c.json({ ok: true });
});

/* ---------- notes ---------- */
studio.post("/studio/videos/:id/notes", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  const v = x.video;
  if (x.order.status !== "open") return fail("studio_cancelled");
  if (v.state === "scheduled" || v.state === "published") return fail("studio_unschedule_first");
  if (!v.version) return fail("studio_no_draft");
  const b = await read(c);
  const text = str(b.text, 1000);
  if (!text) return fail("text_needed");
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM studio_notes WHERE video_id=? AND done_version IS NULL`).bind(v.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_NOTES) return fail("studio_notes_max");
  const version = Number.isInteger(b.version) && b.version >= 1 && b.version <= v.version ? (b.version as number) : v.version;
  const at = typeof b.at === "number" && Number.isFinite(b.at) && b.at >= 0 && b.at <= 86400 ? Math.round(b.at * 10) / 10 : null;
  const id = uid(), now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO studio_notes (id, video_id, workspace_id, version_n, at_seconds, text, author_id, author_name, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(id, v.id, v.workspace_id, version, at, text, c.get("user").id, c.get("user").name, now),
    c.env.DB.prepare(`UPDATE studio_videos SET state='changes', problem='', updated_at=? WHERE id=? AND state IN ('draft','approved','changes')`).bind(now, v.id),
  ]);
  return c.json({ id }, 201);
});

studio.delete("/studio/notes/:id", async (c) => {
  const note = await c.env.DB.prepare(`SELECT * FROM studio_notes WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).first<any>();
  const x = note ? await videoOf(c, note.video_id) : null;
  if (!x) return fail("not_found", 404);
  if (note.author_id !== c.get("user").id && !atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  if (note.done_version) return fail("studio_state");
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM studio_notes WHERE id=?`).bind(note.id),
    c.env.DB.prepare(`UPDATE studio_videos SET state='draft' WHERE id=? AND state='changes' AND NOT EXISTS (SELECT 1 FROM studio_notes WHERE video_id=? AND done_version IS NULL)`).bind(note.video_id, note.video_id),
  ]);
  return c.json({ ok: true });
});

/* ---------- approve, schedule, take off ---------- */
/** The format each network gets for this file. */
function formatFor(provider: string, format: string, media: any) {
  const video = String(media.mime).startsWith("video"), seconds = media.duration ?? 0;
  if (provider === "instagram") return video ? "reel" : "post";
  if (provider === "facebook") return video && format === "vertical" && seconds <= 90 ? "reel" : "post";
  if (provider === "youtube") return format !== "wide" && seconds <= 180 ? "short" : "video";
  if (provider === "tiktok") return video ? "video" : "photo";
  return RULES.formatsOf(provider)[0];
}

/** One post per channel, through the app's own route. Gives back the refusal, if any. */
async function toCalendar(c: C, video: any, order: any, chans: any[], at: number): Promise<Response | null> {
  const media = await c.env.DB.prepare(`SELECT m.* FROM studio_versions s JOIN media m ON m.id=s.media_id WHERE s.video_id=? AND s.n=?`).bind(video.id, video.version).first<any>();
  if (!media) return fail("file_missing");
  const list = chosen(order, chans).filter((ch) => mayUse(c, ch.id));
  if (!list.length) return fail("studio_no_channel");
  const title = video.title || str(order.idea, 90);
  const custom = Object.fromEntries(list.map((ch) => [ch.id, { options: { format: formatFor(ch.provider, order.format, media), title } }]));
  const r = await callApp([posts], c.env, c.executionCtx as ExecutionContext, origin(c), who(c), "/posts", "POST",
    { action: "schedule", channels: list.map((ch) => ch.id), text: video.caption, media: [{ id: media.id }], publishAt: at, custom });
  if (!r.ok) return Response.json(r.data, { status: r.status });
  // Drafts left over from an earlier time on the calendar go.
  for (const old of parse<string[]>(video.post_ids, [])) await callApp([posts], c.env, c.executionCtx as ExecutionContext, origin(c), who(c), `/posts/${encodeURIComponent(old)}`, "DELETE").catch(() => {});
  await c.env.DB.prepare(`UPDATE studio_videos SET state='scheduled', post_ids=?, planned_at=?, problem='', updated_at=? WHERE id=?`).bind(JSON.stringify(r.data.ids), at, Date.now(), video.id).run();
  return null;
}
const timeFrom = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

studio.post("/studio/videos/:id/approve", async (c) => {
  if (c.get("ai")) return fail("forbidden", 403); // an AI never approves
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  const v = x.video, b = await read(c);
  if (!["draft", "changes"].includes(v.state)) return fail("studio_state");
  // What gets approved is what was on the screen: a newer version must be looked at first.
  if (b.version !== v.version) return fail("studio_newer");
  const r = await c.env.DB.prepare(`UPDATE studio_videos SET state='approved', problem='', updated_at=? WHERE id=? AND version=? AND state IN ('draft','changes')`).bind(Date.now(), v.id, v.version).run();
  if (!r.meta.changes) return fail("studio_newer");
  if (b.schedule === true) {
    const refused = await toCalendar(c, { ...v, state: "approved" }, x.order, x.chans, timeFrom(b.publishAt, v.planned_at));
    if (refused) return refused; // approved, but not on the calendar: the person sees why
  }
  return c.json({ ok: true });
});

studio.post("/studio/videos/:id/unapprove", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  if (x.video.state !== "approved") return fail("studio_state");
  await c.env.DB.prepare(`UPDATE studio_videos SET state='draft', updated_at=? WHERE id=?`).bind(Date.now(), x.video.id).run();
  return c.json({ ok: true });
});

studio.post("/studio/videos/:id/schedule", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  // A person needs to be an editor; a connected AI may (the calendar then holds a contributor's posts for approval).
  if (!c.get("ai") && !atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  if (x.video.state !== "approved") return fail(x.video.state === "scheduled" || x.video.state === "published" ? "studio_already" : "studio_not_approved");
  const b = await read(c);
  const refused = await toCalendar(c, x.video, x.order, x.chans, timeFrom(b.publishAt, x.video.planned_at));
  return refused ?? c.json({ ok: true });
});

studio.post("/studio/videos/:id/unschedule", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  if (x.video.state !== "scheduled") return fail("studio_state");
  if (x.video.posts.some((p: any) => ["published", "sending"].includes(p.status))) return fail("already_published");
  for (const p of x.video.posts) await callApp([posts], c.env, c.executionCtx as ExecutionContext, origin(c), who(c), `/posts/${encodeURIComponent(p.id)}`, "DELETE");
  await c.env.DB.prepare(`UPDATE studio_videos SET state='approved', post_ids='[]', updated_at=? WHERE id=?`).bind(Date.now(), x.video.id).run();
  return c.json({ ok: true });
});

/** The AI went quiet (computer off, connection lost): put the card back in the list. */
studio.post("/studio/videos/:id/reset", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  if (x.video.state !== "working") return fail("studio_state");
  if (!mayManage(c, x.order)) return fail("forbidden", 403);
  await giveBack(c.env, x.video.id, "");
  return c.json({ ok: true });
});
const giveBack = (env: Env, id: string, problem: string) =>
  env.DB.prepare(`UPDATE studio_videos SET state=COALESCE(prev_state,'todo'), claim_grant=NULL, claim_name=NULL, claim_at=NULL, problem=?, updated_at=? WHERE id=? AND state='working'`).bind(problem, Date.now(), id).run();

/* ---------- what only a connected AI calls (mcp.ts sets "ai") ---------- */
const aiOnly = async (c: C, next: () => Promise<void>) => (c.get("ai") ? next() : fail("forbidden", 403));
studio.use("/studio/ai/*", aiOnly);

/** The notes not answered yet; reading them is what lets the next version count as answering them. */
async function openNotes(env: Env, videoId: string) {
  await env.DB.prepare(`UPDATE studio_notes SET seen_at=? WHERE video_id=? AND done_version IS NULL AND seen_at IS NULL`).bind(Date.now(), videoId).run();
  return (await env.DB.prepare(`SELECT at_seconds, text, author_name, version_n FROM studio_notes WHERE video_id=? AND done_version IS NULL ORDER BY at_seconds IS NOT NULL, at_seconds, created_at`).bind(videoId).all<any>())
    .results.map((n) => ({ at_seconds: n.at_seconds, note: n.text, from: n.author_name, about_version: n.version_n }));
}

/** The look the person picked in the style library, with what the AI needs to reproduce it. */
function styleOf(id: unknown) {
  const it = id ? globalThis.SH_LIB.get(String(id)) : null;
  if (!it) return undefined;
  const maker = globalThis.SH_LIB.MAKERS[it.by];
  return { name: it.en, made_by: it.maker ?? maker.name, official_page: it.page, preview_picture: it.img ?? undefined, preview_video: it.video ?? undefined, how: maker.how(it.ref, it) };
}

async function jobOf(c: C, video: any, order: any, chans: any[]) {
  const last = video.version ? await c.env.DB.prepare(`SELECT s.n, s.title, s.caption, s.summary, m.id, m.mime, m.duration FROM studio_versions s JOIN media m ON m.id=s.media_id WHERE s.video_id=? AND s.n=?`).bind(video.id, video.version).first<any>() : null;
  const others = (await c.env.DB.prepare(`SELECT title FROM studio_videos WHERE order_id=? AND id!=? AND title!=''`).bind(order.id, video.id).all<{ title: string }>()).results.map((r) => r.title);
  const notes = await openNotes(c.env, video.id);
  let previous: Record<string, unknown> | undefined;
  if (last) {
    const until = Date.now() + 86400_000;
    previous = { version: last.n, title: last.title, caption: video.caption, what_changed: last.summary, type: last.mime, seconds: last.duration, download_url: `${origin(c)}/m/${last.id}?e=${until}&s=${await signMedia(c.env, last.id, until)}` };
  }
  return {
    video_id: video.id, order_id: order.id, number: `${video.n} of ${order.count}`, kind: last ? "changes asked on a draft" : "new video",
    idea: order.idea, size: FORMATS[order.format], length_seconds: order.seconds, language: order.language, answers: parse(order.answers, {}),
    style: styleOf(parse<any>(order.answers, {}).style),
    channels: chosen(order, chans).map((ch) => `${ch.name} (${RULES.NETWORKS[ch.provider]?.name ?? ch.provider})`),
    planned_for: new Date(video.planned_at).toISOString(),
    voice: order.voice_id ? { name: order.voice_name, how: "Call make_voice_audio with video_id and the script: it uses this voice. Don't use another voice." } : "No voice-over was asked for.",
    other_videos_in_this_order: others, notes, previous_version: previous,
    next_steps: "Make the video file on the person's computer. Then start_upload, send the file to the address with curl, finish_upload, and submit_draft with the media_id, a caption and a title. If you cannot do it, call release_job and say why.",
  };
}

studio.post("/studio/ai/next", async (c) => {
  const ws = c.get("ws").id, ai = c.get("ai")!, db = c.env.DB;
  const chans = await channelsOf(c.env, ws);
  const rows = (await db.prepare(
    `SELECT v.*, (SELECT 1 FROM ai_grants g WHERE g.id=v.claim_grant) AS alive FROM studio_videos v JOIN studio_orders o ON o.id=v.order_id
     WHERE v.workspace_id=? AND o.status='open' AND v.state IN ('todo','changes','working')
     ORDER BY (v.claim_grant IS ?) DESC, (v.state='changes') DESC, v.planned_at, v.n LIMIT 200`,
  ).bind(ws, ai.id).all<any>()).results;
  for (const v of rows) {
    const mine = v.state === "working" && v.claim_grant === ai.id;
    if (v.state === "working" && !mine && v.alive && Date.now() - (v.claim_at ?? 0) < STALE) continue;
    const order = await db.prepare(`SELECT * FROM studio_orders WHERE id=?`).bind(v.order_id).first<any>();
    if (!order || !visible(c, order, chans)) continue;
    const r = await db.prepare(`UPDATE studio_videos SET state='working', prev_state=CASE WHEN state='working' THEN prev_state ELSE state END, claim_grant=?, claim_name=?, claim_at=?, problem='', updated_at=? WHERE id=? AND state=? AND claim_grant IS ? AND claim_at IS ?`)
      .bind(ai.id, ai.name, Date.now(), Date.now(), v.id, v.state, v.claim_grant, v.claim_at).run();
    if (!r.meta.changes) continue; // another AI took it a moment ago
    const left = rows.filter((x) => x.id !== v.id && x.state !== "working").length;
    return c.json({ job: await jobOf(c, v, order, chans), more_waiting: left });
  }
  return c.json({ job: null });
});

/** Notes and state of one card (also a sign of life from the AI working on it). */
studio.get("/studio/ai/videos/:id/notes", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  await c.env.DB.prepare(`UPDATE studio_videos SET claim_at=? WHERE id=? AND state='working' AND claim_grant=?`).bind(Date.now(), x.video.id, c.get("ai")!.id).run();
  return c.json({ state: x.video.state, version: x.video.version, notes: await openNotes(c.env, x.video.id) });
});

/** May this AI hand in something for this card now? Gives the refusal, if not. */
function mayWork(c: C, x: { video: any; order: any }) {
  const v = x.video;
  if (x.order.status !== "open") return fail("studio_cancelled");
  if (["approved", "scheduled", "published"].includes(v.state)) return fail("studio_locked");
  if (v.state === "working" && v.claim_grant !== c.get("ai")!.id && Date.now() - (v.claim_at ?? 0) < STALE) return fail("studio_taken");
  return null;
}

studio.post("/studio/ai/videos/:id/draft", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  const no = mayWork(c, x);
  if (no) return no;
  const v = x.video, b = await read(c), db = c.env.DB, ws = c.get("ws").id;
  if (v.version >= MAX_VERSIONS) return fail("studio_versions_max", 400, { max: MAX_VERSIONS });
  const media = await db.prepare(`SELECT * FROM media WHERE id=? AND workspace_id=? AND post_id IS NULL`).bind(String(b.media_id ?? ""), ws).first<any>();
  if (!media) return fail("file_missing");
  if (await db.prepare(`SELECT 1 FROM studio_versions WHERE media_id=?`).bind(media.id).first()) return fail("studio_same_file");
  const n = v.version + 1, now = Date.now();
  const caption = str(b.caption, 5000), title = str(b.title, 100);
  try {
    await db.prepare(`INSERT INTO studio_versions (id, video_id, workspace_id, n, media_id, title, caption, summary, ai_name, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .bind(uid(), v.id, ws, n, media.id, title, caption, str(b.summary, 1000), c.get("ai")!.name, now).run();
  } catch { return fail("studio_taken"); }
  await db.prepare(`UPDATE studio_notes SET done_version=? WHERE video_id=? AND done_version IS NULL AND seen_at IS NOT NULL`).bind(n, v.id).run();
  // A note written while the AI was working, that it never read, still asks for a change.
  const unread = await db.prepare(`SELECT 1 FROM studio_notes WHERE video_id=? AND done_version IS NULL`).bind(v.id).first();
  const state = unread ? "changes" : "draft";
  await db.prepare(`UPDATE studio_videos SET state=?, version=?, caption=?, title=?, claim_grant=NULL, claim_name=NULL, claim_at=NULL, problem='', updated_at=? WHERE id=?`)
    .bind(state, n, caption || v.caption, title || v.title, now, v.id).run();

  let scheduled = false, problem = "";
  if (state === "draft" && x.order.auto && c.get("ws").plan !== "free") {
    let at = v.planned_at;
    while (at < Date.now() + 10 * 60_000) at += 86400_000;
    const refused = await toCalendar(c, { ...v, version: n, caption: caption || v.caption, title: title || v.title }, x.order, x.chans, at);
    if (refused) {
      const d: any = await refused.json().catch(() => ({}));
      problem = String(d.error ?? "unknown");
      await db.prepare(`UPDATE studio_videos SET problem=? WHERE id=?`).bind(problem, v.id).run();
    } else scheduled = true;
  }
  const author = await db.prepare(`SELECT u.id, u.prefs FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=?`).bind(ws, x.order.created_by).first<{ id: string; prefs: string }>();
  if (author && parse<any>(author.prefs, {})?.notify?.draft_ready?.app !== false) {
    await db.prepare(`INSERT INTO notifications (id, user_id, workspace_id, kind, data, link, created_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(uid(), author.id, ws, "draft_ready", JSON.stringify({ title: title || v.title || str(x.order.idea, 60), n }), `/studio/v/${v.id}`, now).run();
  }
  const size = x.order.format, k = media.width && media.height ? media.width / media.height : 0;
  const wrongShape = k && ((size === "vertical" && k > 0.7) || (size === "square" && Math.abs(k - 1) > 0.1) || (size === "wide" && k < 1.3));
  return c.json({ version: n, state: scheduled ? "scheduled" : state, scheduled, problem: problem || undefined, warning: wrongShape ? `The file is ${media.width}x${media.height} but the order asks for ${FORMATS[size]}.` : undefined });
});

studio.post("/studio/ai/videos/:id/release", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  if (x.video.state !== "working" || x.video.claim_grant !== c.get("ai")!.id) return fail("studio_taken");
  await giveBack(c.env, x.video.id, str((await read(c)).reason, 300));
  return c.json({ ok: true });
});

/** Speech with the order's voice, paid by the workspace's own ElevenLabs credits. */
studio.post("/studio/ai/videos/:id/voice", async (c) => {
  const x = await videoOf(c, c.req.param("id"));
  if (!x) return fail("not_found", 404);
  const v = x.video, ws = c.get("ws").id, db = c.env.DB;
  if (v.state !== "working" || v.claim_grant !== c.get("ai")!.id) return fail("studio_claim_first");
  if (!x.order.voice_id) return fail("voice_none");
  const text = String((await read(c)).text ?? "").trim();
  if (!text) return fail("text_needed");
  if (text.length > 2500 || v.voice_chars + text.length > VOICE_PER_VIDEO) return fail("voice_long", 402, { left: Math.max(0, VOICE_PER_VIDEO - v.voice_chars) });
  // Counted before the call: two calls at once must not both pass.
  const r = await db.prepare(`UPDATE studio_videos SET voice_chars=voice_chars+?, claim_at=? WHERE id=? AND voice_chars+?<=?`).bind(text.length, Date.now(), v.id, text.length, VOICE_PER_VIDEO).run();
  if (!r.meta.changes) return fail("voice_long", 402, { left: 0 });
  let out: { bytes: ArrayBuffer; mime: string };
  try { out = await speak(c.env, ws, x.order.voice_id, text); }
  catch (e) {
    await db.prepare(`UPDATE studio_videos SET voice_chars=voice_chars-? WHERE id=?`).bind(text.length, v.id).run();
    return voiceFail(e);
  }
  const id = uid(), token = randomToken(), key = `${ws}/voice/${id}`;
  await c.env.MEDIA.put(key, out.bytes, { httpMetadata: { contentType: out.mime } });
  await db.prepare(`INSERT INTO studio_audio (id, workspace_id, token_hash, r2_key, mime, size, expires_at) VALUES (?,?,?,?,?,?,?)`).bind(id, ws, await sha256(token), key, out.mime, out.bytes.byteLength, Date.now() + 86400_000).run();
  return c.json({ download_url: `${origin(c)}/voice-file/${id}?t=${token}`, type: out.mime, bytes: out.bytes.byteLength, characters_used: v.voice_chars + text.length, characters_allowed: VOICE_PER_VIDEO });
});

/** Is this file a studio draft nobody approved yet? (A connected AI may not put it on the calendar by another door.) */
export async function unapprovedDraft(env: Env, ws: string, r2Keys: string[]) {
  for (const key of r2Keys) {
    const row = await env.DB.prepare(
      `SELECT 1 FROM media m JOIN studio_versions s ON s.media_id=m.id JOIN studio_videos v ON v.id=s.video_id
       WHERE m.r2_key=? AND m.workspace_id=? AND (v.state NOT IN ('approved','scheduled') OR v.version!=s.n) LIMIT 1`,
    ).bind(key, ws).first();
    if (row) return true;
  }
  return false;
}
/** Is this post one the Studio put on the calendar? */
export async function studioPost(env: Env, ws: string, postId: string) {
  return !!(await env.DB.prepare(`SELECT 1 FROM studio_videos, json_each(studio_videos.post_ids) j WHERE workspace_id=? AND j.value=? LIMIT 1`).bind(ws, postId).first());
}
