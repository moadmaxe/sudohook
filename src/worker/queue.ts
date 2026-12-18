/** Each channel's queue, Buffer style: posting times (days + hour, in the channel's time zone) and posts that take the next free one. */
import { partsIn, zonedIn } from "./time";
import type { Env } from "./types";

export interface PostingTime { id: string; days: number; time: string }

/** The next `count` posting times after `from` that nothing else uses. */
export function nextSlots(tz: string, times: PostingTime[], from: number, count: number, taken: Set<number>): number[] {
  const out: number[] = [];
  if (!times.length || count <= 0) return out;
  const sorted = [...times].sort((a, b) => a.time.localeCompare(b.time));
  const start = partsIn(tz, from);
  for (let day = 0; day < 400 && out.length < count; day++) {
    const noon = zonedIn(tz, start.y, start.m, start.d + day, 12, 0);
    const p = partsIn(tz, noon);
    for (const t of sorted) {
      if (!(t.days & (1 << p.wd))) continue;
      const [h, m] = t.time.split(":").map(Number);
      const at = zonedIn(tz, p.y, p.m, p.d, h, m);
      if (at > from && !taken.has(at)) { out.push(at); taken.add(at); }
      if (out.length >= count) break;
    }
  }
  return out;
}

export async function timesOf(env: Env, channelId: string) {
  return (await env.DB.prepare(`SELECT id, days, time FROM posting_times WHERE channel_id=? ORDER BY time`).bind(channelId).all<PostingTime>()).results;
}

/** Gives the queued posts of a channel, in `order` (default: their current order), the channel's next free posting times. */
export async function reflow(env: Env, channelId: string, order?: string[]) {
  const db = env.DB;
  const ch = await db.prepare(`SELECT timezone FROM channels WHERE id=?`).bind(channelId).first<{ timezone: string }>();
  if (!ch) return;
  const times = await timesOf(env, channelId);
  const queued = (await db.prepare(
    `SELECT id FROM posts WHERE channel_id=? AND queued=1 AND status IN ('scheduled','pending') ORDER BY COALESCE(publish_at, 9e15), created_at`,
  ).bind(channelId).all<{ id: string }>()).results.map((r) => r.id);
  if (!queued.length) return;
  let ids = queued;
  if (order) {
    const known = new Set(queued);
    ids = [...order.filter((id) => known.has(id)), ...queued.filter((id) => !order.includes(id))];
  }
  const now = Date.now();
  const taken = new Set((await db.prepare(
    `SELECT publish_at FROM posts WHERE channel_id=? AND queued=0 AND status IN ('scheduled','pending','sending') AND publish_at>?`,
  ).bind(channelId, now).all<{ publish_at: number }>()).results.map((r) => r.publish_at));
  const slots = nextSlots(ch.timezone, times, now + 60_000, ids.length, taken);
  await db.batch(ids.map((id, i) => db.prepare(`UPDATE posts SET publish_at=?, updated_at=? WHERE id=?`).bind(slots[i] ?? null, now, id)));
}

export const shuffled = <T>(list: T[]) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
