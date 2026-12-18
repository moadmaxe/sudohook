/** Tags, channel groups, snippets, saved replies, notifications, comments, and the test-mode email outbox. */
import { Hono } from "hono";
import { atLeast, fail, mayUse, parse, read, str, uid } from "./util";
import type { Ctx } from "./types";
import { syncComments } from "./inbox";
import { onNetwork } from "./posts";
import { PROVIDERS } from "./providers";

export const features = new Hono<Ctx>();
const COLOR = /^#[0-9a-f]{6}$/i;
const editor = (c: any) => atLeast(c.get("role"), "editor");

/* ---------- tags ---------- */
features.get("/tags", async (c) => c.json({ tags: (await c.env.DB.prepare(`SELECT id, name, color FROM tags WHERE workspace_id=? ORDER BY name`).bind(c.get("ws").id).all()).results }));
features.post("/tags", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const b = await read(c);
  const name = str(b.name, 40);
  if (!name) return fail("name_needed");
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM tags WHERE workspace_id=?`).bind(c.get("ws").id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 100) return fail("too_many");
  if (await c.env.DB.prepare(`SELECT 1 FROM tags WHERE workspace_id=? AND lower(name)=lower(?)`).bind(c.get("ws").id, name).first()) return fail("name_taken", 409);
  const id = uid();
  await c.env.DB.prepare(`INSERT INTO tags (id, workspace_id, name, color) VALUES (?,?,?,?)`).bind(id, c.get("ws").id, name, COLOR.test(b.color) ? b.color : "#f0a574").run();
  return c.json({ id }, 201);
});
features.put("/tags/:id", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const b = await read(c);
  const name = str(b.name, 40);
  if (!name) return fail("name_needed");
  await c.env.DB.prepare(`UPDATE tags SET name=?, color=? WHERE id=? AND workspace_id=?`).bind(name, COLOR.test(b.color) ? b.color : "#f0a574", c.req.param("id"), c.get("ws").id).run();
  return c.json({ ok: true });
});
features.delete("/tags/:id", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const r = await c.env.DB.prepare(`DELETE FROM tags WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).run();
  if (r.meta.changes) await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM post_tags WHERE tag_id=?`).bind(c.req.param("id")),
    // A card kept for that tag is paused rather than suddenly posted everywhere.
    c.env.DB.prepare(`UPDATE comment_cards SET paused=1, tag_id=NULL WHERE tag_id=?`).bind(c.req.param("id")),
  ]);
  return c.json({ ok: true });
});

/* ---------- comment cards: automatic first comments ---------- */
features.get("/comment-cards", async (c) => {
  const rows = (await c.env.DB.prepare(`SELECT k.id, k.text, k.channels, k.pins, k.tag_id, k.paused, k.used_at, k.created_at, k.author_id, u.name AS author_name, u.avatar AS author_avatar FROM comment_cards k LEFT JOIN users u ON u.id=k.author_id WHERE k.workspace_id=? ORDER BY k.created_at`).bind(c.get("ws").id).all<any>()).results;
  const cards = rows.map((k) => ({ ...k, paused: !!k.paused, channels: parse<string[]>(k.channels, []), pins: parse<string[]>(k.pins, []) })).filter((k) => atLeast(c.get("role"), "admin") || k.channels.some((id: string) => mayUse(c, id)));
  return c.json({ cards });
});
/** A card as sent by the page, limited to the channels this person may use. */
async function cardFrom(c: any) {
  const b = await read(c);
  const text = str(b.text, 2000);
  const channels = (await cleanChannels(c, b.channels)).filter((id: any) => mayUse(c, id));
  const tag = b.tagId ? await c.env.DB.prepare(`SELECT id FROM tags WHERE id=? AND workspace_id=?`).bind(String(b.tagId), c.get("ws").id).first() : null;
  return { text, channels: JSON.stringify(channels), tag: (tag?.id as string) ?? null, paused: b.paused ? 1 : 0, ok: !!text && channels.length > 0 };
}
/** Your own cards are yours to change; owners and admins can change anyone's. */
async function ownCard(c: any) {
  const k = await c.env.DB.prepare(`SELECT id, author_id FROM comment_cards WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).first();
  return k && editor(c) && (atLeast(c.get("role"), "admin") || k.author_id === c.get("user").id) ? k : null;
}
features.post("/comment-cards", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const k = await cardFrom(c);
  if (!k.ok) return fail("card_empty");
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM comment_cards WHERE workspace_id=?`).bind(c.get("ws").id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 100) return fail("too_many");
  const id = uid();
  await c.env.DB.prepare(`INSERT INTO comment_cards (id, workspace_id, author_id, text, channels, tag_id, paused, created_at) VALUES (?,?,?,?,?,?,?,?)`).bind(id, c.get("ws").id, c.get("user").id, k.text, k.channels, k.tag, k.paused, Date.now()).run();
  return c.json({ id }, 201);
});
features.put("/comment-cards/:id", async (c) => {
  if (!(await ownCard(c))) return fail("forbidden", 403);
  const k = await cardFrom(c);
  if (!k.ok) return fail("card_empty");
  await c.env.DB.prepare(`UPDATE comment_cards SET text=?, channels=?, tag_id=?, paused=? WHERE id=?`).bind(k.text, k.channels, k.tag, k.paused, c.req.param("id")).run();
  return c.json({ ok: true });
});
/** One channel's list: put a card in or take it out, pin it or unpin it. Anyone who writes on that channel may. */
features.post("/comment-cards/:id/channel", async (c) => {
  const ws = c.get("ws").id, b = await read(c), channel = String(b.channelId ?? "");
  if (!editor(c) || !mayUse(c, channel) || !(await cleanChannels(c, [channel])).length) return fail("forbidden", 403);
  const k = await c.env.DB.prepare(`SELECT id, author_id, channels, pins, tag_id FROM comment_cards WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), ws).first<any>();
  if (!k) return fail("not_found", 404);
  let channels = parse<string[]>(k.channels, []), pins = parse<string[]>(k.pins, []);
  const writes: D1PreparedStatement[] = [];
  if (typeof b.listed === "boolean") {
    // Taking someone else's comment off a list is for its author, owners and admins.
    if (!b.listed && !atLeast(c.get("role"), "admin") && k.author_id !== c.get("user").id) return fail("forbidden", 403);
    channels = channels.filter((id) => id !== channel);
    if (b.listed) channels.push(channel); else pins = pins.filter((id) => id !== channel);
  }
  if (typeof b.pinned === "boolean") {
    pins = pins.filter((id) => id !== channel);
    if (b.pinned && channels.includes(channel) && !k.tag_id) {
      pins.push(channel);
      // One pinned comment per channel: the others lose their pin there.
      const others = (await c.env.DB.prepare(`SELECT id, pins FROM comment_cards WHERE workspace_id=? AND id<>?`).bind(ws, k.id).all<any>()).results;
      for (const o of others) { const p = parse<string[]>(o.pins, []); if (p.includes(channel)) writes.push(c.env.DB.prepare(`UPDATE comment_cards SET pins=? WHERE id=?`).bind(JSON.stringify(p.filter((id) => id !== channel)), o.id)); }
    }
  }
  writes.push(channels.length ? c.env.DB.prepare(`UPDATE comment_cards SET channels=?, pins=? WHERE id=?`).bind(JSON.stringify(channels), JSON.stringify(pins), k.id) : c.env.DB.prepare(`DELETE FROM comment_cards WHERE id=?`).bind(k.id));
  await c.env.DB.batch(writes);
  return c.json({ ok: true });
});
features.delete("/comment-cards/:id", async (c) => {
  if (!(await ownCard(c))) return fail("forbidden", 403);
  await c.env.DB.prepare(`DELETE FROM comment_cards WHERE id=?`).bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

/* ---------- channel groups ---------- */
async function cleanChannels(c: any, list: unknown) {
  if (!Array.isArray(list)) return [];
  const ids = list.slice(0, 100).map(String);
  if (!ids.length) return [];
  const rows = (await c.env.DB.prepare(`SELECT id FROM channels WHERE workspace_id=? AND id IN (${ids.map(() => "?").join(",")})`).bind(c.get("ws").id, ...ids).all()).results;
  return rows.map((r: any) => r.id);
}
features.get("/groups", async (c) => c.json({ groups: (await c.env.DB.prepare(`SELECT id, name, channels FROM channel_groups WHERE workspace_id=? ORDER BY name`).bind(c.get("ws").id).all<any>()).results.map((g) => ({ ...g, channels: parse(g.channels, []) })) }));
features.post("/groups", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const b = await read(c);
  const name = str(b.name, 40);
  if (!name) return fail("name_needed");
  const id = uid();
  await c.env.DB.prepare(`INSERT INTO channel_groups (id, workspace_id, name, channels) VALUES (?,?,?,?)`).bind(id, c.get("ws").id, name, JSON.stringify(await cleanChannels(c, b.channels))).run();
  return c.json({ id }, 201);
});
features.put("/groups/:id", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const b = await read(c);
  const name = str(b.name, 40);
  if (!name) return fail("name_needed");
  await c.env.DB.prepare(`UPDATE channel_groups SET name=?, channels=? WHERE id=? AND workspace_id=?`).bind(name, JSON.stringify(await cleanChannels(c, b.channels)), c.req.param("id"), c.get("ws").id).run();
  return c.json({ ok: true });
});
features.delete("/groups/:id", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  await c.env.DB.prepare(`DELETE FROM channel_groups WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).run();
  return c.json({ ok: true });
});

/* ---------- snippets and saved replies (same table, kind = snippet | reply) ---------- */
const KINDS = ["snippet", "reply"];
features.get("/snippets", async (c) => c.json({ snippets: (await c.env.DB.prepare(`SELECT id, kind, name, text FROM snippets WHERE workspace_id=? ORDER BY created_at`).bind(c.get("ws").id).all()).results }));
features.post("/snippets", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const b = await read(c);
  const text = str(b.text, 5000);
  if (!KINDS.includes(b.kind)) return fail("bad_value");
  if (!text) return fail("text_needed");
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM snippets WHERE workspace_id=?`).bind(c.get("ws").id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 200) return fail("too_many");
  const id = uid();
  await c.env.DB.prepare(`INSERT INTO snippets (id, workspace_id, kind, name, text, created_at) VALUES (?,?,?,?,?,?)`).bind(id, c.get("ws").id, b.kind, str(b.name, 60), text, Date.now()).run();
  return c.json({ id }, 201);
});
features.put("/snippets/:id", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  const b = await read(c);
  const text = str(b.text, 5000);
  if (!text) return fail("text_needed");
  await c.env.DB.prepare(`UPDATE snippets SET name=?, text=? WHERE id=? AND workspace_id=?`).bind(str(b.name, 60), text, c.req.param("id"), c.get("ws").id).run();
  return c.json({ ok: true });
});
features.delete("/snippets/:id", async (c) => {
  if (!editor(c)) return fail("forbidden", 403);
  await c.env.DB.prepare(`DELETE FROM snippets WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).run();
  return c.json({ ok: true });
});

/* ---------- notifications ---------- */
features.get("/notifications", async (c) => {
  const rows = (await c.env.DB.prepare(`SELECT id, workspace_id, kind, data, link, created_at, read_at FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50`).bind(c.get("user").id).all<any>()).results;
  return c.json({ notifications: rows.map((n) => ({ ...n, data: parse(n.data, {}) })) });
});
features.post("/notifications/read", async (c) => {
  const b = await read(c);
  const now = Date.now();
  if (Array.isArray(b.ids)) await c.env.DB.batch(b.ids.slice(0, 50).map((id: unknown) => c.env.DB.prepare(`UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL`).bind(now, String(id), c.get("user").id)));
  else await c.env.DB.prepare(`UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL`).bind(now, c.get("user").id).run();
  return c.json({ ok: true });
});

/* ---------- comments (read from the networks by inbox.ts; the demo has examples) ---------- */
// Only the comments of channels this person may use (a member limited to some channels sees nothing of the others).
features.get("/comments", async (c) => c.json({ comments: (await c.env.DB.prepare(`SELECT * FROM comments WHERE workspace_id=? ORDER BY at DESC LIMIT 500`).bind(c.get("ws").id).all<any>()).results.filter((k) => mayUse(c, k.channel_id)) }));
features.post("/comments/sync", async (c) => c.json(await syncComments(c.env, { ws: c.get("ws").id, soon: true })));
features.post("/comments/:id/reply", async (c) => {
  const text = str((await read(c)).text, 2000);
  if (!text) return fail("text_needed");
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const row = await c.env.DB.prepare(`SELECT cm.external_id AS cid, p.external_id AS post_ext, ch.* FROM comments cm JOIN posts p ON p.id=cm.post_id JOIN channels ch ON ch.id=cm.channel_id WHERE cm.id=? AND cm.workspace_id=?`)
    .bind(c.req.param("id"), c.get("ws").id).first<any>();
  if (!row) return fail("not_found", 404);
  if (!mayUse(c, row.id)) return fail("forbidden", 403);
  const provider = PROVIDERS[row.provider];
  if (!row.demo && row.cid && provider.replyComment) {
    const error = await onNetwork(c.env, row, (access) => provider.replyComment!(c.env, { tokens: { access }, accountId: row.account_id, postId: row.post_ext, commentId: row.cid, text }));
    if (error) return error;
  }
  await c.env.DB.prepare(`UPDATE comments SET reply=? WHERE id=?`).bind(text, c.req.param("id")).run();
  return c.json({ ok: true });
});
features.patch("/comments/:id", async (c) => {
  const b = await read(c);
  const row = await c.env.DB.prepare(`SELECT channel_id FROM comments WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).first<{ channel_id: string }>();
  if (!row || !mayUse(c, row.channel_id)) return fail("not_found", 404);
  await c.env.DB.prepare(`UPDATE comments SET done=? WHERE id=?`).bind(b.done ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true });
});

/* ---------- test mode: the emails SudoHook would have sent ---------- */
features.get("/outbox", async (c) => {
  if (c.env.LOCAL !== "1") return fail("test_only", 403);
  return c.json({ emails: (await c.env.DB.prepare(`SELECT * FROM outbox WHERE to_email=? OR ?=1 ORDER BY created_at DESC LIMIT 50`).bind(c.get("user").email, 1).all()).results });
});
