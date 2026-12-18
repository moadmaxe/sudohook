/** Files: small ones in one go, big ones in 20 MB pieces (R2 multipart). Every file lands in the workspace's media library. */
import { Hono } from "hono";
import { atLeast, fail } from "./util";
import type { Ctx, Env } from "./types";

export const PART = 20 * 1024 * 1024;       // big files travel in pieces this size
export const MAX_BYTES = 500 * 1024 * 1024; // largest file accepted
const SINGLE = 95 * 1024 * 1024;            // largest file in one go
export const TYPES: Record<string, string> = {
  "video/mp4": "mp4", "video/quicktime": "mov",
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
};

function fileName(header: string | undefined) {
  try { return decodeURIComponent(header ?? "file").slice(0, 200); } catch { return "file"; }
}
/** Size and length measured in the browser, used for the networks' rules. */
const num = (v: unknown, max: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= max ? n : null; };

/** Checks the stored file really is what it says, then adds it to the library. */
export async function keep(env: Env, ws: string, id: string, key: string, mime: string, size: number, name: string, meta: { w?: unknown; h?: unknown; d?: unknown }) {
  const head = await env.MEDIA.get(key, { range: { offset: 0, length: 12 } });
  const b = new Uint8Array(await head!.arrayBuffer());
  const tag = new TextDecoder().decode(b.slice(4, 8));
  const real = mime.startsWith("video/") ? ["ftyp", "moov", "wide", "mdat", "free"].includes(tag)
    : mime === "image/jpeg" ? b[0] === 0xff && b[1] === 0xd8
    : mime === "image/png" ? b[0] === 0x89 && b[1] === 0x50
    : mime === "image/gif" ? b[0] === 0x47 && b[1] === 0x49
    : mime === "image/webp" ? new TextDecoder().decode(b.slice(8, 12)) === "WEBP" : false;
  if (!real) { await env.MEDIA.delete(key); return fail("file_fake"); }
  await env.DB.prepare(`INSERT INTO media (id, workspace_id, r2_key, mime, size, name, width, height, duration, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, ws, key, mime, size, name, num(meta.w, 20000), num(meta.h, 20000), num(meta.d, 86400), Date.now()).run();
  return Response.json({ id }, { status: 201 });
}

export const uploads = new Hono<Ctx>();

uploads.post("/media", async (c) => {
  const mime = c.req.header("Content-Type") ?? "";
  const size = Number(c.req.header("Content-Length") ?? 0);
  if (!TYPES[mime]) return fail("file_type");
  if (!size || size > SINGLE) return fail("file_big");
  const ws = c.get("ws").id;
  const id = crypto.randomUUID();
  const key = `${ws}/${id}.${TYPES[mime]}`;
  await c.env.MEDIA.put(key, c.req.raw.body, { httpMetadata: { contentType: mime } });
  return keep(c.env, ws, id, key, mime, size, fileName(c.req.header("X-File-Name")), { w: c.req.header("X-Width"), h: c.req.header("X-Height"), d: c.req.header("X-Duration") });
});

/* Big files: start, send the pieces one by one, finish. */
uploads.post("/uploads", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const mime = String(b?.mime ?? "");
  if (!TYPES[mime]) return fail("file_type");
  if (!(Number(b?.size) > 0) || Number(b.size) > MAX_BYTES) return fail("file_big");
  const id = crypto.randomUUID();
  const up = await c.env.MEDIA.createMultipartUpload(`${c.get("ws").id}/${id}.${TYPES[mime]}`, { httpMetadata: { contentType: mime } });
  return c.json({ id, uploadId: up.uploadId, part: PART }, 201);
});

uploads.put("/uploads/:id/:n", async (c) => {
  const { id, n } = c.req.param();
  const ext = TYPES[c.req.query("mime") ?? ""];
  const number = Number(n);
  const size = Number(c.req.header("Content-Length") ?? 0);
  if (!ext || !/^[0-9a-f-]{36}$/.test(id) || !(number >= 1 && number <= Math.ceil(MAX_BYTES / PART)) || !size || size > PART) return fail("upload_failed");
  const up = c.env.MEDIA.resumeMultipartUpload(`${c.get("ws").id}/${id}.${ext}`, c.req.query("uploadId") ?? "");
  const part = await up.uploadPart(number, c.req.raw.body!);
  return c.json({ partNumber: part.partNumber, etag: part.etag });
});

uploads.post("/uploads/:id/done", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<any>().catch(() => null);
  const ext = TYPES[b?.mime ?? ""];
  if (!ext || !/^[0-9a-f-]{36}$/.test(id) || !Array.isArray(b.parts)) return fail("upload_failed");
  const ws = c.get("ws").id;
  const key = `${ws}/${id}.${ext}`;
  const done = await c.env.MEDIA.resumeMultipartUpload(key, String(b.uploadId)).complete(b.parts);
  if (done.size > MAX_BYTES) { await c.env.MEDIA.delete(key); return fail("file_big"); }
  return keep(c.env, ws, id, key, b.mime, done.size, String(b.name ?? "file").slice(0, 200), { w: b.width, h: b.height, d: b.duration });
});

/** The media library: files uploaded in this workspace, newest first. */
uploads.get("/library", async (c) => c.json({
  media: (await c.env.DB.prepare(`SELECT id, mime, size, name, width, height, duration, created_at FROM media WHERE workspace_id=? AND post_id IS NULL ORDER BY created_at DESC LIMIT 300`).bind(c.get("ws").id).all()).results,
}));

uploads.delete("/library/:id", async (c) => {
  // The library is shared by the whole team: people whose posts need approval add files but don't delete other people's.
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const row = await c.env.DB.prepare(`SELECT r2_key FROM media WHERE id=? AND workspace_id=? AND post_id IS NULL`).bind(c.req.param("id"), c.get("ws").id).first<{ r2_key: string }>();
  if (!row) return fail("not_found", 404);
  if (await c.env.DB.prepare(`SELECT 1 FROM studio_versions WHERE media_id=?`).bind(c.req.param("id")).first()) return fail("file_in_studio");
  await c.env.DB.prepare(`DELETE FROM media WHERE id=?`).bind(c.req.param("id")).run();
  if (!(await c.env.DB.prepare(`SELECT 1 FROM media WHERE r2_key=? LIMIT 1`).bind(row.r2_key).first())) { await c.env.MEDIA.delete(row.r2_key); await c.env.MEDIA.delete(`${row.r2_key}.thumb`); }
  return c.json({ ok: true });
});

/** Sends a stored file. Supports ranges so videos can be scrubbed (and networks can download in pieces). */
export async function sendFile(env: Env, row: { r2_key: string; mime: string; size: number }, range: string | undefined, cache: string) {
  const headers: Record<string, string> = { "Content-Type": row.mime, "Accept-Ranges": "bytes", "Cache-Control": cache };
  const m = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
  if (m) {
    const start = Number(m[1]);
    const end = Math.min(m[2] ? Number(m[2]) : row.size - 1, row.size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${row.size}` } });
    const part = await env.MEDIA.get(row.r2_key, { range: { offset: start, length: end - start + 1 } });
    if (!part) return new Response("Not found", { status: 404 });
    return new Response(part.body, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${row.size}`, "Content-Length": String(end - start + 1) } });
  }
  const file = await env.MEDIA.get(row.r2_key);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.body, { headers: { ...headers, "Content-Length": String(row.size) } });
}

/* The small picture of a video, made by the browser that uploaded it. It sits next to the file, under "<key>.thumb". */
const keyOf = async (c: any) => (await c.env.DB.prepare(`SELECT m.r2_key FROM media m JOIN members mb ON mb.workspace_id=m.workspace_id WHERE m.id=? AND mb.user_id=?`)
  .bind(c.req.param("id"), c.get("user").id).first())?.r2_key as string | undefined;

uploads.put("/media/:id/thumb", async (c) => {
  const size = Number(c.req.header("Content-Length") ?? 0);
  if (c.req.header("Content-Type") !== "image/jpeg" || !size || size > 400_000) return fail("file_type");
  const key = await keyOf(c);
  if (!key) return fail("not_found", 404);
  await c.env.MEDIA.put(`${key}.thumb`, await c.req.arrayBuffer(), { httpMetadata: { contentType: "image/jpeg" } });
  return c.json({ ok: true });
});

uploads.get("/media/:id/thumb", async (c) => {
  const key = await keyOf(c);
  const file = key ? await c.env.MEDIA.get(`${key}.thumb`) : null;
  if (!file) return c.notFound();
  return new Response(file.body, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(file.size), "Cache-Control": "private, max-age=86400" } });
});

/** A file, for people of a workspace it belongs to. */
uploads.get("/media/:id", async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT m.r2_key, m.mime, m.size FROM media m JOIN members mb ON mb.workspace_id=m.workspace_id WHERE m.id=? AND mb.user_id=?`,
  ).bind(c.req.param("id"), c.get("user").id).first<{ r2_key: string; mime: string; size: number }>();
  if (!row) return c.notFound();
  return sendFile(c.env, row, c.req.header("Range"), "private, max-age=3600");
});
