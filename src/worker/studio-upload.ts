/**
 * How a connected AI sends a file it made: start_upload gives short-lived addresses that only take that one file, the AI
 * sends the bytes to them (curl), finish_upload checks them and adds the file to the media library. Big files go in parts.
 */
import { Hono } from "hono";
import { randomToken, sha256 } from "./crypto";
import { usage } from "./studio";
import { fail, read, str, uid } from "./util";
import { keep, TYPES } from "./uploads";
import type { Ctx, Env } from "./types";

export const PART = 20 * 1024 * 1024;
export const ONE_GO = 90 * 1024 * 1024;  // files up to this go in a single request
const LIFE = 2 * 3600_000;               // the addresses work for two hours
const PENDING = 5;                       // unfinished files one AI may have at once

const pieceSize = (size: number, pieces: number, n: number) => (pieces === 1 ? size : n < pieces ? PART : size - PART * (pieces - 1));

/** Throws away what an unfinished upload left behind. */
async function discard(env: Env, t: any) {
  if (t.pieces === 1) await env.MEDIA.delete(t.r2_key);
  else await env.MEDIA.resumeMultipartUpload(t.r2_key, t.upload_id).abort().catch(() => {});
  await env.DB.prepare(`DELETE FROM studio_uploads WHERE id=?`).bind(t.id).run();
}
/** Every minute: forgotten uploads and yesterday's voice files go. */
export async function studioTidy(env: Env) {
  const now = Date.now();
  for (const t of (await env.DB.prepare(`SELECT * FROM studio_uploads WHERE expires_at<? LIMIT 5`).bind(now).all<any>()).results) await discard(env, t);
  for (const a of (await env.DB.prepare(`SELECT id, r2_key FROM studio_audio WHERE expires_at<? LIMIT 10`).bind(now).all<any>()).results) {
    await env.MEDIA.delete(a.r2_key);
    await env.DB.prepare(`DELETE FROM studio_audio WHERE id=?`).bind(a.id).run();
  }
}

/* ---------- called by the AI's tools (mcp.ts) ---------- */
export const tickets = new Hono<Ctx>();

tickets.post("/studio/ai/upload", async (c) => {
  if (!c.get("ai")) return fail("forbidden", 403);
  const b = await read(c);
  const mime = String(b.type ?? "").toLowerCase(), size = Number(b.size), ws = c.get("ws"), ai = c.get("ai")!, db = c.env.DB;
  if (!TYPES[mime]) return fail("file_type");
  if (!Number.isInteger(size) || size <= 0) return fail("studio_size");
  const used = await usage(c.env, ws.id, ws.plan);
  if (size > used.file) return fail("studio_file_big", 402, { max: Math.round(used.file / 1048576) });
  const mine = (await db.prepare(`SELECT * FROM studio_uploads WHERE workspace_id=? AND grant_id=? ORDER BY expires_at`).bind(ws.id, ai.id).all<any>()).results;
  for (const old of mine.slice(0, Math.max(0, mine.length - PENDING + 1))) await discard(c.env, old); // the oldest give way
  if ((await usage(c.env, ws.id, ws.plan)).storage.used + size > used.storage.max) return fail("studio_storage", 402, { max: Math.round(used.storage.max / 1048576) });
  const id = uid(), token = randomToken(), key = `${ws.id}/${id}.${TYPES[mime]}`;
  const pieces = size <= ONE_GO ? 1 : Math.ceil(size / PART);
  const uploadId = pieces > 1 ? (await c.env.MEDIA.createMultipartUpload(key, { httpMetadata: { contentType: mime } })).uploadId : "";
  const expires = Date.now() + LIFE;
  await db.prepare(`INSERT INTO studio_uploads (id, workspace_id, grant_id, token_hash, mime, size, name, r2_key, upload_id, pieces, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, ws.id, ai.id, await sha256(token), mime, size, str(b.name, 200) || "video", key, uploadId, pieces, expires).run();
  const at = new URL(c.req.url).origin;
  const addresses = Array.from({ length: pieces }, (_, i) => ({ part: i + 1, bytes: pieceSize(size, pieces, i + 1), url: `${at}/upload/${id}/${i + 1}?t=${token}` }));
  return c.json({
    upload_id: id, expires_at: new Date(expires).toISOString(), parts: addresses,
    how: pieces === 1
      ? `Send the file as the body of one PUT: curl -sS -T "FILE" "${addresses[0].url}"`
      : `Cut the file into ${pieces} pieces of exactly ${PART} bytes (the last one is smaller), for example: split -b ${PART} -a 2 -d FILE part_ . Then PUT each piece to its url in order: curl -sS -T part_00 "URL1", and so on.`,
    then: "Call finish_upload with upload_id (and width, height, seconds if you know them).",
  }, 201);
});

tickets.post("/studio/ai/upload/:id/done", async (c) => {
  if (!c.get("ai")) return fail("forbidden", 403);
  const b = await read(c), ws = c.get("ws"), db = c.env.DB;
  const t = await db.prepare(`SELECT * FROM studio_uploads WHERE id=? AND workspace_id=? AND grant_id=?`).bind(c.req.param("id"), ws.id, c.get("ai")!.id).first<any>();
  if (!t || t.expires_at < Date.now()) return fail("studio_upload_gone");
  const got = JSON.parse(t.got) as Record<string, string>;
  const missing = Array.from({ length: t.pieces }, (_, i) => i + 1).filter((n) => !got[`p${n}`]);
  if (missing.length) return fail("studio_missing_parts", 400, { parts: missing.join(", ") });
  // Taken out first: finishing twice must not add the file twice.
  if (!(await db.prepare(`DELETE FROM studio_uploads WHERE id=?`).bind(t.id).run()).meta.changes) return fail("studio_upload_gone");
  if (t.pieces > 1) await c.env.MEDIA.resumeMultipartUpload(t.r2_key, t.upload_id).complete(Array.from({ length: t.pieces }, (_, i) => ({ partNumber: i + 1, etag: got[`p${i + 1}`] })));
  return keep(c.env, ws.id, t.id, t.r2_key, t.mime, t.size, t.name, { w: b.width, h: b.height, d: b.seconds });
});

/* ---------- the addresses themselves: no cookie, the secret in the link is the permission ---------- */
export const drops = new Hono<Ctx>();

drops.put("/upload/:id/:n", async (c) => {
  const db = c.env.DB, n = Number(c.req.param("n"));
  const t = await db.prepare(`SELECT * FROM studio_uploads WHERE id=?`).bind(c.req.param("id")).first<any>();
  if (!t || t.expires_at < Date.now() || t.token_hash !== (await sha256(c.req.query("t") ?? ""))) return Response.json({ error: "This upload address doesn't work (wrong or expired). Call start_upload again." }, { status: 403 });
  // The connection was revoked since: the address dies with it.
  if (!(await db.prepare(`SELECT 1 FROM ai_grants WHERE id=?`).bind(t.grant_id).first())) return Response.json({ error: "This AI was disconnected." }, { status: 403 });
  if (!Number.isInteger(n) || n < 1 || n > t.pieces) return Response.json({ error: "No such part." }, { status: 400 });
  const want = pieceSize(t.size, t.pieces, n), have = Number(c.req.header("Content-Length") ?? 0);
  if (have !== want) return Response.json({ error: `Wrong size: this part must be exactly ${want} bytes, you sent ${have}.` }, { status: 400 });
  let etag = "1";
  if (t.pieces === 1) await c.env.MEDIA.put(t.r2_key, c.req.raw.body!, { httpMetadata: { contentType: t.mime } });
  else etag = (await c.env.MEDIA.resumeMultipartUpload(t.r2_key, t.upload_id).uploadPart(n, c.req.raw.body!)).etag;
  await db.prepare(`UPDATE studio_uploads SET got=json_set(got, ?, ?) WHERE id=?`).bind(`$.p${n}`, etag, t.id).run();
  return c.json({ ok: true, part: n, of: t.pieces });
});

drops.get("/voice-file/:id", async (c) => {
  const a = await c.env.DB.prepare(`SELECT * FROM studio_audio WHERE id=?`).bind(c.req.param("id")).first<any>();
  if (!a || a.expires_at < Date.now() || a.token_hash !== (await sha256(c.req.query("t") ?? ""))) return c.text("This link has expired.", 403);
  const file = await c.env.MEDIA.get(a.r2_key);
  if (!file) return c.notFound();
  return new Response(file.body, { headers: { "Content-Type": a.mime, "Content-Length": String(a.size), "Cache-Control": "private, no-store" } });
});
