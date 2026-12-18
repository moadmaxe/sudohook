/** What a plan change does to a workspace: nothing is ever deleted, what goes over the plan waits. */
import { PLANS, type Env } from "./types";

export const RANK: Record<string, number> = { free: 0, essentials: 1, team: 2 };

/** Channels beyond the plan stop posting, people beyond it can only look. A bigger plan gives everything back.
 *  Who stays: what is already active first, then the oldest; the owner always. */
export async function applyLimits(env: Env, wsId: string) {
  const db = env.DB;
  const ws = await db.prepare(`SELECT plan FROM workspaces WHERE id=?`).bind(wsId).first<{ plan: string }>();
  if (!ws) return;
  const limit = PLANS[ws.plan] ?? PLANS.free;
  const channels = (await db.prepare(`SELECT id, locked FROM channels WHERE workspace_id=? ORDER BY locked, position, created_at`).bind(wsId).all<{ id: string; locked: number }>()).results;
  const people = (await db.prepare(`SELECT user_id AS id, locked FROM members WHERE workspace_id=? ORDER BY (role='owner') DESC, locked, created_at`).bind(wsId).all<{ id: string; locked: number }>()).results;
  const changes = [
    ...channels.map((c, i) => ({ c, on: i >= limit.channels ? 1 : 0 })).filter(({ c, on }) => c.locked !== on)
      .map(({ c, on }) => db.prepare(`UPDATE channels SET locked=? WHERE id=?`).bind(on, c.id)),
    ...people.map((m, i) => ({ m, on: i >= limit.members ? 1 : 0 })).filter(({ m, on }) => m.locked !== on)
      .map(({ m, on }) => db.prepare(`UPDATE members SET locked=? WHERE workspace_id=? AND user_id=?`).bind(on, wsId, m.id)),
  ];
  if (changes.length) await db.batch(changes);
}

export async function setPlan(env: Env, wsId: string, plan: string, source = "stripe") {
  const old = await env.DB.prepare(`SELECT plan FROM workspaces WHERE id=?`).bind(wsId).first<{ plan: string }>();
  await env.DB.prepare(`UPDATE workspaces SET plan=?, next_plan=NULL WHERE id=?`).bind(plan, wsId).run();
  if (old) await notePlan(env, wsId, old.plan, plan, source);
  await applyLimits(env, wsId);
}

/** Keeps the history of plan changes (the control room's upgrades and churn). Never stops the change itself. */
export async function notePlan(env: Env, wsId: string, from: string, to: string, source: string) {
  if (from === to) return;
  await env.DB.prepare(`INSERT INTO plan_events (workspace_id, plan_from, plan_to, source, at) VALUES (?,?,?,?,?)`)
    .bind(wsId, from, to, source, Date.now()).run().catch(() => {});
}

/** Every minute: a downgrade or a cancellation takes effect when the paid month is over. */
export async function applyDuePlans(env: Env, now = Date.now()) {
  const due = (await env.DB.prepare(`SELECT id, next_plan FROM workspaces WHERE next_plan IS NOT NULL AND period_end<=?`).bind(now).all<{ id: string; next_plan: string }>()).results;
  for (const w of due) await setPlan(env, w.id, w.next_plan, "period_end");
}
