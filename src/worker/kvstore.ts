/**
 * File storage on Workers KV, used only while R2 is not switched on (R2 needs a payment card, KV does not).
 * It offers the few R2 calls SudoHook uses. A file is kept in pieces of at most 20 MB (KV's limit is 25 MB per value):
 * "f:<key>" lists the sizes of the pieces, "p:<key>:<n>" holds piece n. KV's free tier: 1 GB, 1,000 writes a day.
 */
const PIECE = 20 * 1024 * 1024;
type Parts = [number, number][]; // [piece number, bytes]

const name = (key: string) => `f:${key}`;
const piece = (key: string, n: number | string) => `p:${key}:${n}`;

/** The stream of a file, or of `length` bytes of it from `offset`. */
function read(kv: KVNamespace, key: string, parts: Parts, offset: number, length: number) {
  let i = 0, skip = offset, left = length;
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      while (i < parts.length && skip >= parts[i][1]) skip -= parts[i++][1];
      if (i >= parts.length || left <= 0) return ctl.close();
      const data = await kv.get(piece(key, parts[i][0]), "arrayBuffer");
      if (!data) return ctl.error(new Error("A piece of the file is missing."));
      const out = new Uint8Array(data, skip, Math.min(left, data.byteLength - skip));
      left -= out.byteLength; skip = 0; i++;
      ctl.enqueue(out);
    },
  });
}

/** Cuts a stream into pieces and stores them; returns what was stored. */
async function store(kv: KVNamespace, key: string, body: ReadableStream | Uint8Array | ArrayBuffer) {
  const parts: Parts = [];
  const source = body instanceof ReadableStream ? body : new Response(body as BodyInit).body!;
  let buf = new Uint8Array(PIECE), used = 0;
  const flush = async () => {
    const n = parts.length + 1;
    await kv.put(piece(key, n), buf.subarray(0, used));
    parts.push([n, used]);
    buf = new Uint8Array(PIECE); used = 0;
  };
  const reader = source.getReader();
  for (;;) {
    const { value: chunk, done } = await reader.read();
    if (done) break;
    let at = 0;
    while (at < chunk.byteLength) {
      const take = Math.min(PIECE - used, chunk.byteLength - at);
      buf.set(chunk.subarray(at, at + take), used);
      used += take; at += take;
      if (used === PIECE) await flush();
    }
  }
  if (used) await flush();
  return parts;
}

export function kvStore(kv: KVNamespace) {
  const manifest = (key: string) => kv.get<Parts>(name(key), "json");
  const sizeOf = (parts: Parts) => parts.reduce((n, p) => n + p[1], 0);
  return {
    async put(key: string, body: ReadableStream | Uint8Array | ArrayBuffer, _opts?: unknown) {
      await kv.put(name(key), JSON.stringify(await store(kv, key, body)));
    },
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      const parts = await manifest(key);
      if (!parts) return null;
      const size = sizeOf(parts);
      const offset = opts?.range?.offset ?? 0, length = opts?.range?.length ?? size - offset;
      const body = read(kv, key, parts, offset, length);
      return { size, body, arrayBuffer: () => new Response(body).arrayBuffer() };
    },
    async delete(key: string) {
      for (const [n] of (await manifest(key)) ?? []) await kv.delete(piece(key, n));
      await kv.delete(name(key));
    },
    async createMultipartUpload(key: string, _opts?: unknown) {
      return { uploadId: "kv", key };
    },
    resumeMultipartUpload(key: string, _uploadId: string) {
      return {
        /** The piece's size travels back in the etag, so `complete` needs no extra reads. */
        async uploadPart(n: number, body: ReadableStream) {
          const data = await new Response(body).arrayBuffer();
          await kv.put(piece(key, n), data);
          return { partNumber: n, etag: String(data.byteLength) };
        },
        /** Throws away the pieces of a file that will never be finished. */
        async abort() {
          for (let n = 1; n <= 25; n++) await kv.delete(piece(key, n));
        },
        async complete(done: { partNumber: number; etag: string }[]) {
          const parts: Parts = done.map((p) => [Number(p.partNumber), Number(p.etag)] as [number, number]).sort((a, b) => a[0] - b[0]);
          await kv.put(name(key), JSON.stringify(parts));
          return { size: sizeOf(parts) };
        },
      };
    },
  };
}
