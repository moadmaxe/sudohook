import { syncComments } from "./inbox";
import { applyDuePlans } from "./plan";
import { coverFile, onNetwork } from "./posts";
/** Runs every minute (and on each visit on the laptop): publishes what is due, through each channel's network. */
import { seal, signMedia, unseal } from "./crypto";
import { ProviderError } from "./errors";
import { managers, notify } from "./notify";
import { PROVIDERS, RULES, type PublishResult } from "./providers";
import { autoRepost } from "./repost";
import { collectNumbers } from "./stats";
import { siteSettings } from "./site";
import { parse } from "./util";
import type { Env } from "./types";

const LATE = 3 * 3600_000;
const RETRIES = 3;
const LINK_LIFE = 24 * 3600_000;   // signed file links given to networks
const STUCK = 15 * 60_000;         // a post left "sending" this long after its lock ran out: the run that sent it died

/** Thumbnails held back because the network was still processing the video. Given up after a day. */
export async function sendWaitingCovers(env: Env, origin: string, now = Date.now()) {
  const db = env.DB;
  const waiting = (await db.prepare(`SELECT id, workspace_id, channel_id, external_id, options FROM posts WHERE status='published' AND options LIKE '%"coverWait"%' LIMIT 10`).all<any>()).results;
  for (const p of waiting) {
    const options = parse<Record<string, any>>(p.options, {});
    const ch = await db.prepare(`SELECT * FROM channels WHERE id=?`).bind(p.channel_id).first<any>();
    const setCover = ch ? PROVIDERS[ch.provider].setCover : undefined;
    const pic = setCover ? await coverFile(env, p.workspace_id, options.cover) : null;
    let later = false, reason: string | null = null;
    if (pic) {
      const error = await onNetwork(env, ch, async (access) => { later = await setCover!(env, { tokens: { access }, externalId: p.external_id, ...pic }) === "later"; });
      if (error) {
        const body = await error.json<any>();
        if (body.error === "network_down") later = true;
        else reason = String(body.reason ?? "The channel needs to be connected again.");
      }
    }
    if (later && now - Number(options.coverWait) < 24 * 3600_000) continue;
    if (later) reason = "The network was still processing the video after a day.";
    await db.prepare(`UPDATE posts SET options=json_remove(options, '$.coverWait') WHERE id=?`).bind(p.id).run();
    if (reason) await notify(env, { workspaceId: p.workspace_id, users: await managers(env, p.workspace_id), kind: "cover_failed", data: { channel: ch.name, reason }, link: `/calendar/list?tab=published&post=${p.id}`, origin });
  }
}

export async function tick(env: Env, origin = env.APP_URL || "http://localhost:8787", now = Date.now()): Promise<number> {
  // A run that died mid-way (time limit, update) leaves its post "sending". It may or may not be on the network,
  // so it is never sent again by itself: it is marked failed with a note to check the network first.
  await env.DB.prepare(`UPDATE posts SET status='failed', locked_until=NULL, pending=NULL, queued=0, error=? WHERE status='sending' AND locked_until<?`)
    .bind("SudoHook stopped while sending this post. Check the network before trying again: it may already be there.", now - STUCK).run();
  await applyDuePlans(env, now).catch((e) => console.error("plans", e));
  // For the control room's health page: when the clock last ran.
  await env.DB.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES ('clock', '1', ?1) ON CONFLICT(key) DO UPDATE SET updated_at=?1`).bind(now).run().catch(() => {});
  // A network the owner switched off waits: its posts stay scheduled until it is back on.
  const off = JSON.stringify((await siteSettings(env)).networksOff);
  const due = (await env.DB.prepare(
    `SELECT p.id FROM posts p JOIN channels ch ON ch.id=p.channel_id JOIN workspaces w ON w.id=p.workspace_id
     WHERE p.status='scheduled' AND p.publish_at<=?1 AND ch.paused=0 AND ch.locked=0 AND w.paused=0 AND (p.locked_until IS NULL OR p.locked_until<?1)
       AND ch.provider NOT IN (SELECT value FROM json_each(?2))
     ORDER BY p.publish_at LIMIT 20`,
  ).bind(now, off).all<{ id: string }>()).results;
  let done = 0;
  // Once an hour: automatic reposting of winners (for workspaces that turned it on).
  if (new Date(now).getUTCMinutes() === 7) await autoRepost(env, origin, now).catch((e) => console.error("repost", e));
  for (const { id } of due) {
    // Claim it first, so two runs never publish the same post twice.
    const claim = await env.DB.prepare(`UPDATE posts SET status='sending', locked_until=?, attempts=attempts+1 WHERE id=? AND status='scheduled'`).bind(now + 300_000, id).run();
    if (claim.meta.changes !== 1) continue;
    await publishOne(env, id, origin, now);
    done++;
  }
  await collectNumbers(env, now).catch((e) => console.error("numbers", e));
  await syncComments(env, { now }).catch((e) => console.error("comments", e));
  await sendWaitingCovers(env, origin, now).catch((e) => console.error("covers", e));
  return done;
}

// These let the author pin a comment in their own app; no network lets SudoHook do it for them.
const PIN_BY_HAND = ["youtube", "instagram", "facebook", "linkedin"];

async function publishOne(env: Env, id: string, origin: string, now: number) {
  const db = env.DB;
  const p = await db.prepare(`SELECT * FROM posts WHERE id=?`).bind(id).first<any>();
  const ch = await db.prepare(`SELECT * FROM channels WHERE id=?`).bind(p.channel_id).first<any>();
  const event = (e: string, detail: string | null) => db.prepare(`INSERT INTO publish_events (post_id, at, event, detail) VALUES (?,?,?,?)`).bind(id, Date.now(), e, detail);

  const failed = async (reason: string, channelBroken = false) => {
    await db.batch([
      db.prepare(`UPDATE posts SET status='failed', error=?, locked_until=NULL, queued=0, pending=NULL WHERE id=?`).bind(reason, id),
      event("failed", reason),
      ...(channelBroken ? [db.prepare(`UPDATE channels SET status='needs_refresh', error=? WHERE id=?`).bind(reason, ch.id)] : []),
    ]);
    const when = new Date(p.publish_at).toLocaleString("en-GB", { timeZone: ch.timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const people = [...new Set([p.author_id, ...(await managers(env, p.workspace_id))].filter(Boolean))];
    await notify(env, { workspaceId: p.workspace_id, users: people, kind: "failed", data: { channel: ch.name, when, reason, post: id }, link: `/calendar/list?tab=failed&post=${id}`, origin });
    if (channelBroken && ch.status !== "needs_refresh")
      await notify(env, { workspaceId: p.workspace_id, users: await managers(env, p.workspace_id), kind: "needs_refresh", data: { channel: ch.name, id: ch.id }, link: `/settings/channels`, origin });
  };

  const pending = parse<{ since: number; data: any } | null>(p.pending, null);
  if (!pending && now - p.publish_at > LATE) return failed("More than 3 hours late (SudoHook was offline or the channel was paused), so it was not sent.");
  if (ch.status === "needs_refresh") return failed(`${ch.name} needs refreshing: its login expired.`);

  const media = (await db.prepare(`SELECT id, r2_key, mime, size, width, height, duration, alt FROM media WHERE post_id=? ORDER BY position`).bind(id).all<any>()).results;
  let result: PublishResult;
  let commentFailed: string | null = null;
  let pinAt: string | null = null; // where to pin the comment by hand
  if (ch.demo) {
    result = { id: `demo-${id.slice(0, 8)}` }; // demo channels only pretend
  } else {
    const provider = PROVIDERS[ch.provider];
    let access = await unseal(env, ch.token);
    try {
      // The network's login runs out: get a new one with the refresh token first.
      if (!access || (ch.token_expires_at && ch.token_expires_at < now + 60_000)) {
        const r = await unseal(env, ch.refresh);
        if (!r) throw new ProviderError("auth", "The login expired.");
        const t = await provider.refresh(env, r);
        access = t.access;
        await db.prepare(`UPDATE channels SET token=?, refresh=?, token_expires_at=? WHERE id=?`)
          .bind(await seal(env, t.access), await seal(env, t.refresh ?? r), t.expiresAt ?? null, ch.id).run();
      }
      result = await provider.publish(env, {
        tokens: { access: access! }, accountId: ch.account_id, text: p.text, options: parse(p.options, {}),
        pending: pending?.data,
        media: await Promise.all(media.map(async ({ r2_key, ...m }) => {
          const expires = now + LINK_LIFE;
          return {
            ...m, url: `${origin}/api/media/${m.id}`,
            publicUrl: `${origin}/m/${m.id}?e=${expires}&s=${await signMedia(env, m.id, expires)}`,
            open: async () => {
              const file = await env.MEDIA.get(r2_key);
              if (!file) throw new ProviderError("rejected", "The file of this post is missing from SudoHook's storage.");
              return { body: file.body, size: file.size };
            },
          };
        })),
      });
    } catch (e) {
      if (!(e instanceof ProviderError)) return failed("Something went wrong on SudoHook's side. Try again.");
      if (e.kind === "auth") return failed(`${ch.name} needs refreshing: ${e.message}`, true);
      if (e.kind === "temporary" && p.attempts < RETRIES) {
        await db.batch([db.prepare(`UPDATE posts SET status='scheduled', locked_until=? WHERE id=?`).bind(now + 5 * 60_000, id), event("retry", e.message)]);
        return;
      }
      return failed(e.message);
    }
  }
  if ("pending" in result) {
    // The network is still processing the file: keep what it is working on, look again in about a minute.
    await db.batch([
      db.prepare(`UPDATE posts SET status='scheduled', locked_until=?, attempts=MAX(attempts-1,0), pending=? WHERE id=?`)
        .bind(Date.now() + 45_000, JSON.stringify({ since: pending?.since ?? now, data: result.pending }), id),
      event("processing", result.note ?? null),
    ]);
    return;
  }
  // The first comment goes up right after the post. The post is already out, so a refused comment never fails it.
  const options = parse<Record<string, any>>(p.options, {});
  // Nothing chosen on the post itself: a comment card takes its turn.
  let card: any = null;
  if (options.firstComment === undefined && !ch.demo && PROVIDERS[ch.provider].comment) {
    const cards = (await db.prepare(`SELECT id, text, channels, pins, tag_id, paused, used_at, created_at FROM comment_cards WHERE workspace_id=?`).bind(p.workspace_id).all<any>()).results;
    const tags = (await db.prepare(`SELECT tag_id FROM post_tags WHERE post_id=?`).bind(id).all<{ tag_id: string }>()).results.map((t) => t.tag_id);
    card = RULES.pickCard(cards.map((c) => ({ ...c, paused: !!c.paused, channels: parse<string[]>(c.channels, []), pins: parse<string[]>(c.pins, []) })), ch.id, tags, RULES.COMMENT_MAX[ch.provider] ?? 0);
    if (card) await db.prepare(`UPDATE comment_cards SET used_at=? WHERE id=?`).bind(Date.now(), card.id).run();
  }
  // The chosen cover becomes the video's thumbnail. Like the comment, a refusal never fails the post.
  let coverFailed: string | null = null;
  delete options.coverWait;
  if (options.cover && !ch.demo && PROVIDERS[ch.provider].setCover) {
    try {
      const pic = await coverFile(env, p.workspace_id, options.cover);
      const fresh = await db.prepare(`SELECT token FROM channels WHERE id=?`).bind(ch.id).first<{ token: string }>();
      if (pic && await PROVIDERS[ch.provider].setCover!(env, { tokens: { access: (await unseal(env, fresh!.token))! }, externalId: result.id, ...pic }) === "later") options.coverWait = Date.now();
    } catch (e) {
      coverFailed = e instanceof ProviderError ? e.message : "Something went wrong on SudoHook's side.";
    }
  }
  const first = String(options.firstComment ?? card?.text ?? "").trim();
  const provider = ch.demo ? null : PROVIDERS[ch.provider];
  delete options.posted; // the comment that really went out, kept so it can be changed later
  if (first && provider?.comment) {
    try {
      const fresh = await db.prepare(`SELECT token FROM channels WHERE id=?`).bind(ch.id).first<{ token: string }>();
      const commentId = await provider.comment(env, { tokens: { access: (await unseal(env, fresh!.token))! }, accountId: ch.account_id, postId: result.id, text: first, options });
      options.posted = { id: commentId || undefined, text: first };
      if (ch.pin_remind && PIN_BY_HAND.includes(ch.provider)) pinAt = ch.provider === "youtube" && commentId ? `https://www.youtube.com/watch?v=${result.id}&lc=${commentId}` : result.url ?? null;
    } catch (e) {
      commentFailed = e instanceof ProviderError ? e.message : "Something went wrong on SudoHook's side.";
    }
  }
  await db.batch([
    db.prepare(`UPDATE posts SET status='published', published_at=?, external_id=?, external_url=?, options=?, locked_until=NULL, error=NULL, pending=NULL WHERE id=?`).bind(Date.now(), result.id, result.url ?? null, JSON.stringify(options), id),
    db.prepare(`INSERT INTO metrics (post_id, updated_at) VALUES (?,?) ON CONFLICT DO NOTHING`).bind(id, Date.now()),
    event("published", result.id),
    ...(commentFailed ? [event("comment_failed", commentFailed)] : []),
    ...(coverFailed ? [event("cover_failed", coverFailed)] : []),
  ]);
  if (pinAt) await notify(env, { workspaceId: p.workspace_id, users: [...new Set([p.author_id, ...(await managers(env, p.workspace_id))].filter(Boolean))] as string[], kind: "pin_comment", data: { channel: ch.name, url: pinAt }, link: `/calendar/list?tab=published&post=${id}`, origin });
  if (coverFailed) await notify(env, { workspaceId: p.workspace_id, users: await managers(env, p.workspace_id), kind: "cover_failed", data: { channel: ch.name, reason: coverFailed }, link: `/calendar/list?tab=published&post=${id}`, origin });
  if (commentFailed) await notify(env, { workspaceId: p.workspace_id, users: await managers(env, p.workspace_id), kind: "comment_failed", data: { channel: ch.name, reason: commentFailed }, link: `/calendar/list?tab=published&post=${id}`, origin });
}
