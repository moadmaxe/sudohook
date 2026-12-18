/** Comments under published posts: read them from each network into SudoHook's one inbox, and send the replies. */
import { ProviderError } from "./errors";
import { onNetwork } from "./posts";
import { PROVIDERS } from "./providers";
import type { Env } from "./types";
import { uid } from "./util";

const DAY = 86400_000;
const PER_RUN = 8; // posts per look, to stay small on every network's quota

/** Looks for new comments. `ws` + `soon`: someone has the page open. Without them: the every-minute clock. */
export async function syncComments(env: Env, o: { now?: number; ws?: string; soon?: boolean } = {}) {
  const now = o.now ?? Date.now();
  const names = Object.keys(PROVIDERS).filter((k) => PROVIDERS[k].readComments);
  const due = (await env.DB.prepare(
    `SELECT p.id AS post_id, p.external_id AS post_ext, p.workspace_id, ch.* FROM posts p JOIN channels ch ON ch.id=p.channel_id
     WHERE p.status='published' AND p.external_id IS NOT NULL AND ch.demo=0 AND ch.status='ok' AND p.published_at>?1
       AND ch.provider IN (${names.map((n) => `'${n}'`).join(",")}) AND COALESCE(p.comments_at,0) < ?2 AND (?3 IS NULL OR p.workspace_id=?3)
     ORDER BY COALESCE(p.comments_at,0), p.published_at DESC LIMIT ${PER_RUN}`,
  ).bind(now - 30 * DAY, now - (o.soon ? 30_000 : 10 * 60_000), o.ws ?? null).all<any>()).results;

  const errors: { channel: string; reason: string }[] = [];
  for (const p of due) {
    await env.DB.prepare(`UPDATE posts SET comments_at=? WHERE id=?`).bind(now, p.post_id).run(); // first: a refusal is not asked again at once
    try {
      const failed = await onNetwork(env, p, async (access) => {
        const found = await PROVIDERS[p.provider].readComments!(env, { tokens: { access }, accountId: p.account_id, postId: p.post_ext });
        for (const c of found) {
          await env.DB.prepare(
            `INSERT INTO comments (id, workspace_id, post_id, channel_id, author, text, at, reply, external_id, mine) VALUES (?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(post_id, external_id) DO UPDATE SET text=excluded.text, author=excluded.author, reply=COALESCE(excluded.reply, comments.reply), mine=excluded.mine`,
          ).bind(uid(), p.workspace_id, p.post_id, p.id, c.author.slice(0, 80), c.text.slice(0, 5000), c.at, c.reply?.slice(0, 2000) ?? null, c.id, c.mine ? 1 : 0).run();
        }
      });
      if (failed) errors.push({ channel: p.name, reason: String(((await failed.json()) as any)?.vars?.reason ?? "") });
    } catch (e) {
      if (!(e instanceof ProviderError)) console.error("comments", p.provider, e);
    }
  }
  return { checked: due.length, errors };
}
