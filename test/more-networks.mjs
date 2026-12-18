// Facebook, LinkedIn, Threads, Pinterest, TikTok, X and the KV file storage, checked offline: every call to a network
// is answered by a pretend server here. These checks prove SudoHook's side against the documented answers; only a real
// account can prove the network's side.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "sh-more-"));
const out = join(dir, "more.mjs");
const names = ["facebook", "linkedin", "threads", "pinterest", "tiktok", "x"];
await build({
  stdin: { contents: names.map((n) => `export { ${n} } from "./src/worker/networks/${n}.ts";`).join("") + `export { littleText } from "./src/worker/networks/linkedin.ts"; export { chunks } from "./src/worker/networks/tiktok.ts"; export { kvStore } from "./src/worker/kvstore.ts"; export { ProviderError } from "./src/worker/errors.ts";`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "neutral", outfile: out, logLevel: "error",
});
const M = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realTimeout(fn, 0);

let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { if (!ok) console.log("FAIL", name, extra); ok ? passed++ : failed++; };

let routes = [], calls = [];
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  let body = init.body;
  if (body instanceof URLSearchParams) body = Object.fromEntries(body);
  else if (body instanceof ReadableStream) body = new Uint8Array(await new Response(body).arrayBuffer());
  else if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* text */ } }
  const call = { method: init.method ?? "GET", url: u, host: u.host, path: u.pathname, q: Object.fromEntries(u.searchParams), headers: new Headers(init.headers), body };
  calls.push(call);
  for (const [m, re, answer] of routes) if (m === call.method && re.test(call.host + call.path)) return answer(call);
  throw new TypeError("fetch failed: " + call.method + " " + u);
};
const on = (method, re, answer) => routes.push([method, re, answer]);
const reset = () => { routes = []; calls = []; };
const kindOf = async (p) => { try { await p; return "ok"; } catch (e) { return e instanceof M.ProviderError ? e.kind : `crash:${e.message}`; } };
const file = (mime, bytes) => ({ id: "f" + bytes, mime, publicUrl: "https://sudohook.com/m/x?e=1&s=s", url: "", alt: "a cat", open: async () => ({ body: new Response(new Uint8Array(bytes)).body, size: bytes }) });
const post = (over = {}) => ({ tokens: { access: "tok" }, accountId: "acc1", text: "Hello (world) #sudohook", options: {}, media: [], ...over });
const env = { FACEBOOK_APP_ID: "a", FACEBOOK_APP_SECRET: "b", LINKEDIN_CLIENT_ID: "a", LINKEDIN_CLIENT_SECRET: "b", THREADS_APP_ID: "a", THREADS_APP_SECRET: "b", PINTEREST_APP_ID: "a", PINTEREST_APP_SECRET: "b", TIKTOK_CLIENT_KEY: "a", TIKTOK_CLIENT_SECRET: "b", X_CLIENT_ID: "a", X_CLIENT_SECRET: "b" };
const login = { origin: "https://sudohook.com", state: "st", redirectUri: "https://sudohook.com/connect/callback", challenge: "ch" };

for (const n of names) {
  const p = M[n];
  check(`${n}: closed without keys, open with them`, !p.ready({}) && p.ready(env));
  const u = new URL(await p.authorizeUrl(env, login));
  check(`${n}: login page is https and carries state and the return address`, u.protocol === "https:" && u.searchParams.get("state") === "st" && u.searchParams.get("redirect_uri") === login.redirectUri);
  reset();
  check(`${n}: unreachable network = try later`, (await kindOf(p.publish(env, post({ media: n === "pinterest" ? [file("video/mp4", 10)] : n === "tiktok" ? [file("video/mp4", 10)] : [] })))) === "temporary");
}

/* ---------- Facebook ---------- */
reset();
on("GET", /oauth\/access_token/, () => json(200, { access_token: "long" }));
on("GET", /me\/accounts/, () => json(200, { data: [{ id: "p1", name: "Page One", access_token: "page-1" }, { id: "p2", name: "Page Two", access_token: "page-2" }] }));
let got = await M.facebook.exchange(env, { code: "c", redirectUri: login.redirectUri });
check("facebook: each Page is a channel with its own key", got.accounts.length === 2 && got.accounts[1].tokens.access === "page-2");
const UNI = { META_APP_ID: "999", META_APP_SECRET: "meta-secret-value", FACEBOOK_CONFIG_ID: "cfg2" };
const fbUrl = new URL(M.facebook.authorizeUrl(UNI, { redirectUri: "https://app.example/connect/callback", state: "st" }));
check("facebook: new Meta app = login configuration, no scope list, no secret", M.facebook.ready(UNI) && fbUrl.searchParams.get("config_id") === "cfg2" && fbUrl.searchParams.get("client_id") === "999" && !fbUrl.searchParams.has("scope") && !fbUrl.href.includes("meta-secret-value"));
reset();
let n = 0, last;
on("POST", /acc1\/photos/, () => json(200, { id: "ph" + ++n }));
on("POST", /acc1\/feed/, (c) => { last = c; return json(200, { id: "acc1_99" }); });
on("POST", /acc1\/videos/, (c) => { last = c; return json(200, { id: "vid9" }); });
let res = await M.facebook.publish(env, post({ media: [file("image/jpeg", 1), file("image/jpeg", 2)] }));
check("facebook: two photos become one post", res.id === "acc1_99" && n === 2 && JSON.parse(last.body["attached_media[1]"]).media_fbid === "ph2");
res = await M.facebook.publish(env, post({ media: [file("video/mp4", 5)] }));
check("facebook: video sent by link with the Page key", res.id === "vid9" && last.body.file_url.startsWith("https://") && last.body.access_token === "tok");
reset();
on("POST", /feed/, () => json(400, { error: { code: 190, message: "expired" } }));
check("facebook: expired login = reconnect", (await kindOf(M.facebook.publish(env, post()))) === "auth");

/* ---------- LinkedIn ---------- */
check("linkedin: special characters escaped", M.littleText("a (b) [c]") === "a \\(b\\) \\[c\\]");
reset();
let share, parts = [];
on("POST", /rest\/images/, () => json(200, { value: { uploadUrl: "https://up.example/img", image: "urn:li:image:1" } }));
on("PUT", /up\.example\/img/, () => new Response("", { status: 201 }));
on("POST", /rest\/posts/, (c) => { share = c; return new Response("", { status: 201, headers: { "x-restli-id": "urn:li:share:5" } }); });
res = await M.linkedin.publish(env, post({ accountId: "urn:li:person:me", media: [file("image/png", 9)] }));
check("linkedin: photo uploaded then posted, link returned", res.url.includes("urn:li:share:5") && share.body.content.media.id === "urn:li:image:1" && share.body.commentary.includes("\\(world\\)") && /^\d{6}$/.test(share.headers.get("linkedin-version")));
reset();
on("POST", /rest\/videos/, (c) => c.url.searchParams.get("action") === "initializeUpload"
  ? json(200, { value: { video: "urn:li:video:7", uploadToken: "", uploadInstructions: [{ uploadUrl: "https://up.example/a", firstByte: 0, lastByte: 5 }, { uploadUrl: "https://up.example/b", firstByte: 6, lastByte: 9 }] } })
  : new Response("", { status: 200 }));
on("PUT", /up\.example/, (c) => { parts.push(c.body.length); return new Response("", { status: 200, headers: { etag: "e" + parts.length } }); });
on("GET", /rest\/videos/, () => json(200, { status: "PROCESSING" }));
res = await M.linkedin.publish(env, post({ media: [file("video/mp4", 10)] }));
check("linkedin: video cut as LinkedIn asks, then pending while processing", parts.join() === "6,4" && res.pending?.video === "urn:li:video:7");

/* ---------- Threads ---------- */
reset();
const made = [];
on("POST", /acc1\/threads$/, (c) => { made.push(c.body); return json(200, { id: "c" + made.length }); });
on("GET", /v1\.0\/c\d/, () => json(200, { status: "FINISHED" }));
on("POST", /threads_publish/, () => json(200, { id: "t1" }));
on("GET", /v1\.0\/t1/, () => json(200, { permalink: "https://www.threads.net/@a/post/x" }));
res = await M.threads.publish(env, post());
check("threads: text post", res.id === "t1" && made[0].media_type === "TEXT" && res.url.includes("threads.net"));
made.length = 0;
await M.threads.publish(env, post({ media: [file("image/jpeg", 1), file("video/mp4", 2)] }));
check("threads: carousel of a photo and a video", made[2].media_type === "CAROUSEL" && made[2].children === "c1,c2" && made[1].media_type === "VIDEO");

/* ---------- Pinterest ---------- */
reset();
let pin;
on("POST", /v5\/pins/, (c) => { pin = c; return json(201, { id: "pin1" }); });
res = await M.pinterest.publish(env, post({ accountId: "board9", media: [file("image/jpeg", 3)], options: { title: "T" } }));
check("pinterest: photo Pin on the chosen board", res.id === "pin1" && pin.body.board_id === "board9" && pin.body.media_source.source_type === "image_url");
check("pinterest: text alone refused", (await kindOf(M.pinterest.publish(env, post()))) === "rejected");

/* ---------- TikTok ---------- */
check("tiktok: chunks cover the whole file", JSON.stringify(M.chunks(10)) === '[{"first":0,"last":9}]' && M.chunks(45 * 1048576).length === 2 && M.chunks(45 * 1048576)[1].last === 45 * 1048576 - 1);
reset();
let init, range;
on("POST", /creator_info/, () => json(200, { data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok" } }));
on("POST", /video\/init/, (c) => { init = c; return json(200, { data: { publish_id: "pub1", upload_url: "https://up.tiktok.example/u" }, error: { code: "ok" } }); });
on("PUT", /up\.tiktok\.example/, (c) => { range = c.headers.get("content-range"); return new Response("", { status: 201 }); });
on("POST", /status\/fetch/, () => json(200, { data: { status: "PUBLISH_COMPLETE" }, error: { code: "ok" } }));
res = await M.tiktok.publish(env, post({ media: [file("video/mp4", 100)] }));
check("tiktok: video uploaded; unaudited app falls back to private", res.id === "pub1" && range === "bytes 0-99/100" && init.body.post_info.privacy_level === "SELF_ONLY");

/* ---------- X ---------- */
reset();
let tweet, appends = 0;
on("POST", /upload\/initialize/, () => json(200, { data: { id: "m1" } }));
on("POST", /upload\/m1\/append/, () => { appends++; return json(200, {}); });
on("POST", /upload\/m1\/finalize/, () => json(200, { data: { id: "m1" } }));
on("POST", /2\/tweets/, (c) => { tweet = c; return json(201, { data: { id: "77" } }); });
res = await M.x.publish(env, post({ media: [file("image/jpeg", 5 * 1048576)] }));
check("x: file sent in pieces then posted", res.url === "https://x.com/i/status/77" && appends === 2 && tweet.body.media.media_ids[0] === "m1");
reset();
on("POST", /2\/tweets/, () => json(402, {}));
check("x: no API credit is said clearly", (await kindOf(M.x.publish(env, post()))) === "rejected");

/* ---------- KV file storage ---------- */
const mem = new Map();
const kv = { put: async (k, v) => void mem.set(k, typeof v === "string" ? v : new Uint8Array(v).slice()), delete: async (k) => void mem.delete(k),
  get: async (k, t) => { const v = mem.get(k); if (v === undefined) return null; return t === "json" ? JSON.parse(v) : v.slice().buffer; } };
const store = M.kvStore(kv);
const data = new Uint8Array(45 * 1048576);
for (let i = 0; i < data.length; i += 4096) data[i] = (i / 4096) % 251;
await store.put("w/a.mp4", new Response(data).body);
const bytes = async (o) => new Uint8Array(await o.arrayBuffer());
const whole = await store.get("w/a.mp4");
check("kv: a big file is kept in pieces and read back whole", whole.size === data.length && mem.size === 4 && Buffer.from(await bytes(whole)).equals(Buffer.from(data)));
const at = 20 * 1048576 - 100;
check("kv: a range across two pieces", Buffer.from(await bytes(await store.get("w/a.mp4", { range: { offset: at, length: 5000 } }))).equals(Buffer.from(data.subarray(at, at + 5000))));
const up = store.resumeMultipartUpload("w/b.mp4", "kv");
const p2 = await up.uploadPart(2, new Response(new Uint8Array([3, 4])).body), p1 = await up.uploadPart(1, new Response(new Uint8Array([1, 2])).body);
check("kv: pieces sent separately are joined in order", (await up.complete([p2, p1])).size === 4 && (await bytes(await store.get("w/b.mp4"))).join() === "1,2,3,4");
await store.delete("w/a.mp4"); await store.delete("w/b.mp4");
check("kv: delete leaves nothing behind", mem.size === 0 && (await store.get("w/a.mp4")) === null);

globalThis.setTimeout = realTimeout;
console.log(`more networks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
