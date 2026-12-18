// Backblaze storage against a stand-in that checks every signature. No network, no account.
import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";

const load = async (file) => import("data:text/javascript;base64," + Buffer.from(ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString("base64"));
const { sign, b2Store, layered } = await load("../src/worker/b2.ts");

let passed = 0, failed = 0;
const check = (name, ok) => { ok ? passed++ : (failed++, console.log("FAIL", name)); };

// Amazon's published example for this signature (GET with a range), so the signing is not only checked against itself.
const example = await sign("GET", new URL("https://examplebucket.s3.amazonaws.com/test.txt"), { range: "bytes=0-9" },
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", { keyId: "AKIAIOSFODNN7EXAMPLE", appKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" }, new Date("2013-05-24T00:00:00Z"));
check("the signature matches Amazon's own example", example.authorization.endsWith("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"));

const files = new Map(), open = new Map();
let refuse = false;
const server = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks), url = new URL(req.url, "http://x"), key = url.pathname.replace(/^\/bucket\/?/, ""), q = url.searchParams;
  const send = (status, data = "", headers = {}) => { res.writeHead(status, headers); res.end(req.method === "HEAD" ? undefined : data); };
  const auth = /Credential=([^/]+)\/(\d+)\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=(\w+)/.exec(req.headers.authorization ?? "");
  if (!auth || auth[1] !== "kid" || refuse) return send(403, "<Error><Code>AccessDenied</Code></Error>");
  const [, , day, region, names, signature] = auth;
  const query = url.search.slice(1).split("&").filter(Boolean).map((p) => (p.includes("=") ? p : p + "=")).sort().join("&");
  const canonical = [req.method, url.pathname, query, ...names.split(";").map((h) => `${h}:${String(req.headers[h]).trim()}`), "", names, req.headers["x-amz-content-sha256"]].join("\n");
  let k = "AWS4secret"; for (const p of [day, region, "s3", "aws4_request"]) k = createHmac("sha256", k).update(p).digest();
  const want = createHmac("sha256", k).update(["AWS4-HMAC-SHA256", req.headers["x-amz-date"], `${day}/${region}/s3/aws4_request`, createHash("sha256").update(canonical).digest("hex")].join("\n")).digest("hex");
  if (want !== signature) return send(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>");
  if (!key) return send(200, "<ListBucketResult/>");
  if (req.method === "POST" && q.has("uploads")) { const id = "up" + open.size; open.set(id, new Map()); return send(200, `<UploadId>${id}</UploadId>`); }
  if (q.has("partNumber")) { const etag = `"${createHash("md5").update(body).digest("hex")}"`; open.get(q.get("uploadId")).set(Number(q.get("partNumber")), { body, etag }); return send(200, "", { etag }); }
  if (req.method === "POST") {
    const parts = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)</g)].map((m) => open.get(q.get("uploadId")).get(Number(m[1])));
    if (parts.some((p, i) => !p || !body.toString().includes(p.etag) || (i < parts.length - 1 && p.body.length < 5 * 1048576))) return send(200, "<Error><Code>InvalidPart</Code></Error>");
    files.set(key, Buffer.concat(parts.map((p) => p.body))); open.delete(q.get("uploadId")); return send(200, "<CompleteMultipartUploadResult/>");
  }
  if (req.method === "PUT") { files.set(key, body); return send(200); }
  if (req.method === "DELETE") { q.has("uploadId") ? open.delete(q.get("uploadId")) : files.delete(key); return send(204); }
  const file = files.get(key);
  if (!file) return send(404, "<Error><Code>NoSuchKey</Code></Error>");
  const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? "");
  if (!range) return send(200, file, { "content-length": file.length });
  const end = Math.min(Number(range[2]), file.length - 1), part = file.subarray(Number(range[1]), end + 1);
  send(206, part, { "content-length": part.length, "content-range": `bytes ${range[1]}-${end}/${file.length}` });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const b2 = b2Store({ endpoint: `http://127.0.0.1:${server.address().port}`, bucket: "bucket", keyId: "kid", appKey: "secret" });

const old = new Map(), oldStore = {
  put: async (k, b) => { old.set(k, Buffer.from(await new Response(b).arrayBuffer())); },
  get: async (k) => (old.has(k) ? { size: old.get(k).length, arrayBuffer: async () => old.get(k) } : null),
  delete: async (k) => { old.delete(k); },
  createMultipartUpload: async (key) => ({ key, uploadId: "kv" }),
  resumeMultipartUpload: () => "old",
};
const both = layered(b2, oldStore);
const bytes = (n) => Buffer.from(Uint8Array.from({ length: n }, (_, i) => i % 251));
const stream = (b) => new Response(b).body;
const same = async (got, want) => !!got && Buffer.from(await got.arrayBuffer()).equals(want);

const small = bytes(1000), big = bytes(45 * 1048576);
await both.put("ws/a.mp4", stream(small), { httpMetadata: { contentType: "video/mp4" } });
check("a small file goes to Backblaze only", files.get("ws/a.mp4")?.equals(small) && !old.size);
let got = await both.get("ws/a.mp4", { range: { offset: 10, length: 5 } });
check("a slice of it is read, with the whole size", got.size === 1000 && (await same(got, small.subarray(10, 15))));
await both.put("ws/big.mp4", stream(big));
check("a file over one piece is cut and put back together", files.get("ws/big.mp4")?.equals(big) && !old.size && !open.size);
const up = await both.createMultipartUpload("ws/m.mp4");
const part = await both.resumeMultipartUpload("ws/m.mp4", up.uploadId).uploadPart(1, stream(small));
const done = await both.resumeMultipartUpload("ws/m.mp4", up.uploadId).complete([part]);
check("an upload sent in pieces ends with its size", up.uploadId.startsWith("b2.") && done.size === 1000);
check("an upload started before the switch stays where it started", both.resumeMultipartUpload("ws/x.mp4", "kv") === "old");
old.set("ws/before.mp4", small);
check("a file stored before is still found", await same(await both.get("ws/before.mp4"), small));
await both.delete("ws/before.mp4"); await both.delete("ws/a.mp4");
check("deleting removes it wherever it is", !old.has("ws/before.mp4") && !files.has("ws/a.mp4") && (await both.get("ws/a.mp4")) === null);
check("the key is accepted", (await b2.check()) === "");

refuse = true;
const quiet = console.error; console.error = () => {};
await both.put("ws/r.mp4", stream(small));
await both.put("ws/rbig.mp4", stream(big));
const fallback = await both.createMultipartUpload("ws/rm.mp4");
console.error = quiet;
check("if Backblaze refuses, a small file still uploads", old.get("ws/r.mp4")?.equals(small));
check("and a large one, whole", old.get("ws/rbig.mp4")?.equals(big));
check("and an upload in pieces", fallback.uploadId === "kv");
check("and the refusal is seen, with its reason", (await b2.check()) === "AccessDenied");

server.close();
console.log(`storage: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
