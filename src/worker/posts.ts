/** Posts, Buffer style: one post per channel. Add to queue, share next, schedule, share now, draft, idea, approval. */
import { Hono } from "hono";
import { tick } from "./clock";
import { seal, unseal } from "./crypto";
import { ProviderError } from "./errors";
import { managers, notify } from "./notify";
import { PROVIDERS, RULES } from "./providers";
import { reflow } from "./queue";
import { studioPost, unapprovedDraft } from "./studio";
import { atLeast, fail, mayUse, parse, read, str, uid } from "./util";
import { PLANS, type Ctx, type Env } from "./types";

export const posts = new Hono<Ctx>();
const ACTIONS = ["queue", "next", "schedule", "now", "draft", "idea"];

/* ---------- reading ---------- */
posts.get("/posts", async (c) => {
  const ws = c.get("ws");
  if (c.env.LOCAL === "1") await tick(c.env, new URL(c.req.url).origin); // the laptop has no cron: publish what is due on each visit
  const db = c.env.DB;
  const [rows, media, tags, metrics] = await db.batch<any>([
    db.prepare(`SELECT p.*, u.name AS author_name FROM posts p LEFT JOIN users u ON u.id=p.author_id WHERE p.workspace_id=? ORDER BY COALESCE(p.publish_at, p.created_at) DESC LIMIT 3000`).bind(ws.id),
    db.prepare(`SELECT id, post_id, mime, size, name, width, height, duration, alt, role FROM media WHERE workspace_id=? AND post_id IS NOT NULL ORDER BY position`).bind(ws.id),
    db.prepare(`SELECT pt.post_id, pt.tag_id FROM post_tags pt JOIN posts p ON p.id=pt.post_id WHERE p.workspace_id=?`).bind(ws.id),
    db.prepare(`SELECT m.* FROM metrics m JOIN posts p ON p.id=m.post_id WHERE p.workspace_id=?`).bind(ws.id),
  ]);
  const by = <T extends { post_id: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) (m.get(x.post_id) ?? m.set(x.post_id, []).get(x.post_id)!).push(x);
    return m;
  };
  const M = by(media.results), T = by(tags.results);
  const N = new Map(metrics.results.map((m: any) => [m.post_id, m]));
  return c.json({
    posts: rows.results
      .filter((p: any) => !p.channel_id || mayUse(c, p.channel_id))
      .map(({ locked_until, attempts, ...p }: any) => ({
        ...p, options: parse(p.options, {}), queued: !!p.queued,
        media: (M.get(p.id) ?? []).map(({ post_id, ...m }: any) => m),
        tags: (T.get(p.id) ?? []).map((t: any) => t.tag_id),
        metrics: N.get(p.id) ?? null,
      })),
  });
});

/* ---------- writing ---------- */
const cleanOptions = (o: any, provider: string | null) => {
  const out: Record<string, string> = {};
  if (!o || typeof o !== "object") return out;
  const formats = provider ? RULES.formatsOf(provider) : [];
  if (provider) out.format = formats.includes(o.format) ? o.format : formats[0];
  for (const [k, n] of [["title", 100], ["firstComment", 2000], ["link", 500]] as const) if (o[k]) out[k] = str(o[k], n);
  if (o.firstComment === "") out.firstComment = ""; // cleared on purpose: no automatic comment on this post
  if (["public", "unlisted", "private"].includes(o.privacy)) out.privacy = o.privacy; // YouTube
  // A video's cover: a picture of the media library (a chosen frame or an uploaded image), and where the frame was taken.
  if (typeof o.cover === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.cover)) {
    out.cover = o.cover;
    const at = Number(o.coverAt);
    if (Number.isFinite(at) && at >= 0 && at < 86400) out.coverAt = String(Math.round(at * 10) / 10);
  }
  return out;
};

interface Media { id: string; r2_key: string; mime: string; size: number; name: string; width: number | null; height: number | null; duration: number | null; alt: string }

/** The files picked in the composer: rows of the media library or of other posts in this workspace. */
async function pickMedia(env: Env, ws: string, items: any[]): Promise<Media[] | string> {
  const list = (Array.isArray(items) ? items : []).slice(0, 35);
  const out: Media[] = [];
  for (const it of list) {
    const m = await env.DB.prepare(`SELECT * FROM media WHERE id=? AND workspace_id=?`).bind(String(it?.id ?? it), ws).first<Media>();
    if (!m) return "file_missing";
    out.push({ ...m, alt: str(it?.alt ?? m.alt ?? "", 1000) });
  }
  return out;
}
const mediaRows = (env: Env, ws: string, postId: string, files: Media[]) =>
  files.map((m, i) => env.DB.prepare(`INSERT INTO media (id, workspace_id, post_id, position, r2_key, mime, size, name, width, height, duration, alt, role, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'main',?)`)
    .bind(uid(), ws, postId, i, m.r2_key, m.mime, m.size, m.name, m.width, m.height, m.duration, m.alt, Date.now()));

async function cleanTags(env: Env, ws: string, ids: unknown) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const rows = (await env.DB.prepare(`SELECT id FROM tags WHERE workspace_id=? AND id IN (${ids.slice(0, 20).map(() => "?").join(",")})`).bind(ws, ...ids.slice(0, 20).map(String)).all<{ id: string }>()).results;
  return rows.map((r) => r.id);
}

function checkTime(v: unknown) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "time_needed";
  if (v < Date.now() - 60_000) return "time_past";
  if (v > Date.now() + 366 * 86400_000) return "time_far";
  return null;
}

/** Checks one channel's version against the network's rules. */
function ruleProblems(ch: any, text: string, options: any, files: Media[]) {
  const checks = RULES.check(ch.provider, options.format, { text, title: options.title ?? "", media: files });
  return RULES.blocking(checks).map((p) => ({ channel: ch.id, ...p }));
}

async function deleteMediaRows(env: Env, postId: string) {
  const keys = (await env.DB.prepare(`SELECT r2_key FROM media WHERE post_id=?`).bind(postId).all<{ r2_key: string }>()).results;
  await env.DB.prepare(`DELETE FROM media WHERE post_id=?`).bind(postId).run();
  return keys.map((k) => k.r2_key);
}
async function dropUnused(env: Env, keys: string[]) {
  for (const k of new Set(keys)) if (!(await env.DB.prepare(`SELECT 1 FROM media WHERE r2_key=? LIMIT 1`).bind(k).first())) { await env.MEDIA.delete(k); await env.MEDIA.delete(`${k}.thumb`); }
}

const origin = (c: any) => new URL(c.req.url).origin;

/** New posts from the composer: one per chosen channel, each with its own text and options if customised. */
posts.post("/posts", async (c) => {
  const ws = c.get("ws"), me = c.get("user"), role = c.get("role");
  const b = await read(c);
  const action = ACTIONS.includes(b.action) ? b.action : "draft";
  const files = await pickMedia(c.env, ws.id, b.media);
  if (typeof files === "string") return fail(files);
  const tags = await cleanTags(c.env, ws.id, b.tags);
  const text = str(b.text, 63206);
  const db = c.env.DB;
  const now = Date.now();

  if (action === "idea") {
    if (!text && !files.length) return fail("empty");
    const id = uid();
    await db.batch([
      db.prepare(`INSERT INTO posts (id, workspace_id, channel_id, author_id, status, text, options, created_at, updated_at) VALUES (?,?,NULL,?,'idea',?,?,?,?)`).bind(id, ws.id, me.id, text, JSON.stringify(cleanOptions(b.options, null)), now, now),
      ...mediaRows(c.env, ws.id, id, files),
      ...tags.map((t) => db.prepare(`INSERT INTO post_tags (post_id, tag_id) VALUES (?,?)`).bind(id, t)),
    ]);
    return c.json({ ids: [id] }, 201);
  }

  const chosen: string[] = [...new Set<string>((Array.isArray(b.channels) ? b.channels : []).map(String))];
  if (!chosen.length) return fail("channel_needed");
  const chans: any[] = [];
  for (const id of chosen) {
    const ch = await db.prepare(`SELECT * FROM channels WHERE id=? AND workspace_id=?`).bind(id, ws.id).first<any>();
    if (!ch || !mayUse(c, id)) return fail("not_found", 404);
    chans.push(ch);
  }

  let at: number | null = null;
  if (action === "schedule") { const e = checkTime(b.publishAt); if (e) return fail(e); at = b.publishAt; }
  if (action === "draft" && typeof b.publishAt === "number") at = b.publishAt;
  if (action === "now") at = now;

  const versions = chans.map((ch) => {
    const own = b.custom?.[ch.id] ?? {};
    const options = cleanOptions({ ...(b.options ?? {}), ...(own.options ?? {}) }, ch.provider);
    return { ch, text: own.text !== undefined ? str(own.text, 63206) : text, options };
  });

  const over = action !== "draft" && chans.find((ch) => ch.locked);
  if (over) return fail("channel_locked", 402, { channel: over.name });

  if (action !== "draft" && c.get("ai") && (await unapprovedDraft(c.env, ws.id, files.map((f) => f.r2_key)))) return fail("studio_unapproved", 403);

  if (action !== "draft") {
    const problems = versions.flatMap((v) => ruleProblems(v.ch, v.text, v.options, files));
    if (problems.length) return fail("rules", 400, { problems });
    const limit = (PLANS[ws.plan] ?? PLANS.free).scheduled;
    for (const v of versions) {
      if (action === "now" && v.ch.status === "needs_refresh") return fail("channel_needs_refresh", 400, { channel: v.ch.name });
      if (action === "queue" || action === "next") {
        const t = await db.prepare(`SELECT COUNT(*) AS n FROM posting_times WHERE channel_id=?`).bind(v.ch.id).first<{ n: number }>();
        if (!t?.n) return fail("no_times", 400, { channel: v.ch.name });
      }
      const n = await db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE channel_id=? AND status IN ('scheduled','pending')`).bind(v.ch.id).first<{ n: number }>();
      if ((n?.n ?? 0) >= limit) return fail("plan_scheduled", 402, { max: limit, channel: v.ch.name });
    }
  }

  const needsApproval = role === "contributor" && action !== "draft";
  const status = action === "draft" ? "draft" : needsApproval ? "pending" : "scheduled";
  const queued = action === "queue" || action === "next" ? 1 : 0;
  const batch = uid();
  const ids: string[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const v of versions) {
    const id = uid();
    ids.push(id);
    statements.push(
      db.prepare(`INSERT INTO posts (id, workspace_id, channel_id, author_id, status, text, options, publish_at, queued, batch_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, ws.id, v.ch.id, me.id, status, v.text, JSON.stringify(v.options), action === "next" ? 1 : at, queued, batch, now, now),
      ...mediaRows(c.env, ws.id, id, files),
      ...tags.map((t) => db.prepare(`INSERT INTO post_tags (post_id, tag_id) VALUES (?,?)`).bind(id, t)),
    );
  }
  await db.batch(statements);
  // "Repost": the new posts remember which published post they copy (for the Winners page and its rules).
  if (b.repostOf) {
    const src = await db.prepare(`SELECT id, repost_of FROM posts WHERE id=? AND workspace_id=?`).bind(String(b.repostOf), ws.id).first<{ id: string; repost_of: string | null }>();
    if (src) await db.batch(ids.map((id) => db.prepare(`UPDATE posts SET repost_of=? WHERE id=?`).bind(src.repost_of || src.id, id)));
  }
  if (b.ideaId && (await db.prepare(`SELECT 1 FROM posts WHERE id=? AND status='idea'`).bind(String(b.ideaId)).first())) await deletePost(c.env, String(b.ideaId), ws.id);
  if (queued) for (const v of versions) await reflow(c.env, v.ch.id);
  if (needsApproval) await notify(c.env, { workspaceId: ws.id, users: await managers(c.env, ws.id), kind: "approval", data: { who: me.name, channel: versions.map((v) => v.ch.name).join(", ") }, link: "/calendar/list?tab=approval", origin: origin(c) });
  if (action === "now" && !needsApproval) c.executionCtx.waitUntil(tick(c.env, origin(c)));
  return c.json({ ids, status }, 201);
});

async function ownPost(c: any) {
  const p = await c.env.DB.prepare(`SELECT p.*, ch.provider, ch.name AS channel_name, ch.status AS channel_status FROM posts p LEFT JOIN channels ch ON ch.id=p.channel_id WHERE p.id=? AND p.workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).first();
  if (!p || (p.channel_id && !mayUse(c, p.channel_id))) return null;
  return p;
}
/** Contributors only change their own posts that are not approved yet. */
const mayEdit = (c: any, p: any) => atLeast(c.get("role"), "editor") || (p.author_id === c.get("user").id && ["draft", "pending", "idea", "failed"].includes(p.status));

/** Edit one post (or idea). */
posts.put("/posts/:id", async (c) => {
  const p = await ownPost(c);
  if (!p) return fail("not_found", 404);
  if (!mayEdit(c, p)) return fail("forbidden", 403);
  if (["published", "sending"].includes(p.status)) return fail("already_published");
  const ws = c.get("ws"), role = c.get("role"), me = c.get("user");
  const b = await read(c);
  const files = await pickMedia(c.env, ws.id, b.media);
  if (typeof files === "string") return fail(files);
  const tags = await cleanTags(c.env, ws.id, b.tags);
  const text = str(b.text, 63206);
  const options = cleanOptions(b.options, p.provider ?? null);
  const action = p.status === "idea" ? "idea" : ACTIONS.includes(b.action) ? b.action : "draft";
  const now = Date.now();
  let at: number | null = p.publish_at, queued = p.queued;
  if (action === "schedule") { const e = checkTime(b.publishAt); if (e) return fail(e); at = b.publishAt; queued = 0; }
  else if (action === "now") { at = now; queued = 0; }
  else if (action === "queue") { if (!p.queued) at = null; queued = 1; }
  else if (action === "next") { at = 1; queued = 1; }
  else if (action === "draft") { queued = 0; if (typeof b.publishAt === "number") at = b.publishAt; }
  if (c.get("ai") && action !== "draft" && action !== "idea") {
    if (await unapprovedDraft(c.env, ws.id, files.map((f) => f.r2_key))) return fail("studio_unapproved", 403);
    // An approved video keeps its file: an AI may move it or fix a typo, not swap what was approved.
    if (await studioPost(c.env, ws.id, p.id)) {
      const before = (await c.env.DB.prepare(`SELECT r2_key FROM media WHERE post_id=? ORDER BY position`).bind(p.id).all<{ r2_key: string }>()).results.map((r) => r.r2_key);
      if (before.join() !== files.map((f) => f.r2_key).join()) return fail("studio_unapproved", 403);
    }
  }
  if (p.channel_id && action !== "draft" && action !== "idea") {
    if (await c.env.DB.prepare(`SELECT 1 FROM channels WHERE id=? AND locked=1`).bind(p.channel_id).first()) return fail("channel_locked", 402, { channel: p.channel_name });
    const problems = ruleProblems({ id: p.channel_id, provider: p.provider }, text, options, files);
    if (problems.length) return fail("rules", 400, { problems });
    if (action === "now" && p.channel_status === "needs_refresh") return fail("channel_needs_refresh", 400, { channel: p.channel_name });
    if (queued && !(await c.env.DB.prepare(`SELECT 1 FROM posting_times WHERE channel_id=?`).bind(p.channel_id).first())) return fail("no_times", 400, { channel: p.channel_name });
  }
  const status = action === "idea" ? "idea" : action === "draft" ? "draft" : role === "contributor" ? "pending" : "scheduled";
  const db = c.env.DB;
  const oldKeys = (await db.prepare(`SELECT r2_key FROM media WHERE post_id=?`).bind(p.id).all<{ r2_key: string }>()).results.map((r) => r.r2_key);
  await db.batch([
    db.prepare(`DELETE FROM media WHERE post_id=?`).bind(p.id),
    ...mediaRows(c.env, ws.id, p.id, files),
    db.prepare(`DELETE FROM post_tags WHERE post_id=?`).bind(p.id),
    ...tags.map((t) => db.prepare(`INSERT INTO post_tags (post_id, tag_id) VALUES (?,?)`).bind(p.id, t)),
    db.prepare(`UPDATE posts SET text=?, options=?, status=?, publish_at=?, queued=?, error=NULL, pending=NULL, updated_at=? WHERE id=?`).bind(text, JSON.stringify(options), status, at, queued, now, p.id),
  ]);
  await dropUnused(c.env, oldKeys);
  if (p.channel_id) await reflow(c.env, p.channel_id);
  if (status === "pending" && p.status !== "pending") await notify(c.env, { workspaceId: ws.id, users: await managers(c.env, ws.id), kind: "approval", data: { who: me.name, channel: p.channel_name }, link: "/calendar/list?tab=approval", origin: origin(c) });
  if (action === "now" && status === "scheduled") c.executionCtx.waitUntil(tick(c.env, origin(c)));
  return c.json({ ok: true, status });
});

/** Calls a channel's network with a login that works (renewing it first if needed). Returns the error to send, if any. */
export async function onNetwork(env: Env, ch: any, call: (access: string) => Promise<void>) {
  if (ch.status === "needs_refresh") return fail("channel_needs_refresh", 400, { channel: ch.name });
  try {
    let access = await unseal(env, ch.token);
    if (!access || (ch.token_expires_at && ch.token_expires_at < Date.now() + 60_000)) {
      const r = await unseal(env, ch.refresh);
      if (!r) throw new ProviderError("auth", "The login expired.");
      const t = await PROVIDERS[ch.provider].refresh(env, r);
      access = t.access;
      await env.DB.prepare(`UPDATE channels SET token=?, refresh=?, token_expires_at=? WHERE id=?`).bind(await seal(env, t.access), await seal(env, t.refresh ?? r), t.expiresAt ?? null, ch.id).run();
    }
    await call(access!);
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    return e.kind === "temporary" ? fail("network_down", 502) : fail("network_refused", 400, { reason: e.message });
  }
}

export async function coverFile(env: Env, ws: string, id: string) {
  const row = await env.DB.prepare(`SELECT r2_key, mime FROM media WHERE id=? AND workspace_id=? AND mime LIKE 'image/%'`).bind(id, ws).first<{ r2_key: string; mime: string }>();
  const file = row ? await env.MEDIA.get(row.r2_key) : null;
  return file ? { image: await file.arrayBuffer(), mime: row!.mime } : null;
}

/** Delete a published post on the network itself. It stays here as a draft, ready to be planned again. */
posts.post("/posts/:id/delete-published", async (c) => {
  const p = await ownPost(c);
  if (!p || !p.channel_id) return fail("not_found", 404);
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  if (p.status !== "published" || !RULES.CAN_DELETE.includes(p.provider)) return fail("bad_value");
  const ch = await c.env.DB.prepare(`SELECT * FROM channels WHERE id=?`).bind(p.channel_id).first<any>();
  const provider = PROVIDERS[p.provider];
  if (!ch.demo && provider.remove && p.external_id) {
    const error = await onNetwork(c.env, ch, (access) => provider.remove!(c.env, { tokens: { access }, accountId: ch.account_id, externalId: p.external_id }));
    if (error) return error;
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM metrics WHERE post_id=?`).bind(p.id),
    c.env.DB.prepare(`DELETE FROM comments WHERE post_id=?`).bind(p.id),
    c.env.DB.prepare(`UPDATE posts SET status='draft', published_at=NULL, publish_at=NULL, queued=0, external_id=NULL, external_url=NULL, error=NULL, pending=NULL, updated_at=? WHERE id=?`).bind(Date.now(), p.id),
  ]);
  return c.json({ ok: true });
});

/** Change a published post, on the network itself. Its files stay as they are. */
posts.post("/posts/:id/edit-published", async (c) => {
  const p = await ownPost(c);
  if (!p || !p.channel_id) return fail("not_found", 404);
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  if (p.status !== "published") return fail("bad_value");
  if (!RULES.CAN_EDIT.includes(p.provider)) return fail("bad_value");
  const b = await read(c);
  const text = str(b.text, 63206);
  const options = parse<Record<string, any>>(p.options, {});
  if (typeof b.title === "string") options.title = str(b.title, 100);
  const privacy = p.provider === "youtube" && ["public", "unlisted", "private"].includes(b.privacy) ? (b.privacy as string) : undefined;
  if (privacy) options.privacy = privacy;
  const files = (await c.env.DB.prepare(`SELECT * FROM media WHERE post_id=?`).bind(p.id).all<any>()).results;
  const problems = ruleProblems({ id: p.channel_id, provider: p.provider }, text, options, files);
  if (problems.length) return fail("rules", 400, { problems });
  const ch = await c.env.DB.prepare(`SELECT * FROM channels WHERE id=?`).bind(p.channel_id).first<any>();
  const provider = PROVIDERS[p.provider];
  if (!ch.demo && provider.edit && p.external_id) {
    const error = await onNetwork(c.env, ch, (access) => provider.edit!(c.env, { tokens: { access }, accountId: ch.account_id, externalId: p.external_id, text, title: options.title ?? "", privacy, video: files.some((m: any) => String(m.mime).startsWith("video")) }));
    if (error) return error;
  }
  await c.env.DB.prepare(`UPDATE posts SET text=?, options=?, updated_at=? WHERE id=?`).bind(text, JSON.stringify(options), Date.now(), p.id).run();
  // A new thumbnail, on networks that can change it after publishing.
  let coverLater = false;
  if (typeof b.cover === "string" && b.cover && provider.setCover) {
    const pic = await coverFile(c.env, c.get("ws").id, b.cover);
    if (!pic) return fail("bad_value");
    if (!ch.demo && p.external_id) {
      const error = await onNetwork(c.env, ch, async (access) => { coverLater = await provider.setCover!(c.env, { tokens: { access }, externalId: p.external_id, ...pic }) === "later"; });
      if (error) return error;
    }
    options.cover = b.cover;
    delete options.coverAt;
    if (coverLater) options.coverWait = Date.now(); // the clock sends it when the network is ready
    else delete options.coverWait;
    await c.env.DB.prepare(`UPDATE posts SET options=? WHERE id=?`).bind(JSON.stringify(options), p.id).run();
  }
  // The first comment, if it was changed (the post itself is already saved at this point).
  if (typeof b.comment === "string" && RULES.CAN_EDIT_COMMENT.includes(p.provider)) {
    const oldText = String(options.posted?.text ?? options.firstComment ?? "").trim();
    const next = str(b.comment, RULES.COMMENT_MAX[p.provider] ?? 2000).trim();
    if (next !== oldText) {
      let commentId = options.posted?.id as string | undefined;
      if (!ch.demo && provider.editComment && p.external_id) {
        const error = await onNetwork(c.env, ch, async (access) => { commentId = await provider.editComment!(c.env, { tokens: { access }, accountId: ch.account_id, postId: p.external_id, commentId, oldText, text: next, options }); });
        if (error) return error;
      }
      options.firstComment = next;
      options.posted = next ? { id: commentId || undefined, text: next } : undefined;
      await c.env.DB.prepare(`UPDATE posts SET options=? WHERE id=?`).bind(JSON.stringify(options), p.id).run();
    }
  }
  return c.json({ ok: true, coverLater });
});

/** Drag and drop in the calendar: a fixed time, out of the queue. */
posts.patch("/posts/:id/time", async (c) => {
  const p = await ownPost(c);
  if (!p) return fail("not_found", 404);
  if (!mayEdit(c, p)) return fail("forbidden", 403);
  if (!["scheduled", "pending", "draft"].includes(p.status)) return fail("already_published");
  const b = await read(c);
  const e = checkTime(b.publishAt);
  if (e) return fail(e);
  await c.env.DB.prepare(`UPDATE posts SET publish_at=?, queued=0, updated_at=? WHERE id=?`).bind(b.publishAt, Date.now(), p.id).run();
  await reflow(c.env, p.channel_id);
  return c.json({ ok: true });
});

/** Back into the queue (for a draft, a failed post, or a post with a fixed time). */
posts.post("/posts/:id/requeue", async (c) => {
  const p = await ownPost(c);
  if (!p || !p.channel_id) return fail("not_found", 404);
  if (!mayEdit(c, p)) return fail("forbidden", 403);
  if (["published", "sending", "idea"].includes(p.status)) return fail("already_published");
  if (!(await c.env.DB.prepare(`SELECT 1 FROM posting_times WHERE channel_id=?`).bind(p.channel_id).first())) return fail("no_times", 400, { channel: p.channel_name });
  const files = (await c.env.DB.prepare(`SELECT * FROM media WHERE post_id=?`).bind(p.id).all<any>()).results;
  const problems = ruleProblems({ id: p.channel_id, provider: p.provider }, p.text, parse(p.options, {}), files);
  if (problems.length) return fail("rules", 400, { problems });
  const status = c.get("role") === "contributor" ? "pending" : "scheduled";
  await c.env.DB.prepare(`UPDATE posts SET status=?, queued=1, publish_at=NULL, error=NULL, updated_at=? WHERE id=?`).bind(status, Date.now(), p.id).run();
  await reflow(c.env, p.channel_id);
  return c.json({ ok: true });
});

/** Try a failed post again: now, or at a chosen time. */
posts.post("/posts/:id/retry", async (c) => {
  const p = await ownPost(c);
  if (!p) return fail("not_found", 404);
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  if (p.status !== "failed") return fail("bad_value");
  const b = await read(c);
  const at = typeof b.publishAt === "number" ? b.publishAt : Date.now();
  if (typeof b.publishAt === "number") { const e = checkTime(at); if (e) return fail(e); }
  if (p.channel_status === "needs_refresh") return fail("channel_needs_refresh", 400, { channel: p.channel_name });
  await c.env.DB.prepare(`UPDATE posts SET status='scheduled', publish_at=?, queued=0, error=NULL, attempts=0, updated_at=? WHERE id=?`).bind(at, Date.now(), p.id).run();
  if (at <= Date.now()) c.executionCtx.waitUntil(tick(c.env, origin(c)));
  return c.json({ ok: true });
});

posts.post("/posts/:id/approve", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const p = await ownPost(c);
  if (!p || p.status !== "pending") return fail("not_found", 404);
  const at = !p.queued && p.publish_at && p.publish_at < Date.now() ? Date.now() : p.publish_at;
  await c.env.DB.prepare(`UPDATE posts SET status='scheduled', publish_at=?, approved_by=?, updated_at=? WHERE id=?`).bind(at, c.get("user").id, Date.now(), p.id).run();
  await reflow(c.env, p.channel_id);
  if (p.author_id) await notify(c.env, { workspaceId: p.workspace_id, users: [p.author_id], kind: "approved", data: { channel: p.channel_name }, link: `/calendar/list?post=${p.id}`, origin: origin(c) });
  return c.json({ ok: true });
});

posts.post("/posts/:id/reject", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const p = await ownPost(c);
  if (!p || p.status !== "pending") return fail("not_found", 404);
  await c.env.DB.prepare(`UPDATE posts SET status='draft', queued=0, updated_at=? WHERE id=?`).bind(Date.now(), p.id).run();
  await reflow(c.env, p.channel_id);
  if (p.author_id) await notify(c.env, { workspaceId: p.workspace_id, users: [p.author_id], kind: "rejected", data: { channel: p.channel_name }, link: `/calendar/list?tab=drafts`, origin: origin(c) });
  return c.json({ ok: true });
});

/** A copy as a draft (same channel, same files and tags). */
posts.post("/posts/:id/duplicate", async (c) => {
  const p = await ownPost(c);
  if (!p) return fail("not_found", 404);
  const db = c.env.DB;
  const id = uid(), now = Date.now();
  const files = (await db.prepare(`SELECT * FROM media WHERE post_id=? ORDER BY position`).bind(p.id).all<Media>()).results;
  const tags = (await db.prepare(`SELECT tag_id FROM post_tags WHERE post_id=?`).bind(p.id).all<{ tag_id: string }>()).results;
  await db.batch([
    db.prepare(`INSERT INTO posts (id, workspace_id, channel_id, author_id, status, text, options, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(id, p.workspace_id, p.channel_id, c.get("user").id, p.status === "idea" ? "idea" : "draft", p.text, p.options, now, now),
    ...mediaRows(c.env, p.workspace_id, id, files),
    ...tags.map((t) => db.prepare(`INSERT INTO post_tags (post_id, tag_id) VALUES (?,?)`).bind(id, t.tag_id)),
  ]);
  return c.json({ id }, 201);
});

export async function deletePost(env: Env, id: string, ws: string) {
  const p = await env.DB.prepare(`SELECT channel_id, queued FROM posts WHERE id=? AND workspace_id=?`).bind(id, ws).first<any>();
  if (!p) return false;
  const keys = await deleteMediaRows(env, id);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM post_tags WHERE post_id=?`).bind(id),
    env.DB.prepare(`DELETE FROM metrics WHERE post_id=?`).bind(id),
    env.DB.prepare(`DELETE FROM comments WHERE post_id=?`).bind(id),
    env.DB.prepare(`DELETE FROM publish_events WHERE post_id=?`).bind(id),
    env.DB.prepare(`DELETE FROM posts WHERE id=?`).bind(id),
  ]);
  await dropUnused(env, keys);
  if (p.queued && p.channel_id) await reflow(env, p.channel_id);
  return true;
}

posts.delete("/posts/:id", async (c) => {
  const p = await ownPost(c);
  if (!p) return fail("not_found", 404);
  if (!mayEdit(c, p)) return fail("forbidden", 403);
  await deletePost(c.env, p.id, c.get("ws").id);
  return c.json({ ok: true });
});
