// The real networks' code (Bluesky, Instagram, YouTube), checked offline: every call to a network is answered by a
// pretend server here, so each answer (success, expired login, refusal, busy, unreachable) can be tried on purpose.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "sh-net-"));
const out = join(dir, "networks.mjs");
await build({
  stdin: { contents: `export { bluesky, facets } from "./src/worker/networks/bluesky.ts"; export { instagram } from "./src/worker/networks/instagram.ts"; export { mastodon, instanceOf } from "./src/worker/networks/mastodon.ts"; export { youtube } from "./src/worker/networks/youtube.ts"; export { ProviderError } from "./src/worker/errors.ts";`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "neutral", outfile: out, logLevel: "error",
});
const { bluesky, facets, instagram, youtube, mastodon, instanceOf, ProviderError } = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };

/* ---------- a pretend internet ---------- */
let routes = [], calls = [];
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  let body = init.body;
  if (body instanceof ReadableStream) body = new Uint8Array(await new Response(body).arrayBuffer());
  else if (body instanceof URLSearchParams) body = Object.fromEntries(body);
  else if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* text */ } }
  const call = { method: init.method ?? "GET", url: u, path: u.pathname, q: Object.fromEntries(u.searchParams), headers: new Headers(init.headers), body };
  calls.push(call);
  for (const [test, answer] of routes) if (test(call)) return answer(call);
  throw new TypeError("fetch failed (nothing listening)");
};
const on = (method, path, answer) => routes.push([(c) => c.method === method && (typeof path === "string" ? c.path === path : path.test(c.path)), typeof answer === "function" ? answer : () => answer()]);
const reset = () => { routes = []; calls = []; };
const kindOf = async (p) => { try { await p; return "ok"; } catch (e) { return e instanceof ProviderError ? `${e.kind}${e.code ? ":" + e.code : ""}` : `crash:${e.message}`; } };
const errOf = async (p) => { try { await p; return null; } catch (e) { return e; } };
const file = (mime, bytes, extra = {}) => ({
  id: "f" + bytes, mime, url: "https://app/api/media/x", publicUrl: "https://app.example/m/x?e=1&s=sig", alt: "a cat", ...extra,
  open: async () => ({ body: new Response(new Uint8Array(bytes)).body, size: bytes }),
});
const LOCAL = { LOCAL: "1" }, ONLINE = {};
const jwt = (exp) => `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;

/* ================= Bluesky ================= */
const PDS = "https://pds.example.com";
const expSec = Math.floor(Date.now() / 1000) + 7200;
const goodSession = () => json(200, { did: "did:plc:abc", handle: "tester.bsky.social", accessJwt: jwt(expSec), refreshJwt: "refresh-1", active: true, didDoc: { service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: PDS }] } });

reset();
check("bluesky: main password refused before calling the network", (await kindOf(bluesky.login(ONLINE, { identifier: "tester.bsky.social", password: "my-real-password" }))) === "rejected:bsky_app_password" && calls.length === 0);
check("bluesky: a plain http server is refused online", (await kindOf(bluesky.login(ONLINE, { identifier: "t", password: "abcd-efgh-ijkl-mnop", service: "http://evil.example" }))) === "rejected:bsky_server");
on("POST", "/xrpc/com.atproto.server.createSession", () => json(401, { error: "AuthenticationRequired", message: "Invalid identifier or password" }));
check("bluesky: wrong app password says so", (await kindOf(bluesky.login(ONLINE, { identifier: "@Tester.bsky.social", password: "abcd-efgh-ijkl-mnop" }))) === "auth:bsky_login_wrong");
check("bluesky: handle sent without @ and in lower case", calls[0]?.body?.identifier === "tester.bsky.social");
reset();
check("bluesky: unreachable network = try later", (await kindOf(bluesky.login(ONLINE, { identifier: "t.bsky.social", password: "abcd-efgh-ijkl-mnop" }))) === "temporary");

reset();
on("POST", "/xrpc/com.atproto.server.createSession", goodSession);
on("GET", "/xrpc/app.bsky.actor.getProfile", () => json(200, { displayName: "Test Account", avatar: "https://cdn.bsky.app/img/avatar/x.jpg" }));
let got = await bluesky.login(ONLINE, { identifier: "tester.bsky.social", password: "abcd-efgh-ijkl-mnop" });
const access = JSON.parse(got.tokens.access);
check("bluesky: login gives the account, its own server and the expiry", got.accounts[0].id === "did:plc:abc" && got.accounts[0].name === "Test Account" && access.s === PDS && got.tokens.expiresAt === expSec * 1000);
check("bluesky: the app password is not kept anywhere", !JSON.stringify(got).includes("abcd-efgh"));
check("bluesky: login went to bsky.social, profile to the person's server", calls[0].url.origin === "https://bsky.social" && calls[1].url.origin === PDS);

reset();
on("POST", "/xrpc/com.atproto.server.refreshSession", (c) => c.headers.get("authorization") === "Bearer refresh-1" ? json(200, { accessJwt: jwt(expSec), refreshJwt: "refresh-2" }) : json(400, { error: "ExpiredToken" }));
const fresh = await bluesky.refresh(ONLINE, got.tokens.refresh);
check("bluesky: refresh gives a new pair", JSON.parse(fresh.refresh).t === "refresh-2" && JSON.parse(fresh.access).s === PDS);
check("bluesky: refused refresh = needs reconnecting", (await kindOf(bluesky.refresh(ONLINE, fresh.refresh))) === "auth");

const base = { tokens: got.tokens, accountId: "did:plc:abc", options: {}, media: [] };
reset();
let record = null;
on("GET", "/xrpc/com.atproto.identity.resolveHandle", (c) => c.q.handle === "friend.bsky.social" ? json(200, { did: "did:plc:friend" }) : json(400, { error: "InvalidRequest" }));
on("POST", "/xrpc/com.atproto.repo.createRecord", (c) => { record = c.body.record; return json(200, { uri: "at://did:plc:abc/app.bsky.feed.post/3kxyz", cid: "c" }); });
const text = "Café ☕ avec @friend.bsky.social #Paris https://example.com/a.";
let res = await bluesky.publish(ONLINE, { ...base, text });
const enc = new TextEncoder();
const slice = (f) => new TextDecoder().decode(enc.encode(text).slice(f.index.byteStart, f.index.byteEnd));
check("bluesky: text post published with its link", res.url === "https://bsky.app/profile/did:plc:abc/post/3kxyz" && record?.text === text);
check("bluesky: link, #tag and @mention are clickable at the right place (accents counted in bytes)",
  record?.facets?.length === 3 && slice(record.facets[0]) === "@friend.bsky.social" && slice(record.facets[1]) === "#Paris" && slice(record.facets[2]) === "https://example.com/a" && record.facets[0].features[0].did === "did:plc:friend",
  JSON.stringify(record?.facets));
check("bluesky: an unknown @name stays plain text", (await facets("hi @nobody.example", async () => null)).length === 0);

reset();
let blobs = 0;
on("POST", "/xrpc/com.atproto.repo.uploadBlob", (c) => { blobs++; return json(200, { blob: { $type: "blob", ref: { $link: "b" + blobs }, mimeType: c.headers.get("content-type"), size: c.body.length } }); });
on("POST", "/xrpc/com.atproto.repo.createRecord", (c) => { record = c.body.record; return json(200, { uri: "at://did:plc:abc/app.bsky.feed.post/p2" }); });
res = await bluesky.publish(ONLINE, { ...base, text: "two photos", media: [file("image/jpeg", 500, { width: 1080, height: 1350 }), file("image/png", 700)] });
check("bluesky: photos uploaded then posted with alt text and shape", blobs === 2 && record?.embed?.$type === "app.bsky.embed.images" && record.embed.images[0].alt === "a cat" && record.embed.images[0].aspectRatio?.height === 1350);
check("bluesky: photo over 1 MB refused", (await kindOf(bluesky.publish(ONLINE, { ...base, text: "big", media: [file("image/jpeg", 1_200_000)] }))) === "rejected");
check("bluesky: over 300 characters refused", (await kindOf(bluesky.publish(ONLINE, { ...base, text: "é".repeat(301) }))) === "rejected");
check("bluesky: photos and video together refused", (await kindOf(bluesky.publish(ONLINE, { ...base, text: "x", media: [file("image/jpeg", 5), file("video/mp4", 5)] }))) === "rejected");

reset();
let state = "JOB_STATE_ENCODING"; record = null;
on("GET", "/xrpc/com.atproto.server.getServiceAuth", (c) => c.q.aud === "did:web:pds.example.com" && c.q.lxm === "com.atproto.repo.uploadBlob" ? json(200, { token: "svc" }) : json(400, { error: "BadAud" }));
on("POST", "/xrpc/app.bsky.video.uploadVideo", (c) => c.url.origin === "https://video.bsky.app" && c.headers.get("authorization") === "Bearer svc" ? json(200, { jobId: "job-1", state: "JOB_STATE_CREATED" }) : json(401, {}));
on("GET", "/xrpc/app.bsky.video.getJobStatus", () => json(200, { jobStatus: { jobId: "job-1", state, blob: state === "JOB_STATE_COMPLETED" ? { ref: { $link: "vid" } } : undefined } }));
on("POST", "/xrpc/com.atproto.repo.createRecord", (c) => { record = c.body.record; return json(200, { uri: "at://did:plc:abc/app.bsky.feed.post/v1" }); });
const t0 = Date.now();
const vid = { ...base, text: "a video", media: [file("video/mp4", 3000, { width: 1080, height: 1920 })] };
// keep the test fast: no real waiting between status checks
const realTimeout = globalThis.setTimeout; globalThis.setTimeout = (f) => realTimeout(f, 0);
res = await bluesky.publish(ONLINE, vid);
check("bluesky: a video still processing comes back as 'pending', nothing posted yet", res.pending?.job === "job-1" && !record);
state = "JOB_STATE_COMPLETED";
const ups = calls.filter((c) => c.path.endsWith("uploadVideo")).length;
res = await bluesky.publish(ONLINE, { ...vid, pending: res.pending });
check("bluesky: next time it finishes the post without sending the video again", res.url?.endsWith("/v1") && record?.embed?.$type === "app.bsky.embed.video" && calls.filter((c) => c.path.endsWith("uploadVideo")).length === ups);
state = "JOB_STATE_FAILED";
check("bluesky: video Bluesky can't process = refused", (await kindOf(bluesky.publish(ONLINE, { ...vid, pending: { job: "job-1", since: t0 } }))) === "rejected");
state = "JOB_STATE_ENCODING";
check("bluesky: video stuck for over 30 minutes = refused", (await kindOf(bluesky.publish(ONLINE, { ...vid, pending: { job: "job-1", since: t0 - 31 * 60_000 } }))) === "rejected");

reset();
on("POST", "/xrpc/com.atproto.repo.createRecord", () => json(400, { error: "ExpiredToken", message: "Token has expired" }));
check("bluesky: expired login while posting = needs refreshing", (await kindOf(bluesky.publish(ONLINE, { ...base, text: "x" }))) === "auth");
routes = []; on("POST", "/xrpc/com.atproto.repo.createRecord", () => json(502, "Bad gateway"));
check("bluesky: server error = try later", (await kindOf(bluesky.publish(ONLINE, { ...base, text: "x" }))) === "temporary");
routes = []; on("POST", "/xrpc/com.atproto.repo.createRecord", () => json(400, { error: "InvalidRequest", message: "Record/text must not be longer than 3000 graphemes" }));
const e1 = await errOf(bluesky.publish(ONLINE, { ...base, text: "x" }));
check("bluesky: refusal keeps Bluesky's reason", e1?.kind === "rejected" && e1.message.includes("3000 graphemes"));
check("bluesky: an unreadable login asks to reconnect", (await kindOf(bluesky.publish(ONLINE, { ...base, tokens: { access: "garbage" }, text: "x" }))) === "auth");

/* ================= Instagram ================= */
const IG = { INSTAGRAM_APP_ID: "123", INSTAGRAM_APP_SECRET: "app-secret-value" };
check("instagram: not ready without the owner's keys", !instagram.ready({}) && instagram.ready(IG));
const igUrl = new URL(instagram.authorizeUrl(IG, { origin: "https://app.example", state: "st", redirectUri: "https://app.example/connect/callback", challenge: "c" }));
check("instagram: login page asks for publishing, never shows the secret", igUrl.host === "www.instagram.com" && igUrl.searchParams.get("scope").includes("instagram_business_content_publish") && igUrl.searchParams.get("state") === "st" && !igUrl.href.includes("app-secret-value"));

reset();
let perms = "instagram_business_basic,instagram_business_content_publish";
on("POST", "/oauth/access_token", (c) => c.body.code === "good" && c.body.client_secret === "app-secret-value" ? json(200, { data: [{ access_token: "short", user_id: "17841", permissions: perms }] }) : json(400, { error_message: "bad code" }));
on("GET", "/access_token", (c) => c.q.access_token === "short" ? json(200, { access_token: "long-1", token_type: "bearer", expires_in: 5184000 }) : json(400, {}));
on("GET", /\/v\d+\.\d+\/me$/, () => json(200, { user_id: "17841", username: "sudo_test", name: "Sudo Test", profile_picture_url: "https://scontent.cdninstagram.com/p.jpg" }));
got = await instagram.exchange(IG, { code: "good#_", redirectUri: "https://app.example/connect/callback", verifier: "v" });
const days = (got.tokens.expiresAt - Date.now()) / 86400_000;
check("instagram: login becomes a 60-day key, renewed a week early", got.tokens.access === "long-1" && got.tokens.refresh === "long-1" && days > 52 && days < 54);
check("instagram: the account is the professional account", got.accounts[0].id === "17841" && got.accounts[0].handle === "sudo_test");
check("instagram: the '#_' Instagram adds to the code is removed", calls[0].body.code === "good");
perms = "instagram_business_basic";
check("instagram: publishing not allowed = refused", (await kindOf(instagram.exchange(IG, { code: "good", redirectUri: "x", verifier: "v" }))) === "auth");
reset();
on("GET", "/refresh_access_token", (c) => c.q.access_token === "long-1" ? json(200, { access_token: "long-2", expires_in: 5184000 }) : json(400, { error: { code: 190, message: "Session has expired" } }));
check("instagram: key renewal", (await instagram.refresh(IG, "long-1")).access === "long-2");
check("instagram: dead key = needs reconnecting", (await kindOf(instagram.refresh(IG, "old"))) === "auth");

const igBase = { tokens: { access: "long-2" }, accountId: "17841", options: { format: "reel", firstComment: "first!" }, text: "my reel #fyp" };
reset();
let igStatus = "IN_PROGRESS", published = 0, created = [];
on("POST", /\/17841\/media$/, (c) => { created.push(c.body); return json(200, { id: "c" + created.length }); });
on("GET", /\/c\d+$/, () => json(200, { status_code: igStatus }));
on("POST", /\/17841\/media_publish$/, (c) => { published++; return json(200, { id: "m-" + c.body.creation_id }); });
on("GET", /\/m-c\d+$/, () => json(200, { permalink: "https://www.instagram.com/reel/abc/" }));
on("POST", /\/m-c\d+\/comments$/, () => json(200, { id: "cm" }));
res = await instagram.publish(IG, { ...igBase, media: [file("video/mp4", 100)] });
check("instagram: reel container made from the signed https link", created[0]?.media_type === "REELS" && created[0].video_url.startsWith("https://app.example/m/") && created[0].caption === "my reel #fyp" && created[0].access_token === "long-2");
check("instagram: still processing = pending, not published yet", res.pending?.container === "c1" && published === 0);
igStatus = "FINISHED";
res = await instagram.publish(IG, { ...igBase, media: [file("video/mp4", 100)], pending: res.pending });
check("instagram: resumes the same container and publishes once", created.length === 1 && published === 1 && res.url === "https://www.instagram.com/reel/abc/");
await instagram.comment(IG, { ...igBase, postId: res.id, text: "first!" });
check("instagram: first comment posted", calls.some((c) => c.path.endsWith("/comments") && c.body.message === "first!"));
igStatus = "PUBLISHED";
res = await instagram.publish(IG, { ...igBase, media: [file("video/mp4", 100)], pending: { container: "c1", since: Date.now() } });
check("instagram: already published container is never published twice", published === 1 && res.id === "c1");
igStatus = "ERROR";
check("instagram: file Instagram can't process = refused", (await kindOf(instagram.publish(IG, { ...igBase, media: [file("video/mp4", 100)], pending: { container: "c1", since: Date.now() } }))) === "rejected");
check("instagram: PNG photo refused (JPG only)", (await kindOf(instagram.publish(IG, { ...igBase, options: { format: "post" }, media: [file("image/png", 100)] }))) === "rejected");
check("instagram: SudoHook not online (no https link) = clear refusal", (await kindOf(instagram.publish(IG, { ...igBase, media: [file("video/mp4", 100, { publicUrl: "http://localhost:8787/m/x" })] }))) === "rejected");
check("instagram: no file = refused", (await kindOf(instagram.publish(IG, { ...igBase, media: [] }))) === "rejected");

// Instagram, the way new Meta apps connect (Unified Login): Facebook's window, a key that never expires.
const UNI = { META_APP_ID: "999", META_APP_SECRET: "meta-secret-value", INSTAGRAM_CONFIG_ID: "cfg1" };
check("instagram unified: ready with the app id, secret and configuration", instagram.ready(UNI) && !instagram.ready({ META_APP_ID: "999", INSTAGRAM_CONFIG_ID: "cfg1" }));
const uUrl = new URL(instagram.authorizeUrl(UNI, { origin: "https://app.example", state: "st", redirectUri: "https://app.example/connect/callback", challenge: "c" }));
check("instagram unified: Facebook's login window with the configuration, no secret", uUrl.host === "www.facebook.com" && uUrl.searchParams.get("config_id") === "cfg1" && uUrl.searchParams.get("state") === "st" && !uUrl.href.includes("meta-secret-value"));
on("GET", /\/v27\.0\/oauth\/access_token$/, () => json(200, { access_token: "suat-1" }));
on("GET", /\/me\/assigned_instagram_accounts$/, () => json(200, { data: [{ id: "178", username: "sudo_uni" }] }));
on("GET", /\/v27\.0\/178$/, () => json(200, { name: "Sudo Uni", profile_picture_url: "https://scontent.cdninstagram.com/u.jpg" }));
const uni = await instagram.exchange(UNI, { code: "good", redirectUri: "https://app.example/connect/callback", verifier: "v" });
check("instagram unified: the shared account, with a key that does not expire", uni.tokens.access === "suat-1" && !uni.tokens.expiresAt && uni.accounts[0].id === "178" && uni.accounts[0].name === "Sudo Uni");
igStatus = "FINISHED"; created = []; published = 0;
res = await instagram.publish(IG, { ...igBase, options: { format: "post" }, media: [file("image/jpeg", 10), file("video/mp4", 10)] });
check("instagram: carousel = one item per file, then the carousel", created.length === 3 && created[0].is_carousel_item === "true" && created[1].media_type === "VIDEO" && created[2].media_type === "CAROUSEL" && created[2].children === "c1,c2" && published === 1);
created = [];
await instagram.publish(IG, { ...igBase, options: { format: "story" }, media: [file("video/mp4", 10)] });
check("instagram: story", created[0]?.media_type === "STORIES" && !created[0].caption);
for (const [name, status, error, want] of [
  ["expired key", 400, { code: 190, message: "Error validating access token" }, "auth"],
  ["missing permission", 403, { code: 10, message: "Application does not have permission" }, "auth"],
  ["rate limit", 400, { code: 4, message: "Application request limit reached" }, "temporary"],
  ["passing error", 400, { code: 2, is_transient: true, message: "Service temporarily unavailable" }, "temporary"],
  ["daily publishing limit", 400, { code: 9, error_subcode: 2207042, message: "limit" }, "rejected"],
  ["bad media", 400, { code: 100, error_subcode: 2207026, error_user_msg: "The video format is not supported." }, "rejected"],
]) {
  reset();
  on("POST", /\/17841\/media$/, () => json(status, { error }));
  check(`instagram: ${name} = ${want}`, (await kindOf(instagram.publish(IG, { ...igBase, media: [file("video/mp4", 10)] }))) === want);
}
const e2 = await errOf(instagram.publish(IG, { ...igBase, media: [file("video/mp4", 10)] }));
check("instagram: refusal keeps Instagram's words for the person", e2?.message.includes("The video format is not supported."));

/* ================= YouTube ================= */
const G = { GOOGLE_CLIENT_ID: "cid.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "google-secret-value" };
check("youtube: not ready without the owner's keys", !youtube.ready({}) && youtube.ready(G));
const ytUrl = new URL(youtube.authorizeUrl(G, { origin: "http://localhost:8787", state: "st", redirectUri: "http://localhost:8787/connect/callback", challenge: "chal" }));
check("youtube: Google login with PKCE, offline access, upload scope, no secret", ytUrl.searchParams.get("code_challenge") === "chal" && ytUrl.searchParams.get("code_challenge_method") === "S256" && ytUrl.searchParams.get("access_type") === "offline" && ytUrl.searchParams.get("scope").includes("youtube.upload") && !ytUrl.href.includes("google-secret-value"));
reset();
let scope = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
on("POST", "/token", (c) => c.body.grant_type === "authorization_code" ? (c.body.code_verifier === "ver" ? json(200, { access_token: "ya29", refresh_token: "1//r", expires_in: 3599, scope }) : json(400, { error: "invalid_grant" }))
  : c.body.refresh_token === "1//r" ? json(200, { access_token: "ya29-b", expires_in: 3599 }) : json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }));
on("GET", "/youtube/v3/channels", (c) => c.headers.get("authorization") === "Bearer ya29" ? json(200, { items: [{ id: "UC123", snippet: { title: "Sudo Test", customUrl: "@sudotest", thumbnails: { default: { url: "https://yt3.ggpht.com/a.jpg" } } } }] }) : json(401, { error: { code: 401, errors: [{ reason: "authError" }] } }));
got = await youtube.exchange(G, { code: "4/abc", redirectUri: "http://localhost:8787/connect/callback", verifier: "ver" });
check("youtube: login gives the channel and a refresh key", got.accounts[0].id === "UC123" && got.accounts[0].handle === "sudotest" && got.tokens.refresh === "1//r");
check("youtube: wrong PKCE verifier = refused", (await kindOf(youtube.exchange(G, { code: "4/abc", redirectUri: "x", verifier: "nope" }))) === "auth");
scope = "https://www.googleapis.com/auth/youtube.readonly";
check("youtube: upload not allowed on Google's page = refused", (await kindOf(youtube.exchange(G, { code: "4/abc", redirectUri: "x", verifier: "ver" }))) === "auth");
const yr = await youtube.refresh(G, "1//r");
check("youtube: refresh keeps the refresh key", yr.access === "ya29-b" && yr.refresh === "1//r");
check("youtube: revoked = needs reconnecting", (await kindOf(youtube.refresh(G, "dead"))) === "auth");

const ytBase = { tokens: { access: "ya29-b" }, accountId: "UC123", text: "Ta meuf <3 la description", options: { format: "short", title: "Mon <titre> test" } };
reset();
let meta = null, putBytes = 0;
on("POST", "/upload/youtube/v3/videos", (c) => { meta = { ...c.body, len: c.headers.get("x-upload-content-length"), q: c.q }; return new Response("", { status: 200, headers: { Location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=U1" } }); });
on("PUT", "/upload/youtube/v3/videos", (c) => { putBytes = c.body.length; return json(200, { id: "vid123", status: { uploadStatus: "uploaded" } }); });
res = await youtube.publish(G, { ...ytBase, media: [file("video/mp4", 4321)] });
check("youtube: resumable upload: description first, then the whole file", meta?.q.uploadType === "resumable" && meta.len === "4321" && putBytes === 4321);
check("youtube: title and description cleaned (< > removed), public by default", meta?.snippet.title === "Mon titre test" && !meta.snippet.description.includes("<") && meta.status.privacyStatus === "public" && meta.status.selfDeclaredMadeForKids === false);
check("youtube: Short link returned", res.url === "https://youtube.com/shorts/vid123");
await youtube.publish(G, { ...ytBase, options: { ...ytBase.options, privacy: "private" }, media: [file("video/mp4", 10)] });
check("youtube: privacy option respected", meta?.status.privacyStatus === "private");
check("youtube: needs exactly one video", (await kindOf(youtube.publish(G, { ...ytBase, media: [file("image/jpeg", 10)] }))) === "rejected");
check("youtube: needs a title", (await kindOf(youtube.publish(G, { ...ytBase, text: "", options: {}, media: [file("video/mp4", 10)] }))) === "rejected");
for (const [name, status, reason, want] of [
  ["expired login", 401, "authError", "auth"], ["quota used up", 403, "quotaExceeded", "temporary"],
  ["daily upload limit", 400, "uploadLimitExceeded", "rejected"], ["no channel", 401, "youtubeSignupRequired", "auth"], ["Google down", 503, "backendError", "temporary"],
]) {
  reset();
  on("POST", "/upload/youtube/v3/videos", () => json(status, { error: { code: status, message: name, errors: [{ reason }] } }));
  check(`youtube: ${name} = ${want}`, (await kindOf(youtube.publish(G, { ...ytBase, media: [file("video/mp4", 10)] }))) === want);
}
reset();
on("POST", "/upload/youtube/v3/videos", () => new Response("", { status: 200, headers: { Location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=U1" } }));
on("PUT", "/upload/youtube/v3/videos", () => json(200, { id: "v9", status: { uploadStatus: "rejected", rejectionReason: "duplicate" } }));
check("youtube: video rejected by YouTube (duplicate) = refused", (await kindOf(youtube.publish(G, { ...ytBase, media: [file("video/mp4", 10)] }))) === "rejected");

/* ================= Mastodon ================= */
const fakeDb = () => { const rows = new Map(); return { rows, prepare: (sql) => ({ bind: (...a) => ({
  first: async () => (/SELECT/.test(sql) ? rows.get(a[0] + "|" + a[1]) ?? null : null),
  run: async () => { if (/INSERT/.test(sql)) rows.set(a[0] + "|" + a[1], { client_id: a[2], client_secret: a[3] }); return {}; } }) }) }; };
const KEYED = { LOCAL: "1", TOKEN_KEY: "ab".repeat(32) };
const MH = "masto.example";
check("mastodon: server typed in many ways", instanceOf("@me@Mastodon.Social", false) === "mastodon.social" && instanceOf("https://mastodon.social/@me", false) === "mastodon.social" && instanceOf("mastodon.social/@me", false) === "mastodon.social" && instanceOf("", false) === null && instanceOf("http://evil.example", false) === null);
check("mastodon: localhost only in test mode", instanceOf("http://localhost:8792", true) === "localhost:8792" && instanceOf("http://localhost:8792", false) === null);

reset();
let db = fakeDb(), env = { ...KEYED, DB: db };
on("POST", "/api/v1/apps", (c) => json(200, { client_id: "cid", client_secret: "csec", _got: c.body }));
const redirect = "https://app.example/connect/callback";
const url = await mastodon.authorizeUrl(env, { origin: "https://app.example", state: "st1", redirectUri: redirect, challenge: "chal", instance: "@me@" + MH });
const u = new URL(url);
check("mastodon: login page is on the person's own server with PKCE and the right scopes", u.host === MH && u.pathname === "/oauth/authorize" && u.searchParams.get("client_id") === "cid" && u.searchParams.get("code_challenge") === "chal" && u.searchParams.get("scope").includes("write:statuses") && u.searchParams.get("state") === "st1");
check("mastodon: SudoHook registered itself with the redirect address", calls[0].body.client_name === "SudoHook" && calls[0].body.redirect_uris === redirect);
check("mastodon: the app secret is stored encrypted", [...db.rows.values()][0].client_secret.startsWith("v1."));
const n0 = calls.length;
await mastodon.authorizeUrl(env, { origin: "x", state: "st2", redirectUri: redirect, challenge: "c", instance: MH });
check("mastodon: second login on the same server does not register again", calls.length === n0);
check("mastodon: no server typed = clear message", (await kindOf(mastodon.authorizeUrl(env, { origin: "x", state: "s", redirectUri: redirect, challenge: "c", instance: "" }))) === "rejected:masto_server");
reset();
on("POST", "/api/v1/apps", () => json(404, { error: "nope" }));
check("mastodon: a site that is not Mastodon is refused", (await kindOf(mastodon.authorizeUrl({ ...KEYED, DB: fakeDb() }, { origin: "x", state: "s", redirectUri: redirect, challenge: "c", instance: MH }))) === "rejected:masto_server");

reset(); db = fakeDb(); env = { ...KEYED, DB: db };
on("POST", "/api/v1/apps", () => json(200, { client_id: "cid", client_secret: "csec" }));
on("POST", "/oauth/token", () => json(200, { access_token: "tok-1", token_type: "Bearer", scope: "read:accounts write:media write:statuses" }));
on("GET", "/api/v1/accounts/verify_credentials", () => json(200, { id: "109", username: "tester", display_name: "Test Er", avatar: "https://files.example/a.png" }));
const mgot = await mastodon.exchange(env, { code: "code1", redirectUri: redirect, verifier: "ver", instance: MH });
check("mastodon: login code becomes a channel (name, handle user@server, unique id per server)", mgot.accounts[0].name === "Test Er" && mgot.accounts[0].handle === `tester@${MH}` && mgot.accounts[0].id === `${MH}:109` && mgot.tokens.refresh === null && mgot.tokens.expiresAt === null);
const tokCall = calls.find((c) => c.path === "/oauth/token");
check("mastodon: code exchange sends the PKCE verifier and the app's id and secret", tokCall.body.code_verifier === "ver" && tokCall.body.client_id === "cid" && tokCall.body.client_secret === "csec");
check("mastodon: the token remembers its server", JSON.parse(mgot.tokens.access).h === MH);
reset(); db = fakeDb(); env = { ...KEYED, DB: db };
on("POST", "/api/v1/apps", () => json(200, { client_id: "cid", client_secret: "csec" }));
on("POST", "/oauth/token", () => json(401, { error: "invalid_grant" }));
check("mastodon: refused code = login error", (await kindOf(mastodon.exchange(env, { code: "bad", redirectUri: redirect, verifier: "v", instance: MH }))) === "auth");
check("mastodon: refresh always asks to log in again", (await kindOf(mastodon.refresh(env, "x"))) === "auth");

const mTok = JSON.stringify({ h: MH, t: "tok-1" });
const mBase = { tokens: { access: mTok }, accountId: `${MH}:109`, text: "Hello fediverse #sudohook", options: {}, media: [] };
reset();
let status;
on("POST", "/api/v1/statuses", (c) => { status = c; return json(200, { id: "5501", url: `https://${MH}/@tester/5501` }); });
res = await mastodon.publish(KEYED, mBase);
check("mastodon: text post published, link returned", res.id === "5501" && res.url === `https://${MH}/@tester/5501` && status.body.status === mBase.text && status.body.visibility === "public");
check("mastodon: post carries a login and an idempotency key (a retry can't double-post)", status.headers.get("authorization") === "Bearer tok-1" && status.headers.get("idempotency-key")?.length > 8);
await mastodon.publish(KEYED, { ...mBase, options: { privacy: "unlisted", lang: "fr", warning: "spoiler" } });
check("mastodon: visibility, language and content warning respected", status.body.visibility === "unlisted" && status.body.language === "fr" && status.body.spoiler_text === "spoiler" && status.body.sensitive === true);

reset();
let media = [];
on("POST", "/api/v2/media", (c) => { media.push(c.body); return json(200, { id: "m" + media.length }); });
on("POST", "/api/v1/statuses", (c) => { status = c; return json(200, { id: "5502", url: `https://${MH}/@tester/5502` }); });
res = await mastodon.publish(KEYED, { ...mBase, media: [file("image/jpeg", 300), file("image/jpeg", 200)] });
check("mastodon: two photos uploaded then attached to the post", media.length === 2 && status.body.media_ids.join() === "m1,m2" && res.id === "5502");
check("mastodon: more than 4 photos refused", (await kindOf(mastodon.publish(KEYED, { ...mBase, media: Array.from({ length: 5 }, () => file("image/jpeg", 10)) }))) === "rejected");
check("mastodon: photos and a video together refused", (await kindOf(mastodon.publish(KEYED, { ...mBase, media: [file("image/jpeg", 10), file("video/mp4", 10)] }))) === "rejected");

reset();
let polls = 0, posted = 0, up = 0;
on("POST", "/api/v2/media", () => { up++; return json(202, { id: "v1" }); });
on("GET", "/api/v1/media/v1", () => (++polls < 5 ? json(206, { id: "v1" }) : json(200, { id: "v1" })));
on("POST", "/api/v1/statuses", (c) => { posted++; status = c; return json(200, { id: "5503", url: `https://${MH}/@tester/5503` }); });
res = await mastodon.publish(KEYED, { ...mBase, media: [file("video/mp4", 500)] });
check("mastodon: a video still processing = pending (nothing posted yet)", res.pending?.ids?.[0] === "v1" && posted === 0 && up === 1);
const keyFirst = res.pending.key;
res = await mastodon.publish(KEYED, { ...mBase, media: [file("video/mp4", 500)], pending: res.pending });
check("mastodon: next try does not upload again and posts once the video is ready", up === 1 && posted === 1 && res.id === "5503" && status.headers.get("idempotency-key") === keyFirst);
reset();
on("POST", "/api/v2/media", () => json(202, { id: "v2" }));
on("GET", "/api/v1/media/v2", () => json(206, {}));
check("mastodon: a video stuck for 30+ minutes is given up", (await kindOf(mastodon.publish(KEYED, { ...mBase, media: [file("video/mp4", 5)], pending: { ids: ["v2"], wait: ["v2"], key: "k", since: Date.now() - 31 * 60_000 } }))) === "rejected");

reset();
let put;
on("GET", "/api/v1/statuses/5501", (c) => (c.headers.get("authorization") ? json(403, { error: "This action is outside the authorized scopes" }) : json(200, { media_attachments: [{ id: "m1" }], language: "fr", spoiler_text: "" })));
on("PUT", "/api/v1/statuses/5501", (c) => { put = c; return json(200, { id: "5501" }); });
await mastodon.edit(KEYED, { tokens: { access: mTok }, accountId: `${MH}:109`, externalId: "5501", text: "Fixed", title: "", video: false });
on("DELETE", "/api/v1/statuses/5501", () => json(200, { id: "5501" }));
await mastodon.remove(KEYED, { tokens: { access: mTok }, accountId: `${MH}:109`, externalId: "5501" });
check("mastodon: delete removes the post on the server", calls.at(-1).method === "DELETE" && calls.at(-1).headers.get("authorization") === "Bearer tok-1");
on("DELETE", "/api/v1/statuses/404", () => json(404, { error: "Record not found" }));
check("mastodon: deleting a post already gone is fine", (await kindOf(mastodon.remove(KEYED, { tokens: { access: mTok }, accountId: "x", externalId: "404" }))) === "ok");
reset();
on("POST", "/xrpc/com.atproto.repo.deleteRecord", () => json(200, {}));
await bluesky.remove(KEYED, { tokens: { access: JSON.stringify({ s: "https://pds.example", t: "jwt" }) }, accountId: "did:plc:me", externalId: "at://did:plc:me/app.bsky.feed.post/3abc" });
check("bluesky: delete removes exactly that post", calls[0].body.rkey === "3abc" && calls[0].body.repo === "did:plc:me" && calls[0].body.collection === "app.bsky.feed.post");

reset();
on("GET", "/xrpc/app.bsky.feed.getPosts", () => json(200, { posts: [{ likeCount: 7, replyCount: 2, repostCount: 1, quoteCount: 1 }] }));
const bn = await bluesky.stats(KEYED, { tokens: { access: "x" }, accountId: "did:plc:me", externalId: "at://did:plc:me/app.bsky.feed.post/3abc" });
check("bluesky: numbers read", bn.likes === 7 && bn.comments === 2 && bn.shares === 2);
reset();
on("GET", "/api/v1/statuses/5501", () => json(200, { favourites_count: 4, replies_count: 1, reblogs_count: 3, media_attachments: [{ id: "m1" }], language: "fr", spoiler_text: "" }));
const mn = await mastodon.stats(KEYED, { tokens: { access: mTok }, accountId: "x", externalId: "5501" });
check("mastodon: numbers read", mn.likes === 4 && mn.comments === 1 && mn.shares === 3);
reset();
on("GET", "/api/v1/statuses/5501", (c) => (c.headers.get("authorization") ? json(403, { error: "This action is outside the authorized scopes" }) : json(200, { media_attachments: [{ id: "m1" }], language: "fr", spoiler_text: "" })));
on("PUT", "/api/v1/statuses/5501", (c) => { put = c; return json(200, { id: "5501" }); });
await mastodon.edit(KEYED, { tokens: { access: mTok }, accountId: `${MH}:109`, externalId: "5501", text: "Fixed", title: "", video: false });

check("mastodon: editing changes the text and keeps the photo", put.body.status === "Fixed" && put.body.media_ids.join() === "m1" && put.body.language === "fr");

for (const [name, st, body, want] of [
  ["revoked login", 401, { error: "The access token was revoked" }, "auth"], ["server busy", 503, {}, "temporary"], ["rate limit", 429, {}, "temporary"],
  ["too long for this server", 422, { error: "Validation failed: Text character limit of 500 exceeded" }, "rejected"],
]) {
  reset();
  on("POST", "/api/v1/statuses", () => json(st, body));
  check(`mastodon: ${name} = ${want}`, (await kindOf(mastodon.publish(KEYED, mBase))) === want);
}
const lim = (await errOf(mastodon.publish(KEYED, mBase)));
check("mastodon: the server's own reason is shown", /500 exceeded/.test(lim?.message ?? ""));
reset();
check("mastodon: unreachable server = try later", (await kindOf(mastodon.publish(KEYED, mBase))) === "temporary");
check("mastodon: unreadable login = reconnect", (await kindOf(mastodon.publish(KEYED, { ...mBase, tokens: { access: "plain" } }))) === "auth");
check("mastodon: empty post refused", (await kindOf(mastodon.publish(KEYED, { ...mBase, text: " " }))) === "rejected");

/* ================= First comment ================= */
reset();
on("GET", "/xrpc/com.atproto.repo.getRecord", () => json(200, { cid: "cid-9" }));
on("POST", "/xrpc/com.atproto.repo.createRecord", () => json(200, { uri: "at://did:plc:abc/app.bsky.feed.post/r2" }));
await bluesky.comment(ONLINE, { ...base, postId: "at://did:plc:abc/app.bsky.feed.post/r1", text: "#tags" });
check("bluesky: first comment is a reply to the post", calls.at(-1)?.body?.record?.reply?.parent?.cid === "cid-9" && calls.at(-1).body.record.reply.root.uri.endsWith("/r1"));
reset();
on("POST", "/api/v1/statuses", () => json(200, { id: "5502" }));
await mastodon.comment(KEYED, { ...mBase, postId: "5501", text: "#tags", options: { privacy: "unlisted" } });
check("mastodon: first comment replies with the same visibility", calls.at(-1)?.body?.in_reply_to_id === "5501" && calls.at(-1).body.visibility === "unlisted");
reset();
on("POST", "/youtube/v3/commentThreads", () => json(200, { id: "c1" }));
await youtube.comment(G, { ...ytBase, postId: "vid1", text: "hello" });
check("youtube: first comment goes on the video", calls.at(-1)?.body?.snippet?.videoId === "vid1");
reset();
on("POST", "/youtube/v3/commentThreads", () => json(403, { error: { message: "comments disabled" } }));
check("youtube: a refused comment is an error", (await errOf(youtube.comment(G, { ...ytBase, postId: "vid1", text: "x" }))) !== null);
reset();
on("GET", "/youtube/v3/commentThreads", () => json(200, { items: [{ snippet: { topLevelComment: { id: "c9", snippet: { textOriginal: "old", authorChannelId: { value: ytBase.accountId } } } } }] }));
on("PUT", "/youtube/v3/comments", () => json(200, { id: "c9" }));
const changed = await youtube.editComment(G, { ...ytBase, postId: "vid1", oldText: "old", text: "new", options: {} });
check("youtube: an old comment is found by its text and changed", changed === "c9" && calls.at(-1)?.body?.id === "c9" && calls.at(-1).body.snippet.textOriginal === "new");
reset();
const processed = (processingStatus) => on("GET", "/youtube/v3/videos", () => json(200, { items: [{ processingDetails: { processingStatus } }] }));
processed("processing");
const before = calls.length;
check("youtube: the thumbnail waits while the video is processing", await youtube.setCover(G, { ...ytBase, externalId: "vid1", image: new ArrayBuffer(10), mime: "image/jpeg" }) === "later" && calls.length === before + 1);
reset();
processed("succeeded");
on("POST", "/upload/youtube/v3/thumbnails/set", () => json(200, {}));
await youtube.setCover(G, { ...ytBase, externalId: "vid1", image: new ArrayBuffer(10), mime: "image/jpeg" });
check("youtube: the cover is sent as the thumbnail", calls.at(-1)?.path.endsWith("/thumbnails/set"));
reset();
processed("succeeded");
on("POST", "/upload/youtube/v3/thumbnails/set", () => json(403, { error: { errors: [{ reason: "forbidden" }] } }));
check("youtube: a refused thumbnail is not a lost login", (await errOf(youtube.setCover(G, { ...ytBase, externalId: "vid1", image: new ArrayBuffer(10), mime: "image/jpeg" })))?.kind !== "auth");
reset();
on("POST", "/revoke", () => json(200, {}));
await youtube.revoke(G, "tok");
check("youtube: disconnecting gives the permission back", calls.at(-1)?.path.endsWith("/revoke"));
reset();
const top = (id, who, text) => ({ id, snippet: { textOriginal: text, authorDisplayName: who, publishedAt: "2026-12-12T10:00:00Z", authorChannelId: { value: who } } });
on("GET", "/youtube/v3/commentThreads", () => json(200, { items: [{ snippet: { topLevelComment: top("t1", "Fan", "nice") }, replies: { comments: [top("r1", ytBase.accountId, "thanks")] } }, { snippet: { topLevelComment: top("t2", ytBase.accountId, "first!") }, replies: { comments: [top("t2.r1", "Other", "hi")] } }] }));
const read = await youtube.readComments(G, { ...ytBase, postId: "vid1" });
check("youtube: comments are read with my answer", read[0].author === "Fan" && read[0].reply === "thanks" && !read[0].mine);
check("youtube: my own first comment is kept and marked as mine", read[1].mine === true && read[1].text === "first!");
check("youtube: an answer under my comment waits for me", read.length === 3 && read[2].author === "Other" && !read[2].mine);
reset();
on("POST", "/youtube/v3/comments", () => json(200, { id: "r2" }));
await youtube.replyComment(G, { ...ytBase, postId: "vid1", commentId: "t1", text: "merci" });
check("youtube: a reply goes under the comment", calls.at(-1)?.body?.snippet?.parentId === "t1");
await youtube.replyComment(G, { ...ytBase, postId: "vid1", commentId: "t2.r1", text: "merci" });
check("youtube: answering an answer goes to the same thread", calls.at(-1)?.body?.snippet?.parentId === "t2");

globalThis.setTimeout = realTimeout;
console.log(`\nnetworks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
