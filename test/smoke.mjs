// End-to-end check against the app running on this laptop (npm run dev, test mode).
// Makes fresh test accounts each run (…@example.com) and deletes them at the end.
const BASE = process.env.BASE ?? "http://localhost:8787";
const RUN = Date.now().toString(36);
let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One browser: keeps its own login cookie. */
function client() {
  let cookie = "";
  const call = async (path, method = "GET", body, headers = {}) => {
    const h = { Origin: BASE, ...headers };
    if (cookie) h.Cookie = cookie;
    let payload = body;
    if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== "string" && !(body instanceof URLSearchParams)) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: "manual" });
    for (const c of res.headers.getSetCookie?.() ?? []) if (c.startsWith("sh_session=")) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }
    const type = res.headers.get("content-type") ?? "";
    const data = type.includes("json") ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
  return { call, get cookie() { return cookie; } };
}
const email = (n) => `${n}.${RUN}@example.com`;
const PASS = "pastry-owl-42";

/* ---------- pages and security ---------- */
const home = await fetch(BASE + "/calendar");
check("app page loads", home.ok && (await home.text()).includes('id="shell"'));
check("security headers are set", (home.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'") && home.headers.get("x-content-type-options") === "nosniff");
let code = "";
for (const f of ["app.js", "core.js", "calendar.js", "composer.js", "settings.js", "pages.js", "index.html"]) code += await (await fetch(`${BASE}/${f}`)).text();
check("nothing personal is served", !/sudo_meuf|Sudo_Blend|SudoMeuf|episode|vote/i.test(code));

/* ---------- accounts ---------- */
const A = client(), B = client(), C = client();
check("not logged in: the API says so", (await A.call("/api/me")).status === 401);
check("weak password refused", (await A.call("/api/auth/signup", "POST", { name: "Ann", email: email("ann"), password: "password" })).data.error === "password_weak");
check("bad email refused", (await A.call("/api/auth/signup", "POST", { name: "Ann", email: "nope", password: PASS })).data.error === "email_bad");
let r = await A.call("/api/auth/signup", "POST", { name: "Ann Owner", email: email("ann"), password: PASS, lang: "en", timezone: "Europe/Paris" });
check("sign up works and logs in", r.data.ok && A.cookie.length > 20, JSON.stringify(r.data));
check("session cookie is HttpOnly + SameSite", /HttpOnly/i.test(r.headers.get("set-cookie")) && /SameSite=Lax/i.test(r.headers.get("set-cookie")));
check("same email can't sign up twice", (await B.call("/api/auth/signup", "POST", { name: "X", email: email("ann"), password: PASS })).data.error === "email_taken");
const me = (await A.call("/api/me")).data;
check("new account gets its own workspace as owner, free plan", me.role === "owner" && me.plan?.id === "free" && me.workspace?.name.includes("Ann"));
check("request from another website refused", (await A.call("/api/workspaces", "POST", { name: "x" }, { Origin: "https://evil.example" })).status === 403);
await A.call("/api/auth/logout", "POST", {});
check("log out works", (await A.call("/api/me")).status === 401);
check("wrong password refused", (await A.call("/api/auth/login", "POST", { email: email("ann"), password: "wrong-one-123" })).data.error === "login_wrong");
check("log in works", (await A.call("/api/auth/login", "POST", { email: email("ann"), password: PASS })).status === 200 && (await A.call("/api/me")).status === 200);

/* ---------- connect a channel through the practice network (OAuth) ---------- */
r = await A.call("/api/channels/connect", "POST", { provider: "instagram" });
check("networks not open yet say so", r.data.error === "provider_not_ready");
r = await A.call("/api/channels/connect", "POST", { provider: "practice" });
const auth = new URL(r.data.url);
check("connect sends you to the network's login page", auth.pathname === "/practice/authorize" && auth.searchParams.get("code_challenge_method") === "S256");
check("network login page shows", (await A.call(auth.pathname + auth.search)).status === 200);
const allow = async (cl, url, accounts, decision = "allow") => {
  const f = new URLSearchParams({ decision, redirect_uri: url.searchParams.get("redirect_uri"), state: url.searchParams.get("state"), code_challenge: url.searchParams.get("code_challenge") });
  for (const a of accounts) f.append("account", a);
  const back = await cl.call("/practice/authorize", "POST", f, { "Content-Type": "application/x-www-form-urlencoded" });
  const cb = new URL(back.headers.get("location"));
  const done = await cl.call(cb.pathname + cb.search);
  return new URL(done.headers.get("location"), BASE);
};
let landed = await allow(A, auth, ["pr_fern", "pr_north"], "deny");
check("saying no on the network connects nothing", landed.searchParams.get("error") === "denied", landed.toString());
r = await A.call("/api/channels/connect", "POST", { provider: "practice" });
landed = await allow(A, new URL(r.data.url), ["pr_fern", "pr_north"]);
check("saying yes connects the chosen accounts", landed.searchParams.get("added") === "2", landed.toString());
let chans = (await A.call("/api/channels")).data.channels;
const fern = chans.find((c) => c.name.includes("Fern"));
check("channels listed with default posting times and no tokens", chans.length === 2 && fern?.times.length === 3 && !/"token"|refresh_token/.test(JSON.stringify(chans)));
r = await A.call("/api/channels/connect", "POST", { provider: "practice" });
landed = await allow(A, new URL(r.data.url), ["pr_fern"]);
check("connecting the same account again refreshes it, no double", landed.searchParams.get("refreshed") === "1" && (await A.call("/api/channels")).data.channels.length === 2);
r = await A.call("/api/channels/connect", "POST", { provider: "practice" });
landed = await allow(A, new URL(r.data.url), ["pr_lumen"]);
check("3rd channel still fits the free plan", landed.searchParams.get("added") === "1");
const usedState = new URL(r.data.url).searchParams.get("state");
check("an old connection link can't be reused", new URL((await A.call(`/connect/callback?state=${usedState}&code=x`)).headers.get("location"), BASE).searchParams.get("error") === "state");

/* ---------- posting times and the queue ---------- */
for (const t of fern.times) await A.call(`/api/channels/${fern.id}/times/${t.id}`, "DELETE");
check("no posting times: the queue refuses", (await A.call("/api/posts", "POST", { action: "queue", channels: [fern.id], text: "hello" })).data.error === "no_times");
const bestBefore = fern.times;
check("best times replace the channel's times", (await A.call(`/api/channels/${fern.id}/times/best`, "POST", {})).status === 200);
const bestNow = (await A.call("/api/channels")).data.channels.find((c) => c.id === fern.id).times;
check("best times cover all seven days", bestNow.reduce((n, t) => n | t.days, 0) === 127 && JSON.stringify(bestNow) !== JSON.stringify(bestBefore));
await A.call(`/api/channels/${fern.id}/times`, "DELETE");
check("posting time needs a day", (await A.call(`/api/channels/${fern.id}/times`, "POST", { days: 0, time: "09:00" })).data.error === "days_needed");
check("posting time needs a real hour", (await A.call(`/api/channels/${fern.id}/times`, "POST", { days: 127, time: "25:00" })).data.error === "time_bad");
check("posting times can be added", (await A.call(`/api/channels/${fern.id}/times`, "POST", { days: 127, time: "09:00" })).status === 201 && (await A.call(`/api/channels/${fern.id}/times`, "POST", { days: 127, time: "18:00" })).status === 201);
const q = [];
for (const n of [1, 2, 3]) q.push((await A.call("/api/posts", "POST", { action: "queue", channels: [fern.id], text: `queued ${n}` })).data.ids?.[0]);
let posts = (await A.call("/api/posts")).data.posts;
const at = (id) => posts.find((p) => p.id === id)?.publish_at;
check("queued posts take the next free times, in order", q.every(Boolean) && at(q[0]) < at(q[1]) && at(q[1]) < at(q[2]) && at(q[0]) > Date.now());
const tz = (await A.call("/api/channels")).data.channels.find((c) => c.id === fern.id).timezone;
const hours = q.map((id) => new Date(at(id)).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }));
check("queue times match the posting times (channel's zone)", hours.every((h) => h === "09:00" || h === "18:00"), hours.join(","));
const first = (await A.call("/api/posts", "POST", { action: "next", channels: [fern.id], text: "share next" })).data.ids[0];
/* ---------- winners: reposting rules and copies ---------- */
await A.call("/api/workspace", "PATCH", { repost: { mode: "auto", score: 9, perWeek: 3, gapDays: 2 } });
const rules = (await A.call("/api/me")).data.workspace.repost;
check("reposting rules are saved and kept in range", rules.mode === "auto" && rules.score === 5 && rules.perWeek === 3 && rules.gapDays === 7, JSON.stringify(rules));
const again = (await A.call("/api/posts", "POST", { action: "draft", channels: [fern.id], text: "posted again", repostOf: first })).data.ids[0];
check("a post made with Post it again remembers the original", (await A.call("/api/posts")).data.posts?.find((x) => x.id === again)?.repost_of === first);
await A.call("/api/workspace", "PATCH", { repost: { mode: "suggest", score: 1.5, perWeek: 1, gapDays: 60 } });
posts = (await A.call("/api/posts")).data.posts;
check("'share next' goes first in the queue", at(first) < at(q[0]));
await A.call(`/api/channels/${fern.id}/queue-order`, "POST", { ids: [q[2], first, q[0], q[1]] });
posts = (await A.call("/api/posts")).data.posts;
check("queue can be reordered", at(q[2]) < at(first) && at(first) < at(q[0]));
check("queue can be shuffled", (await A.call(`/api/channels/${fern.id}/shuffle`, "POST", {})).status === 200);
const fixed = Math.floor((Date.now() + 3 * 86400_000) / 60000) * 60000;
check("drag a post to another time", (await A.call(`/api/posts/${q[0]}/time`, "PATCH", { publishAt: fixed })).status === 200);
posts = (await A.call("/api/posts")).data.posts;
check("a dragged post keeps its exact time and leaves the queue", posts.find((p) => p.id === q[0]).publish_at === fixed && !posts.find((p) => p.id === q[0]).queued);
check("channel queue can be paused", (await A.call(`/api/channels/${fern.id}`, "PATCH", { paused: true })).status === 200 && !!(await A.call("/api/channels")).data.channels.find((c) => c.id === fern.id).paused);
await A.call(`/api/channels/${fern.id}`, "PATCH", { paused: false });

/* ---------- each network's rules ---------- */
check("past time refused", (await A.call("/api/posts", "POST", { action: "schedule", channels: [fern.id], text: "x", publishAt: Date.now() - 3600_000 })).data.error === "time_past");
check("text over the network's limit refused", (await A.call("/api/posts", "POST", { action: "now", channels: [fern.id], text: "a".repeat(501) })).data.error === "rules");
check("empty post refused", (await A.call("/api/posts", "POST", { action: "now", channels: [fern.id], text: "" })).data.error === "rules");
check("no channel refused", (await A.call("/api/posts", "POST", { action: "now", channels: [], text: "x" })).data.error === "channel_needed");
check("drafts skip the rules", (await A.call("/api/posts", "POST", { action: "draft", channels: [fern.id], text: "" })).status === 201);
const idea = (await A.call("/api/posts", "POST", { action: "idea", text: "an idea" })).data.ids?.[0];
check("ideas need no channel", !!idea);
const fromIdea = await A.call("/api/posts", "POST", { action: "queue", channels: [fern.id], text: "an idea, now a post", ideaId: idea });
check("an idea turned into a post leaves Ideas", fromIdea.status === 201 && !(await A.call("/api/posts")).data.posts.some((p) => p.id === idea));

/* ---------- files ---------- */
const jpg = new Uint8Array(200); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
r = await A.call("/api/media", "POST", jpg, { "Content-Type": "image/jpeg", "X-File-Name": "photo.jpg", "X-Width": "1080", "X-Height": "1350" });
const photo = r.data.id;
check("photo upload works", r.status === 201 && !!photo, JSON.stringify(r.data));
check("fake file refused", (await A.call("/api/media", "POST", "not an image at all, just text", { "Content-Type": "image/jpeg", "X-File-Name": "x.jpg" })).data.error === "file_fake");
const part = await fetch(`${BASE}/api/media/${photo}`, { headers: { Cookie: A.cookie, Range: "bytes=0-9" } });
check("files can be read in parts (video playback)", part.status === 206 && (await part.arrayBuffer()).byteLength === 10);
check("files stay in the media library", (await A.call("/api/library")).data.media.some((m) => m.id === photo));
check("post with a library photo", (await A.call("/api/posts", "POST", { action: "queue", channels: [fern.id], text: "with photo", media: [photo] })).status === 201);

/* ---------- publishing on the practice network ---------- */
const sendNow = async (text) => {
  const res = await A.call("/api/posts", "POST", { action: "now", channels: [fern.id], text });
  await sleep(1500);
  return (await A.call("/api/posts")).data.posts.find((x) => x.id === res.data.ids?.[0]);
};
let p = await sendNow(`Published by the test ${RUN}`);
check("share now publishes on the practice network", p?.status === "published" && !!p.external_url, JSON.stringify(p && { s: p.status, e: p.error }));
check("it lands on the network's feed", (await (await fetch(BASE + "/practice/feed/pr_fern")).text()).includes(RUN));
p = await sendNow("this one #fail");
check("a refused post is marked failed with the reason", p?.status === "failed" && /#fail/.test(p.error ?? ""), JSON.stringify(p && { s: p.status, e: p.error }));
check("and its author gets a notification", (await A.call("/api/notifications")).data.notifications.some((n) => n.kind === "failed"));
check("notifications can be marked read", (await A.call("/api/notifications/read", "POST", {})).status === 200 && (await A.call("/api/me")).data.unread === 0);
check("an email is written for it (sent once online)", !!(await A.call(`/api/dev/last-email?to=${encodeURIComponent(email("ann"))}`)).data.email);
await A.call(`/api/channels/${fern.id}/test`, "POST", { action: "expire" });
p = await sendNow("after expiry");
check("expired login is renewed by itself, post goes out", p?.status === "published", p?.error);
await A.call(`/api/channels/${fern.id}/test`, "POST", { action: "revoke" });
p = await sendNow("after revoke");
chans = (await A.call("/api/channels")).data.channels;
check("removed access: post fails, channel shows 'Requires refreshing'", p?.status === "failed" && chans.find((c) => c.id === fern.id).status === "needs_refresh");
check("and the owner is told", (await A.call("/api/notifications")).data.notifications.some((n) => n.kind === "needs_refresh"));
check("share now refused while it needs refreshing", (await A.call("/api/posts", "POST", { action: "now", channels: [fern.id], text: "x" })).data.error === "channel_needs_refresh");
r = await A.call(`/api/channels/${fern.id}/refresh`, "POST", {});
check("refresh sends you back to the network's login", !!r.data.url);
landed = await allow(A, new URL(r.data.url), ["pr_fern"]);
check("after logging in again the channel is fine", landed.searchParams.get("refreshed") === "1" && (await A.call("/api/channels")).data.channels.find((c) => c.id === fern.id).status === "ok");

/* ---------- team: invite, roles, approval ---------- */
check("free plan: one invite fits (2 people)", (await A.call("/api/team/invites", "POST", { email: email("bob"), role: "contributor" })).status === 201);
check("third person refused on the free plan", (await A.call("/api/team/invites", "POST", { email: email("cat"), role: "editor" })).data.error === "plan_members");
await A.call("/api/workspace/plan", "POST", { plan: "team" });
const inv = await A.call("/api/team/invites", "POST", { email: email("bob"), role: "contributor" });
const token = inv.data.link?.split("/invite/")[1];
check("invite link made", !!token);
check("invite email written", !!(await A.call(`/api/dev/last-email?to=${encodeURIComponent(email("bob"))}`)).data.email?.body?.includes("/invite/"));
check("invitation page knows who it is for", (await B.call(`/api/auth/invite/${token}`)).data.email === email("bob"));
r = await B.call("/api/auth/signup", "POST", { name: "Bob Helper", email: email("bob"), password: PASS, invite: token });
const bobMe = (await B.call("/api/me")).data;
check("invited person joins with the chosen role", r.data.ok && bobMe.role === "contributor" && bobMe.workspace?.id === me.workspace.id, JSON.stringify(r.data));
check("an invite link works only once", (await C.call(`/api/auth/invite/${token}`)).status >= 400);
check("'needs approval' editor can't connect channels", (await B.call("/api/channels/connect", "POST", { provider: "practice" })).status === 403);
check("…or invite people", (await B.call("/api/team/invites", "POST", { email: email("eve") })).status === 403);
r = await B.call("/api/posts", "POST", { action: "queue", channels: [fern.id], text: "Bob's post" });
check("their post waits for approval", r.data.status === "pending");
const bobPost = r.data.ids?.[0];
check("managers are told", (await A.call("/api/notifications")).data.notifications.some((n) => n.kind === "approval"));
check("they can't approve it themselves", (await B.call(`/api/posts/${bobPost}/approve`, "POST", {})).status === 403);
check("the owner approves it", (await A.call(`/api/posts/${bobPost}/approve`, "POST", {})).status === 200 && (await A.call("/api/posts")).data.posts.find((x) => x.id === bobPost)?.status === "scheduled");
check("…and the writer hears about it", (await B.call("/api/notifications")).data.notifications.some((n) => n.kind === "approved"));
const other = chans.find((c) => c.id !== fern.id);
check("owner can limit someone to some channels", (await A.call(`/api/team/${bobMe.user.id}`, "PATCH", { channels: [other.id] })).status === 200);
check("then they don't see the other channels' posts", !(await B.call("/api/posts")).data.posts.some((x) => x.channel_id === fern.id));
check("and can't post there", (await B.call("/api/posts", "POST", { action: "draft", channels: [fern.id], text: "x" })).status === 404);

/* ---------- another workspace stays private ---------- */
await C.call("/api/auth/signup", "POST", { name: "Cat Stranger", email: email("cat"), password: PASS });
check("someone else can't see this workspace's posts", (await C.call("/api/posts")).data.posts?.length === 0);
check("…or its files", (await C.call(`/api/media/${photo}`)).status === 404);
check("…or touch its channels", (await C.call(`/api/channels/${fern.id}`, "DELETE")).status === 404);

/* ---------- features ---------- */
check("tags (no doubles)", (await A.call("/api/tags", "POST", { name: "Promo", color: "#e8915a" })).status === 201 && (await A.call("/api/tags", "POST", { name: "promo", color: "#e8915a" })).data.error === "name_taken");
check("channel groups", (await A.call("/api/groups", "POST", { name: "Visual", channels: [fern.id] })).status === 201);
check("snippets and saved replies", (await A.call("/api/snippets", "POST", { kind: "snippet", name: "Hours", text: "Open 7-19" })).status === 201 && (await A.call("/api/snippets", "POST", { kind: "reply", name: "Thanks", text: "Thank you!" })).status === 201);
check("workspace time zone (bad zone refused)", (await A.call("/api/workspace", "PATCH", { timezone: "America/New_York" })).status === 200 && (await A.call("/api/workspace", "PATCH", { timezone: "Mars/Base" })).data.error === "zone_bad");

/* ---------- password reset ---------- */
await C.call("/api/auth/forgot", "POST", { email: email("cat") });
const mail = (await A.call(`/api/dev/last-email?to=${encodeURIComponent(email("cat"))}`)).data.email;
const resetToken = mail?.body?.match(/\/reset\/([A-Za-z0-9_-]+)/)?.[1];
check("forgot password writes a reset link", !!resetToken);
const D = client();
check("reset link sets a new password", (await D.call("/api/auth/reset", "POST", { token: resetToken, password: "new-pastry-owl-77" })).status === 200);
check("old sessions are logged out after a reset", (await C.call("/api/me")).status === 401);
check("the reset link works only once", (await D.call("/api/auth/reset", "POST", { token: resetToken, password: "another-pass-99" })).data.error === "reset_expired");

/* ---------- real networks: Bluesky end to end, against a pretend Bluesky server on this laptop ---------- */
import { createServer } from "node:http";
const SKY = { records: [], blobs: [] };
const sky = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks), u = new URL(req.url, "http://localhost");
  const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  const authed = req.headers.authorization === "Bearer acc-jwt";
  switch (u.pathname) {
    case "/xrpc/com.atproto.server.createSession": {
      const b = JSON.parse(raw.toString() || "{}");
      if (b.password !== "abcd-efgh-ijkl-mnop") return send(401, { error: "AuthenticationRequired", message: "Invalid identifier or password" });
      return send(200, { did: "did:plc:smoke", handle: b.identifier, accessJwt: "acc-jwt", refreshJwt: "ref-jwt", active: true, didDoc: { service: [{ id: "#atproto_pds", serviceEndpoint: "http://localhost:8791" }] } });
    }
    case "/xrpc/app.bsky.actor.getProfile": return send(200, { displayName: "Smoke Sky" });
    case "/xrpc/com.atproto.identity.resolveHandle": return send(400, { error: "InvalidRequest" });
    case "/xrpc/com.atproto.repo.uploadBlob": if (!authed) return send(401, { error: "AuthMissing" }); SKY.blobs.push(raw.length); return send(200, { blob: { $type: "blob", ref: { $link: "bafy" }, mimeType: req.headers["content-type"], size: raw.length } });
    case "/xrpc/com.atproto.repo.createRecord": {
      if (!authed) return send(401, { error: "AuthMissing" });
      const b = JSON.parse(raw.toString());
      if (/#refuse\b/.test(b.record.text)) return send(400, { error: "InvalidRequest", message: "pretend refusal" });
      SKY.records.push(b.record);
      return send(200, { uri: `at://did:plc:smoke/app.bsky.feed.post/r${SKY.records.length}`, cid: "c" });
    }
    default: return send(404, { error: "MethodNotImplemented" });
  }
});
await new Promise((ok) => sky.listen(8791, ok));
const E = client();
await E.call("/api/auth/signup", "POST", { name: "Sky Tester", email: email("sky"), password: PASS, lang: "en", timezone: "Europe/Paris" });
const provs = (await E.call("/api/providers")).data.providers;
check("Bluesky is open (app password), Instagram and YouTube are real connectors", provs.find((x) => x.id === "bluesky")?.ready && provs.find((x) => x.id === "bluesky")?.kind === "password" && provs.find((x) => x.id === "instagram")?.kind === "oauth" && provs.find((x) => x.id === "youtube")?.kind === "oauth");
check("connect Bluesky asks for the app password (no login page)", (await E.call("/api/channels/connect", "POST", { provider: "bluesky" })).data.login === "bluesky");
check("Bluesky: empty form refused", (await E.call("/api/channels/connect-password", "POST", { provider: "bluesky", identifier: "", password: "" })).data.error === "login_fields");
check("Bluesky: main password refused (app password only)", (await E.call("/api/channels/connect-password", "POST", { provider: "bluesky", identifier: "smoke.test", password: "my-main-password", service: "http://localhost:8791" })).data.error === "bsky_app_password");
check("Bluesky: wrong app password says so", (await E.call("/api/channels/connect-password", "POST", { provider: "bluesky", identifier: "smoke.test", password: "zzzz-zzzz-zzzz-zzzz", service: "http://localhost:8791" })).data.error === "bsky_login_wrong");
check("Bluesky: practice network can't be connected by password", (await E.call("/api/channels/connect-password", "POST", { provider: "practice", identifier: "x", password: "y" })).data.error === "bad_value");
r = await E.call("/api/channels/connect-password", "POST", { provider: "bluesky", identifier: "@smoke.test", password: "abcd-efgh-ijkl-mnop", service: "http://localhost:8791" });
const skyCh = (await E.call("/api/channels")).data.channels.find((c) => c.provider === "bluesky");
check("Bluesky: right app password connects the account", r.data.added === 1 && skyCh?.name === "Smoke Sky" && skyCh.account_id === "did:plc:smoke" && skyCh.times.map((t) => t.time).join() === "09:00,16:00,17:00,18:00,20:00,21:00", JSON.stringify(r.data));
check("Bluesky: same account again = refreshed, no double", (await E.call("/api/channels/connect-password", "POST", { provider: "bluesky", identifier: "smoke.test", password: "abcd-efgh-ijkl-mnop", service: "http://localhost:8791" })).data.refreshed === 1);
check("Bluesky: refresh asks for the app password again", (await E.call(`/api/channels/${skyCh.id}/refresh`, "POST", {})).data.login === "bluesky");
const skyPhoto = (await E.call("/api/media", "POST", jpg, { "Content-Type": "image/jpeg", "X-File-Name": "sky.jpg", "X-Width": "800", "X-Height": "600" })).data.id;
const skyNow = async (body) => {
  const res = await E.call("/api/posts", "POST", { action: "now", channels: [skyCh.id], ...body });
  for (let i = 0; i < 10; i++) { await sleep(700); const x = (await E.call("/api/posts")).data.posts.find((y) => y.id === res.data.ids?.[0]); if (x && x.status !== "scheduled" && x.status !== "sending") return x; }
  return (await E.call("/api/posts")).data.posts.find((y) => y.id === res.data.ids?.[0]) ?? res.data;
};
p = await skyNow({ text: `Hello Bluesky #sudohook ${RUN}`, media: [skyPhoto] });
check("Bluesky: share now publishes for real (photo + text)", p?.status === "published" && p.external_url?.startsWith("https://bsky.app/profile/did:plc:smoke/post/"), JSON.stringify(p && { s: p.status, e: p.error }));
const rec = SKY.records.at(-1);
check("Bluesky: the post holds the text, the #tag link and the photo with its shape", rec?.text.includes(RUN) && rec.facets?.[0]?.features[0].tag === "sudohook" && rec.embed?.images?.[0]?.aspectRatio?.width === 800 && SKY.blobs.at(-1) === jpg.length);
p = await skyNow({ text: "this one #refuse" });
check("Bluesky: a refused post is marked failed with Bluesky's reason", p?.status === "failed" && /pretend refusal/.test(p.error ?? ""), JSON.stringify(p && { s: p.status, e: p.error }));
check("Bluesky: no network login in the channel list", !/acc-jwt|ref-jwt|abcd-efgh/.test(JSON.stringify((await E.call("/api/channels")).data)));
check("a file link with a wrong signature is refused", (await fetch(`${BASE}/m/${skyPhoto}?e=${Date.now() + 60000}&s=${"x".repeat(43)}`)).status === 403);
check("a file link that ran out is refused", (await fetch(`${BASE}/m/${skyPhoto}?e=${Date.now() - 1000}&s=${"x".repeat(43)}`)).status === 403);
/* ---------- Mastodon end to end, against a pretend Mastodon server on this laptop ---------- */
const MAS = { statuses: [], files: 0, apps: 0 };
const mas = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks), u = new URL(req.url, "http://localhost");
  const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  const authed = req.headers.authorization === "Bearer mas-token";
  if (u.pathname === "/api/v1/apps") { MAS.apps++; return send(200, { client_id: "mid", client_secret: "msec" }); }
  if (u.pathname === "/oauth/token") { const f = new URLSearchParams(raw.toString()); return f.get("code") === "good" && f.get("client_secret") === "msec" && f.get("code_verifier") ? send(200, { access_token: "mas-token", scope: "read:accounts write:media write:statuses" }) : send(401, { error: "invalid_grant" }); }
  if (!authed) return send(401, { error: "The access token is invalid" });
  if (u.pathname === "/api/v1/accounts/verify_credentials") return send(200, { id: "77", username: "smoke", display_name: "Smoke Mastodon", avatar: "" });
  if (u.pathname === "/api/v2/media") { MAS.files++; return send(200, { id: "f" + MAS.files }); }
  if (u.pathname === "/api/v1/statuses") {
    const b = JSON.parse(raw.toString());
    if (/#refuse\b/.test(b.status)) return send(422, { error: "Validation failed: pretend refusal" });
    MAS.statuses.push(b);
    return send(200, { id: "s" + MAS.statuses.length, url: `http://localhost:8792/@smoke/s${MAS.statuses.length}` });
  }
  return send(404, { error: "nope" });
});
await new Promise((ok) => mas.listen(8792, ok));
const mp = (await E.call("/api/providers")).data.providers.find((x) => x.id === "mastodon");
check("Mastodon is open and asks for the server first", mp?.ready && (await E.call("/api/channels/connect", "POST", { provider: "mastodon" })).data.instance === "mastodon");
check("Mastodon: a site that is not a server is refused", (await E.call("/api/channels/connect", "POST", { provider: "mastodon", instance: "http://evil.example" })).data.error === "masto_server");
r = await E.call("/api/channels/connect", "POST", { provider: "mastodon", instance: "http://localhost:8792" });
const mu = new URL(r.data.url ?? "http://x");
check("Mastodon: login page URL points at the person's server with SudoHook's registered app", mu.origin === "http://localhost:8792" && mu.searchParams.get("client_id") === "mid" && MAS.apps <= 1, r.data.url);
let back = await E.call(`/connect/callback?state=${mu.searchParams.get("state")}&code=good`);
check("Mastodon: coming back from the server adds the channel", new URL(back.headers.get("location"), BASE).searchParams.get("added") === "1", back.headers.get("location"));
const masCh = (await E.call("/api/channels")).data.channels.find((c) => c.provider === "mastodon");
check("Mastodon: channel has name, user@server handle and 3 posting times", masCh?.name === "Smoke Mastodon" && masCh.handle === "smoke@localhost:8792" && masCh.times.length === 3);
check("Mastodon: no token in the channel list", !/mas-token/.test(JSON.stringify((await E.call("/api/channels")).data)));
const masNow = async (body) => {
  const res = await E.call("/api/posts", "POST", { action: "now", channels: [masCh.id], ...body });
  for (let i = 0; i < 10; i++) { await sleep(700); const x = (await E.call("/api/posts")).data.posts.find((y) => y.id === res.data.ids?.[0]); if (x && x.status !== "scheduled" && x.status !== "sending") return x; }
  return (await E.call("/api/posts")).data.posts.find((y) => y.id === res.data.ids?.[0]) ?? res.data;
};
p = await masNow({ text: `Hello Mastodon ${RUN}`, media: [skyPhoto] });
check("Mastodon: share now publishes (photo + text) and keeps the link", p?.status === "published" && p.external_url?.endsWith("/@smoke/s1") && MAS.files === 1 && MAS.statuses[0]?.media_ids?.[0] === "f1", JSON.stringify(p && { s: p.status, e: p.error }));
p = await masNow({ text: "this one #refuse" });
check("Mastodon: a refused post is failed with the server's reason", p?.status === "failed" && /pretend refusal/.test(p.error ?? ""), JSON.stringify(p && { s: p.status, e: p.error }));
r = await E.call(`/api/channels/${masCh.id}/refresh`, "POST", {});
check("Mastodon: refresh goes back through the server's login page", new URL(r.data.url ?? "http://x").origin === "http://localhost:8792" && MAS.apps <= 1, JSON.stringify(r.data));
mas.close();

/* ---------- Discord end to end: connect, share now, edit, against a pretend webhook ---------- */
const DIS = { seen: [] };
const dis = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  DIS.seen.push({ method: req.method, path: new URL(req.url, "http://localhost").pathname });
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(req.method === "GET" ? { id: "1", name: "Smoke Discord", channel_id: "2", guild_id: "3" } : { id: "9", channel_id: "2" }));
});
await new Promise((ok) => dis.listen(8793, ok));
r = await E.call("/api/channels/connect-password", "POST", { provider: "discord", password: "http://localhost:8793/api/webhooks/1/secret-hook" });
const disCh = (await E.call("/api/channels")).data.channels.find((c) => c.provider === "discord");
check("Discord: the webhook address alone connects the channel", r.data.added === 1 && disCh?.name === "Smoke Discord" && disCh.times.length > 0, JSON.stringify(r.data));
check("Discord: the webhook address never comes back to the browser", !/secret-hook/.test(JSON.stringify((await E.call("/api/channels")).data)));
let dp = await E.call("/api/posts", "POST", { action: "now", channels: [disCh.id], text: `Hello Discord ${RUN}`, media: [skyPhoto] });
const disId = dp.data.ids?.[0];
for (let i = 0; i < 10; i++) { await sleep(700); dp = (await E.call("/api/posts")).data.posts.find((x) => x.id === disId); if (dp && !["scheduled", "sending"].includes(dp.status)) break; }
check("Discord: share now publishes and keeps the message link", dp?.status === "published" && dp.external_url === "https://discord.com/channels/3/2/9", JSON.stringify(dp && { s: dp.status, e: dp.error }));
check("Discord: the published message can be edited", (await E.call(`/api/posts/${disId}/edit-published`, "POST", { text: "changed" })).status === 200 && DIS.seen.some((x) => x.method === "PATCH" && x.path.endsWith("/messages/9")));
dis.close();

sky.close();

/* ---------- my data ---------- */
const exp = await A.call("/api/me/export");
const expText = JSON.stringify(exp.data);
check("export my data (no network logins inside)", exp.status === 200 && expText.includes("Ann Owner") && !/"token"|verifier|"pass"/i.test(expText));
check("delete account needs the password", (await B.call("/api/me/delete", "POST", { password: "nope", confirm: "DELETE" })).data.error === "password_wrong");
check("delete account needs the word DELETE", (await B.call("/api/me/delete", "POST", { password: PASS, confirm: "yes" })).data.error === "confirm_word");
for (const [cl, pw] of [[B, PASS], [D, "new-pastry-owl-77"], [E, PASS], [A, PASS]]) await cl.call("/api/me/delete", "POST", { password: pw, confirm: "DELETE" });
check("accounts deleted", (await A.call("/api/me")).status === 401 && (await A.call("/api/auth/login", "POST", { email: email("ann"), password: PASS })).status === 401);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
