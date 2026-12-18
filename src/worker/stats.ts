/**
 * Numbers of published posts (views, likes, comments, shares), read from each network by the minute timer.
 * A few posts per run, the longest-unread first: often while a post is young, then once a day, for two months.
 * Reading numbers never changes a post or a channel: a network that says no is simply asked again later.
 */
import { seal, unseal } from "./crypto";
import { ProviderError } from "./errors";
import { PROVIDERS } from "./providers";
import type { Env } from "./types";

const HOUR = 3600_000, DAY = 24 * HOUR;
const PER_RUN = 5;   // the free plan allows few outside calls in one run

export async function collectNumbers(env: Env, now = Date.now()) {
  const names = Object.keys(PROVIDERS).filter((k) => PROVIDERS[k].stats);
  const due = (await env.DB.prepare(
    `SELECT p.id, p.external_id, ch.id AS ch_id, ch.provider, ch.account_id, ch.token, ch.refresh, ch.token_expires_at
     FROM posts p JOIN channels ch ON ch.id=p.channel_id LEFT JOIN metrics m ON m.post_id=p.id
     WHERE p.status='published' AND p.external_id IS NOT NULL AND ch.demo=0 AND ch.status='ok' AND p.published_at>?1
       AND ch.provider IN (${names.map((n) => `'${n}'`).join(",")})
       AND COALESCE(m.updated_at,0) < ?2 - CASE WHEN ch.provider='x' THEN ${DAY} WHEN p.published_at>?2-${DAY} THEN ${HOUR / 2} WHEN p.published_at>?2-${7 * DAY} THEN ${6 * HOUR} ELSE ${DAY} END
     ORDER BY COALESCE(m.updated_at,0) LIMIT ${PER_RUN}`,
  ).bind(now - 60 * DAY, now).all<any>()).results;

  for (const p of due) {
    // Noted first, so a post the network refuses to talk about is not asked again every minute.
    await env.DB.prepare(`INSERT INTO metrics (post_id, updated_at) VALUES (?,?) ON CONFLICT(post_id) DO UPDATE SET updated_at=excluded.updated_at`).bind(p.id, now).run();
    try {
      const provider = PROVIDERS[p.provider];
      let access = await unseal(env, p.token);
      if (!access || (p.token_expires_at && p.token_expires_at < now + 60_000)) {
        const r = await unseal(env, p.refresh);
        if (!r) continue;
        const t = await provider.refresh(env, r);
        access = t.access;
        await env.DB.prepare(`UPDATE channels SET token=?, refresh=?, token_expires_at=? WHERE id=?`).bind(await seal(env, t.access), await seal(env, t.refresh ?? r), t.expiresAt ?? null, p.ch_id).run();
      }
      const n = await provider.stats!(env, { tokens: { access: access! }, accountId: p.account_id, externalId: p.external_id });
      const v = (x: unknown) => Math.max(0, Math.round(Number(x) || 0));
      await env.DB.prepare(`UPDATE metrics SET views=?, likes=?, comments=?, shares=?, saves=?, clicks=? WHERE post_id=?`)
        .bind(v(n.views), v(n.likes), v(n.comments), v(n.shares), v(n.saves), v(n.clicks), p.id).run();
    } catch (e) {
      if (!(e instanceof ProviderError)) console.error("numbers", p.provider, e);
    }
  }
}
