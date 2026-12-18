/**
 * File storage on Backblaze B2 (10 GB free, no payment card), through its S3 interface. It offers the same few R2 calls
 * as kvstore.ts. It is switched on only when the four B2_* secrets are set (npm run storage:setup). New files go to
 * Backblaze; files stored before stay where they are and are still read and deleted there.
 * The bucket must be private and set to "Keep only the last version", otherwise deleted files keep taking room.
 */
const PIECE = 20 * 1024 * 1024;

export interface B2Config { endpoint: string; bucket: string; keyId: string; appKey: string }

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const hash = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function mac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
const escape = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** AWS Signature version 4: the headers that prove a request comes from the holder of the key. */
export async function sign(
  method: string, url: URL, extra: Record<string, string>, payload: string,
  who: { keyId: string; appKey: string; region: string }, now = new Date(),
) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = stamp.slice(0, 8);
  const headers: Record<string, string> = { ...extra, host: url.host, "x-amz-content-sha256": payload, "x-amz-date": stamp };
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const value = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim()]));
  const query = [...url.searchParams].map(([k, v]) => [escape(k), escape(v)]).sort(([a], [b]) => (a < b ? -1 : 1)).map((p) => p.join("=")).join("&");
  const canonical = [method, url.pathname, query, ...names.map((h) => `${h}:${value[h]}`), "", names.join(";"), payload].join("\n");
  const scope = `${day}/${who.region}/s3/aws4_request`;
  let key: ArrayBuffer | Uint8Array = enc.encode(`AWS4${who.appKey}`);
  for (const part of [day, who.region, "s3", "aws4_request"]) key = await mac(key, part);
  const signature = hex(await mac(key, ["AWS4-HMAC-SHA256", stamp, scope, await hash(canonical)].join("\n")));
  const { host: _host, ...send } = headers;
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${who.keyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

/** Reads a stream in buffers of one piece each, so a large file never sits whole in memory. */
async function* pieces(body: ReadableStream | Uint8Array | ArrayBuffer) {
  const source = body instanceof ReadableStream ? body : new Response(body as BodyInit).body!;
  const reader = source.getReader();
  let buf = new Uint8Array(PIECE), used = 0;
  for (;;) {
    const { value: chunk, done } = await reader.read();
    if (done) break;
    let at = 0;
    while (at < chunk.byteLength) {
      if (used === PIECE) { yield buf; buf = new Uint8Array(PIECE); used = 0; }
      const take = Math.min(PIECE - used, chunk.byteLength - at);
      buf.set(chunk.subarray(at, at + take), used);
      used += take; at += take;
    }
  }
  yield buf.subarray(0, used);
}

export function b2Store(cfg: B2Config) {
  const base = `${/^https?:\/\//.test(cfg.endpoint) ? "" : "https://"}${cfg.endpoint}`.replace(/\/+$/, "");
  const who = { keyId: cfg.keyId, appKey: cfg.appKey, region: /s3\.([a-z0-9-]+)\./.exec(base)?.[1] ?? "us-east-005" };

  async function call(method: string, key: string, query: Record<string, string> = {}, headers: Record<string, string> = {}, body?: Uint8Array | ArrayBuffer | string) {
    const url = new URL(`${base}/${escape(cfg.bucket)}${key ? `/${key.split("/").map(escape).join("/")}` : ""}`);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const signed = await sign(method, url, headers, "UNSIGNED-PAYLOAD", who);
    return fetch(url.toString(), { method, headers: signed, body: body as BodyInit | undefined });
  }
  const must = async (r: Response, what: string) => {
    if (!r.ok) throw new Error(`Backblaze refused to ${what} (${r.status} ${/<Code>([^<]*)/.exec(await r.text())?.[1] ?? ""})`);
    return r;
  };

  async function start(key: string, mime?: string) {
    const r = await must(await call("POST", key, { uploads: "" }, mime ? { "content-type": mime } : {}), "start an upload");
    const id = /<UploadId>([^<]+)/.exec(await r.text())?.[1];
    if (!id) throw new Error("Backblaze gave no upload number.");
    return id;
  }
  const multipart = (key: string, uploadId: string) => ({
    async uploadPart(n: number, body: ReadableStream | Uint8Array) {
      const data = body instanceof Uint8Array ? body : await new Response(body).arrayBuffer();
      const r = await must(await call("PUT", key, { partNumber: String(n), uploadId }, {}, data), "take a piece");
      return { partNumber: n, etag: r.headers.get("etag") ?? "" };
    },
    async abort() {
      await call("DELETE", key, { uploadId });
    },
    async complete(done: { partNumber: number; etag: string }[]) {
      const list = [...done].sort((a, b) => a.partNumber - b.partNumber)
        .map((p) => `<Part><PartNumber>${Number(p.partNumber)}</PartNumber><ETag>${String(p.etag).replace(/[<>&]/g, "")}</ETag></Part>`).join("");
      const r = await must(await call("POST", key, { uploadId }, {}, `<CompleteMultipartUpload>${list}</CompleteMultipartUpload>`), "finish the upload");
      const text = await r.text(); // this call can answer 200 and still carry an error
      if (/<Error>/.test(text)) throw new Error(`Backblaze couldn't finish the upload (${/<Code>([^<]*)/.exec(text)?.[1] ?? ""})`);
      const head = await must(await call("HEAD", key), "measure the file");
      return { size: Number(head.headers.get("content-length")) };
    },
  });

  return {
    /** `instead` takes the whole file if Backblaze refuses it before any of it is gone. */
    async put(key: string, body: ReadableStream | Uint8Array | ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } },
      instead?: (whole: ReadableStream | Uint8Array, why: unknown) => Promise<unknown>) {
      const mime = opts?.httpMetadata?.contentType;
      const source = pieces(body);
      const first = (await source.next()).value!;
      let next = await source.next();
      if (next.done) {
        try { await must(await call("PUT", key, {}, mime ? { "content-type": mime } : {}, first), "store a file"); }
        catch (e) { if (!instead) throw e; await instead(first, e); }
        return;
      }
      let uploadId: string;
      try { uploadId = await start(key, mime); } catch (e) {
        if (!instead) throw e;
        const held = [first, next.value];
        await instead(new ReadableStream<Uint8Array>({
          async pull(ctl) {
            const piece = held.shift() ?? (await source.next()).value;
            if (piece) ctl.enqueue(piece); else ctl.close();
          },
        }), e);
        return;
      }
      const up = multipart(key, uploadId);
      try {
        const done = [await up.uploadPart(1, first)];
        for (; !next.done; next = await source.next()) done.push(await up.uploadPart(done.length + 1, next.value));
        await up.complete(done);
      } catch (e) {
        await up.abort();
        throw e;
      }
    },
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      const range = opts?.range;
      const r = await call("GET", key, {}, range ? { range: `bytes=${range.offset}-${range.offset + range.length - 1}` } : {});
      if (r.status === 404) return null;
      await must(r, "read a file");
      const size = Number(r.headers.get("content-range")?.split("/")[1] ?? r.headers.get("content-length"));
      return { size, body: r.body!, arrayBuffer: () => r.arrayBuffer() };
    },
    async delete(key: string) {
      const r = await call("DELETE", key);
      if (r.status !== 404) await must(r, "delete a file");
    },
    async createMultipartUpload(key: string, opts?: { httpMetadata?: { contentType?: string } }) {
      return { uploadId: await start(key, opts?.httpMetadata?.contentType), key };
    },
    resumeMultipartUpload: multipart,
    /** Does Backblaze accept the key and the bucket? "" if so, else Backblaze's short error name (it holds no secret). */
    async check() {
      const r = await call("GET", "", { "list-type": "2", "max-keys": "1" }).catch(() => null);
      if (!r) return "Unreachable";
      return r.ok ? "" : /<Code>([A-Za-z0-9]{1,60})</.exec(await r.text())?.[1] ?? `Http${r.status}`;
    },
  };
}

/**
 * Backblaze first, the earlier storage behind it: files already there are still found. If Backblaze refuses a new file
 * (wrong key, free room used up) the file goes to the earlier storage, so uploading never stops working.
 */
export function layered(b2: ReturnType<typeof b2Store>, old: any) {
  const refused = (e: unknown) => console.error("storage:", e instanceof Error ? e.message : e);
  return {
    async put(key: string, body: ReadableStream | Uint8Array | ArrayBuffer, opts?: any) {
      await b2.put(key, body, opts, (whole, why) => (refused(why), old.put(key, whole, opts)));
    },
    async get(key: string, opts?: any) {
      return (await b2.get(key, opts).catch((e) => (refused(e), null))) ?? old.get(key, opts);
    },
    async delete(key: string) {
      await b2.delete(key).catch(refused);
      await old.delete(key);
    },
    async createMultipartUpload(key: string, opts?: any) {
      try {
        const up = await b2.createMultipartUpload(key, opts);
        return { key, uploadId: `b2.${up.uploadId}` };
      } catch (e) {
        refused(e);
        return old.createMultipartUpload(key, opts);
      }
    },
    resumeMultipartUpload(key: string, uploadId: string) {
      return uploadId.startsWith("b2.") ? b2.resumeMultipartUpload(key, uploadId.slice(3)) : old.resumeMultipartUpload(key, uploadId);
    },
  };
}
