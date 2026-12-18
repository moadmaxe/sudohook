// SudoHook Studio against the app running on this laptop (npm run dev, test mode): every card state, and every refusal
// (wrong plan, wrong person, lost connection, bad file, too big, quota used up), through the page's routes and the AI's tools.
import { createHash, randomBytes } from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:8787";
const RUN = Date.now().toString(36);
let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };
const b64 = (b) => b.toString("base64url");
const j = (x) => JSON.stringify(x);
const MB = 1048576;
const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

function client() {
  let cookie = "";
  const call = async (path, method = "GET", body, headers = {}) => {
    const h = { Origin: BASE, ...headers };
    if (cookie) h.Cookie = cookie;
    let payload = body;
    if (body !== undefined && typeof body !== "string" && !(body instanceof URLSearchParams) && !(body instanceof Uint8Array)) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: "manual" });
    for (const c of res.headers.getSetCookie?.() ?? []) if (c.startsWith("sh_session=")) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, data: type.includes("json") ? await res.json() : await res.arrayBuffer(), headers: res.headers };
  };
  return { call };
}
const person = async (name) => {
  const c = client(), email = `st-${name}.${RUN}@example.com`;
  const r = await c.call("/api/auth/signup", "POST", { name, email, password: "pastry-owl-42", lang: "en", timezone: "Europe/Paris" });
  if (!r.data.ok) throw new Error("signup " + j(r.data));
  return { ...c, email, ws: (await c.call("/api/me")).data.workspace.id };
};
async function channelsFor(who, accounts) {
  const c = await who.call("/api/channels/connect", "POST", { provider: "practice" });
  const u = new URL(c.data.url);
  const f = new URLSearchParams({ decision: "allow", redirect_uri: u.searchParams.get("redirect_uri"), state: u.searchParams.get("state"), code_challenge: u.searchParams.get("code_challenge") });
  for (const a of accounts) f.append("account", a);
  const b = await who.call("/practice/authorize", "POST", f, { "Content-Type": "application/x-www-form-urlencoded" });
  const cb = new URL(b.headers.get("location"));
  await who.call(cb.pathname + cb.search);
  return (await who.call("/api/channels")).data.channels.map((x) => x.id);
}

/* ---------- an AI app: signs in, then calls the tools ---------- */
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
async function connect(who, { workspace = who.ws, write = true, name = "Claude" } = {}) {
  const reg = await (await fetch(`${BASE}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: j({ client_name: name, redirect_uris: [REDIRECT] }) })).json();
  const verifier = b64(randomBytes(32)), challenge = b64(createHash("sha256").update(verifier).digest());
  const q = "?" + new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", scope: write ? "read write" : "read" });
  const a = await who.call("/api/ai/authorize", "POST", { query: q, workspace, write, allow: true });
  const t = await (await fetch(`${BASE}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: new URL(a.data.redirect).searchParams.get("code"), client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier }) })).json();
  let n = 0;
  const rpc = async (method, params) => (await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t.access_token}` }, body: j({ jsonrpc: "2.0", id: ++n, method, params }) })).json().catch(() => null);
  const tool = async (name, args = {}) => {
    const x = await rpc("tools/call", { name, arguments: args });
    const text = x?.result?.content?.[0]?.text ?? "";
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { error: x?.result?.isError ? text : x?.result ? undefined : x?.error?.message ?? String(x?.error ?? "no answer"), data, text };
  };
  return { rpc, tool, token: t.access_token };
}

/** The first bytes of an MP4, then filler: enough for SudoHook's "is it really a video" check. */
function mp4(size = 4000) {
  const b = Buffer.alloc(size);
  b.writeUInt32BE(24, 0); b.write("ftypisom", 4); randomBytes(Math.min(64, size - 32)).copy(b, 32);
  return b;
}
const put = (url, bytes) => fetch(url, { method: "PUT", body: bytes }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
/** The whole way a file takes: ask for the address, send it, finish. */
async function send(ai, bytes, { type = "video/mp4", width = 1080, height = 1920, seconds = 12 } = {}) {
  const s = await ai.tool("start_upload", { name: "v.mp4", type, size: bytes.length });
  if (!s.data) return s;
  let at = 0;
  for (const p of s.data.parts) { const r = await put(p.url, bytes.subarray(at, at + p.bytes)); at += p.bytes; if (r.status !== 200) return { error: j(r.data) }; }
  return ai.tool("finish_upload", { upload_id: s.data.upload_id, width, height, seconds });
}

const ann = await person("ann"), bob = await person("bob");
const [c1, c2] = await channelsFor(ann, ["pr_fern", "pr_north"]);
const [b1] = await channelsFor(bob, ["pr_fern"]);
const base = { idea: "Three funny bakery scenes", format: "vertical", count: 2, seconds: 30, start: day(1), end: day(7), time: "18:00", channels: [c1, c2], language: "fr" };
const order = (who, extra = {}) => who.call("/api/studio/orders", "POST", { ...base, ...extra });
const studio = async (who) => (await who.call("/api/studio")).data;
const videos = async (who, orderId) => (await studio(who)).orders.find((o) => o.id === orderId)?.videos ?? [];
const detail = async (who, id) => (await who.call(`/api/studio/videos/${id}`)).data;
const note = (who, id, text, extra = {}) => who.call(`/api/studio/videos/${id}/notes`, "POST", { text, ...extra });
const approve = (who, id, extra) => who.call(`/api/studio/videos/${id}/approve`, "POST", extra);
const act = (who, id, what, body = {}) => who.call(`/api/studio/videos/${id}/${what}`, "POST", body);

/* ---------- ordering on the Free plan ---------- */
let d = await studio(ann);
check("the Studio says what the Free plan allows", d.usage.videos.max === 4 && d.usage.storage.max === 200 * MB && d.canAuto === false && d.voice.connected === false && d.aiConnected === false, j(d));
check("nobody without a login", (await client().call("/api/studio")).status === 401);
const lib = await fetch(BASE + "/library.js");
check("the library is served, and the browser may play the makers' videos", lib.ok && /SH_LIB/.test(await lib.text()) && /media-src[^;]*stream\.mux\.com/.test((await fetch(BASE + "/studio/library")).headers.get("content-security-policy") ?? ""));
for (const [name, extra, code] of [["no idea", { idea: " " }, "studio_idea"], ["zero videos", { count: 0 }, "studio_count"], ["21 videos", { count: 21 }, "studio_count"], ["a past date", { start: day(-3) }, "studio_dates"],
  ["end before start", { end: day(0) }, "studio_dates"], ["an impossible date", { start: "2027-02-30" }, "studio_dates"], ["no channel", { channels: [] }, "channel_needed"], ["someone else's channel", { channels: [b1] }, "not_found"],
  ["auto on Free", { auto: true }, "studio_auto_plan"], ["more than the month allows", { count: 5 }, "studio_quota"], ["a voice never heard", { voice_id: "testvoiceAAAA1111" }, "voice_not_confirmed"]]) {
  const r = await order(ann, extra);
  check(`order refused: ${name}`, r.data.error === code, j(r.data));
}
await import("../public/library.js");
const community = globalThis.SH_LIB.ITEMS.filter((i) => i.by === "gh");
const csp = (await fetch(BASE + "/studio/library")).headers.get("content-security-policy") ?? "";
const allowed = (csp.match(/media-src([^;]*)/)?.[1] ?? "").split(/\s+/);
check("every community style has an open licence, its repository page and a warning for the AI", community.length > 0 && community.every((i) => /^(MIT|Apache|AGPL|GPL)/.test(i.lic) && i.page === "https://github.com/" + i.ref && /third party/.test(globalThis.SH_LIB.MAKERS.gh.how(i.ref, i))));
check("and the browser is allowed to play every clip in the library", globalThis.SH_LIB.ITEMS.every((i) => !i.video || i.kind === "gif" || i.kind === "webp" || allowed.some((h) => h === new URL(i.video).origin || (h.startsWith("https://*.") && new URL(i.video).hostname.endsWith(h.slice(9))))));
check("a style that is not in the library is refused", (await order(ann, { style: "nope" })).data.error === "studio_style");
let r = await order(ann, { style: "hf-flowchart" });
check("an order of two videos", r.status === 201, j(r.data));
const O1 = r.data.id;
let [v1, v2] = await videos(ann, O1);
check("two cards to make, spread over the dates, no approval skipped", v1.state === "todo" && v2.state === "todo" && v2.planned_at > v1.planned_at && (await studio(ann)).orders[0].auto === false);
r = await order(ann, { count: 3 });
check("the month's count: only two left", r.data.error === "studio_quota" && r.data.vars.left === 2, j(r.data));
check("another person sees none of it", (await studio(bob)).orders.length === 0 && (await bob.call(`/api/studio/videos/${v1.id}`)).status === 404 && (await bob.call(`/api/studio/orders/${O1}`, "DELETE")).status === 404);
check("no notes before there is a draft", (await note(ann, v1.id, "hello")).data.error === "studio_no_draft");

/* ---------- the AI takes the job ---------- */
const ai = await connect(ann);
const reader = await connect(ann, { write: false, name: "Reader" });
let list = (await ai.rpc("tools/list", {})).result.tools.map((t) => t.name);
check("the AI has the Studio tools, none that approves", ["get_next_job", "start_upload", "finish_upload", "submit_draft", "read_notes", "release_job", "make_voice_audio", "schedule_video", "list_orders"].every((n) => list.includes(n)) && !list.some((n) => /approve/.test(n)), j(list));
list = (await reader.rpc("tools/list", {})).result.tools.map((t) => t.name);
check("a read-only AI can look, not work", list.includes("list_orders") && !list.includes("get_next_job") && !list.includes("start_upload"), j(list));
let x = await ai.tool("get_next_job");
check("the job carries the order", x.data?.video_id === v1.id && x.data.idea === base.idea && /1080x1920/.test(x.data.size) && x.data.language === "fr" && x.data.channels.length === 2 && x.data.videos_still_waiting === 1, x.text);
check("and the style picked, with how to make it and its official page", x.data?.style?.made_by === "HyperFrames" && /hyperframes add flowchart/.test(x.data.style.how) && x.data.style.official_page.startsWith("https://hyperframes.heygen.com/") && x.data.answers.style === "hf-flowchart", x.text);
check("asking again gives the same job back (lost connection)", (await ai.tool("get_next_job")).data?.video_id === v1.id);
check("the card says in progress", (await videos(ann, O1))[0].state === "working");

/* ---------- sending the file ---------- */
x = await ai.tool("start_upload", { name: "x.pdf", type: "application/pdf", size: 100 });
check("bad file type refused", /MP4/.test(x.error ?? ""), x.text);
x = await ai.tool("start_upload", { name: "x.mp4", type: "video/mp4", size: 0 });
check("an empty file is refused", !!x.error, x.text);
x = await ai.tool("start_upload", { name: "x.mp4", type: "video/mp4", size: 101 * MB });
check("too big for the plan", /100 MB/.test(x.error ?? ""), x.text);
x = await ai.tool("start_upload", { name: "v.mp4", type: "video/mp4", size: 4000 });
const tk = x.data;
check("a short-lived address for one file", tk.parts.length === 1 && tk.parts[0].url.startsWith(`${BASE}/upload/`) && Date.parse(tk.expires_at) - Date.now() <= 2 * 3600_000, x.text);
check("the address refuses a wrong secret", (await put(tk.parts[0].url.replace(/t=.*/, "t=nope"), mp4())).status === 403);
check("and a file of another size", (await put(tk.parts[0].url, mp4(4001))).status === 400);
x = await ai.tool("finish_upload", { upload_id: tk.upload_id });
check("finishing before sending names the missing part", /part\(s\) 1/.test(x.error ?? ""), x.text);
await put(tk.parts[0].url, Buffer.alloc(4000, 1));
x = await ai.tool("finish_upload", { upload_id: tk.upload_id });
check("a file that isn't a video is thrown away", /isn't what its type says/.test(x.error ?? ""), x.text);
x = await send(ai, mp4());
const m1 = x.data?.media_id;
check("a real upload lands in the library", !!m1 && (await ann.call("/api/library")).data.media.some((m) => m.id === m1 && m.width === 1080), x.text);
const s2 = await ai.tool("start_upload", { name: "v.mp4", type: "video/mp4", size: 4000 });
await put(s2.data.parts[0].url, mp4());
await ai.tool("finish_upload", { upload_id: s2.data.upload_id });
x = await ai.tool("finish_upload", { upload_id: s2.data.upload_id });
check("finishing twice adds nothing", /Call start_upload again/.test(x.error ?? ""), x.text);
// Free has 200 MB: two unfinished files of 95 MB leave no room for a third.
await ai.tool("start_upload", { name: "a.mp4", type: "video/mp4", size: 95 * MB });
await ai.tool("start_upload", { name: "b.mp4", type: "video/mp4", size: 95 * MB });
x = await ai.tool("start_upload", { name: "c.mp4", type: "video/mp4", size: 95 * MB });
check("no room left: refused before anything is sent", /200 MB of file room is full/.test(x.error ?? ""), x.text);
for (let i = 0; i < 5; i++) await ai.tool("start_upload", { name: "s.mp4", type: "video/mp4", size: 10 });

/* ---------- the draft ---------- */
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: m1, title: "Oven" });
check("a draft needs a caption", /caption/.test(x.error ?? ""), x.text);
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: "nope", title: "Oven", caption: "Hot" });
check("an unknown file is refused", /doesn't exist/.test(x.error ?? ""), x.text);
const bobAi = await connect(bob);
const bobFile = (await send(bobAi, mp4())).data.media_id;
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: bobFile, title: "Oven", caption: "Hot" });
check("another workspace's file is refused", /doesn't exist/.test(x.error ?? ""), x.text);
x = await bobAi.tool("submit_draft", { video_id: v1.id, media_id: bobFile, title: "Oven", caption: "Hot" });
check("another workspace's AI can't touch the card", /Not found/.test(x.error ?? ""), x.text);
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: m1, title: "Oven", caption: "Hot bread" });
check("version 1 arrives as a draft, not scheduled", x.data?.version === 1 && x.data.state === "draft" && x.data.scheduled === false && (await ann.call("/api/posts")).data.posts.length === 0, x.text);
check("the person is told", (await ann.call("/api/notifications")).data.notifications.some((n) => n.kind === "draft_ready" && n.link === `/studio/v/${v1.id}`));
x = await ai.tool("create_post", { channel_ids: [c1], text: "sneak", when: "schedule", publish_at: "2027-05-01T10:00", media_ids: [m1] });
check("free: the AI can't schedule it by the posts door either", !!x.error, x.text);
x = await ai.tool("schedule_video", { video_id: v1.id });
check("free: nor with schedule_video", /Free plan/.test(x.error ?? ""), x.text);
check("the library refuses to delete a draft's file", (await ann.call(`/api/library/${m1}`, "DELETE")).data.error === "file_in_studio");

/* ---------- notes and a new version ---------- */
check("an empty note is refused", (await note(ann, v1.id, "  ")).data.error === "text_needed");
r = await note(ann, v1.id, "The text is too small here", { at: 3.5, version: 1 });
check("a note at a second asks for changes", r.status === 201 && (await videos(ann, O1))[0].state === "changes" && (await videos(ann, O1))[0].notes === 1, j(r.data));
r = await note(ann, v1.id, "throwaway");
await ann.call(`/api/studio/notes/${r.data.id}`, "DELETE");
check("a note can be taken back", (await detail(ann, v1.id)).notes.length === 1);
x = await ai.tool("get_next_job");
check("the AI gets changes before new videos, with the second and the old file", x.data?.video_id === v1.id && x.data.notes[0].at_seconds === 3.5 && x.data.previous_version?.version === 1 && x.data.previous_version.download_url.includes("/m/"), x.text);
check("the old version downloads with the link alone", (await fetch(x.data.previous_version.download_url)).status === 200);
await note(ann, v1.id, "Also a warmer colour");  // written while the AI works, never read by it
const m2 = (await send(ai, mp4())).data.media_id;
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: m1, title: "Oven", caption: "Hot bread" });
check("the same file again is not a new version", /already handed in/.test(x.error ?? ""), x.text);
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: m2, title: "Oven", caption: "Hot bread!", summary: "Bigger text" });
let v = await detail(ann, v1.id);
check("version 2: the read note is answered, the unread one still asks", x.data?.version === 2 && x.data.state === "changes" && v.notes.find((n) => n.at_seconds === 3.5).done_version === 2 && !v.notes.find((n) => /warmer/.test(n.text)).done_version, x.text);
check("old versions stay", v.versions.length === 2 && v.versions[1].media.id === m1 && (await ann.call(`/api/media/${m1}`)).status === 200);
x = await ai.tool("read_notes", { video_id: v1.id });
check("read_notes gives only what is open", x.data?.notes.length === 1 && /warmer/.test(x.data.notes[0].note), x.text);
await ai.tool("get_next_job");
const m3 = (await send(ai, mp4())).data.media_id;
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: m3, title: "Oven", caption: "Hot bread!!" });
check("version 3 answers the rest", x.data?.version === 3 && x.data.state === "draft", x.text);

/* ---------- approve, schedule, take off, publish ---------- */
check("approving an old version is refused", (await approve(ann, v1.id, { version: 2 })).data.error === "studio_newer");
check("a stranger can't approve", (await approve(bob, v1.id, { version: 3 })).status === 404);
check("scheduling before approval is refused", (await act(ann, v1.id, "schedule")).data.error === "studio_not_approved");
r = await approve(ann, v1.id, { version: 3 });
check("approved, nothing scheduled yet", r.data.ok && (await videos(ann, O1))[0].state === "approved" && (await ann.call("/api/posts")).data.posts.length === 0, j(r.data));
x = await ai.tool("submit_draft", { video_id: v1.id, media_id: (await send(ai, mp4())).data.media_id, title: "x", caption: "y" });
check("the AI can't replace an approved video", /approved or already scheduled/.test(x.error ?? ""), x.text);
check("a past time is refused", (await act(ann, v1.id, "schedule", { publishAt: Date.now() - 3600_000 })).data.error === "time_past");
r = await act(ann, v1.id, "schedule", { publishAt: Date.now() + 2 * 86400_000 });
let posts = (await ann.call("/api/posts")).data.posts;
check("scheduled: one post per channel with the approved file", r.data.ok && posts.length === 2 && posts.every((p) => p.status === "scheduled" && p.text === "Hot bread!!" && p.media.length === 1), j([r.data, posts.map((p) => p.status)]));
check("the card says scheduled", (await videos(ann, O1))[0].state === "scheduled");
check("scheduling twice is refused", (await act(ann, v1.id, "schedule")).data.error === "studio_already");
check("notes wait until it is off the calendar", (await note(ann, v1.id, "late")).data.error === "studio_unschedule_first");
check("deleting the order too", (await ann.call(`/api/studio/orders/${O1}`, "DELETE")).data.error === "studio_unschedule_first");
r = await act(ann, v1.id, "unschedule");
check("taken off: approved again, posts gone", r.data.ok && (await videos(ann, O1))[0].state === "approved" && (await ann.call("/api/posts")).data.posts.length === 0, j(r.data));
await act(ann, v1.id, "schedule", { publishAt: Date.now() + 86400_000 });
for (const p of (await ann.call("/api/posts")).data.posts) await ann.call(`/api/posts/${p.id}`, "DELETE");
check("deleted in the calendar: the card falls back to approved", (await videos(ann, O1))[0].state === "approved");
await act(ann, v1.id, "schedule", { publishAt: Date.now() + 1500 });
await new Promise((ok) => setTimeout(ok, 2500));
await ann.call("/api/posts"); // the laptop publishes what is due on a visit
await new Promise((ok) => setTimeout(ok, 1500));
check("published", (await videos(ann, O1))[0].state === "published", (await videos(ann, O1))[0].state);
check("a published video can't be taken off", ["studio_state", "already_published"].includes((await act(ann, v1.id, "unschedule")).data.error));

/* ---------- giving up, two AIs, lost connection, stopping ---------- */
x = await ai.tool("get_next_job");
check("next: the second video", x.data?.video_id === v2.id, x.text);
const other = await connect(ann, { name: "Claude Code" });
check("a second AI doesn't get a video someone is on", (await other.tool("get_next_job")).data?.job === null);
x = await other.tool("submit_draft", { video_id: v2.id, media_id: m3, title: "t", caption: "c" });
check("nor can it hand one in", /Another AI/.test(x.error ?? ""), x.text);
x = await ai.tool("release_job", { video_id: v2.id, reason: "No sound tool on this computer" });
v2 = (await videos(ann, O1))[1];
check("giving a job back says why", !x.error && v2.state === "todo" && /No sound tool/.test(v2.problem), j(v2));
await ai.tool("get_next_job");
r = await act(ann, v2.id, "reset");
check("'Put back to make' frees a quiet card", r.data.ok && (await videos(ann, O1))[1].state === "todo", j(r.data));
await ai.tool("get_next_job");
const conn = (await ann.call("/api/ai")).data.connections.filter((g) => g.name === "Claude");
for (const g of conn) await ann.call(`/api/ai/${g.id}`, "DELETE");
x = await ai.tool("get_next_job");
check("a disconnected AI gets nothing", !!x.error, x.text);
x = await other.tool("get_next_job");
check("and its job is free for another at once", x.data?.video_id === v2.id, x.text);
const s3 = await other.tool("start_upload", { name: "v.mp4", type: "video/mp4", size: 4000 });
const gone = (await ann.call("/api/ai")).data.connections.find((g) => g.name === "Claude Code");
await ann.call(`/api/ai/${gone.id}`, "DELETE");
check("a revoked AI's upload address dies with it", (await put(s3.data.parts[0].url, mp4())).status === 403);
r = await ann.call(`/api/studio/orders/${O1}/cancel`, "POST", {});
d = await studio(ann);
check("stop: the video not made goes away and gives its place back", r.data.ok && d.orders[0].videos.length === 1 && d.usage.videos.used === 1 && d.orders[0].status === "cancelled", j(d.orders[0]));
const after = await connect(ann);
check("a stopped order gives no job", (await after.tool("get_next_job")).data?.job === null);

/* ---------- roles ---------- */
const cat = await person("cat");
const link = (await ann.call("/api/team/invites", "POST", { email: cat.email, role: "contributor" })).data.link;
await cat.call(`/api/invites/${link.split("/").pop()}/accept`, "POST", {});
r = await order(ann, { count: 1 });
const O2 = r.data.id;
const [w1] = await videos(ann, O2);
await after.tool("get_next_job");
await after.tool("submit_draft", { video_id: w1.id, media_id: (await send(after, mp4())).data.media_id, title: "W", caption: "w" });
check("a contributor can't approve", (await approve(cat, w1.id, { version: 1 })).status === 403);
check("but can leave a note", (await note(cat, w1.id, "shorter please")).status === 201);
check("a contributor can't switch approval off", (await cat.call(`/api/studio/orders/${O2}`, "PATCH", { auto: true })).status === 403);
check("nor delete someone else's order", (await cat.call(`/api/studio/orders/${O2}`, "DELETE")).status === 403);
const catId = (await ann.call("/api/team")).data.members.find((m) => m.email === cat.email).id;
await ann.call(`/api/team/${catId}`, "PATCH", { channels: [c1] });
check("limited to one channel: an order on two is out of sight", (await studio(cat)).orders.length === 0 && (await cat.call(`/api/studio/videos/${w1.id}`)).status === 404);
const catAi = await connect(cat, { workspace: ann.ws });
check("and their AI gets no job from it", (await catAi.tool("get_next_job")).data?.job === null);

/* ---------- ElevenLabs ---------- */
const setKey = (who, key) => who.call("/api/studio/voice-key", "PUT", { key });
check("a contributor can't connect ElevenLabs", (await setKey(cat, "test_ok_0000000000000000")).status === 403);
for (const [key, code] of [["short", "voice_key_bad"], ["test_bad_0000000000000000", "voice_key_bad"], ["test_noperm_00000000000000", "voice_key_perms"], ["test_down_0000000000000000", "voice_down"]]) {
  r = await setKey(ann, key);
  check(`key refused: ${code}`, r.data.error === code, j(r.data));
}
check("nothing saved after a refusal", (await studio(ann)).voice.connected === false);
r = await setKey(ann, "test_ok_0000000000000000");
d = await studio(ann);
check("connected, and the key never comes back", r.data.ok && d.voice.connected && !j(d).includes("test_ok"), j(d.voice));
r = await ann.call("/api/studio/voices");
check("the voice list", r.data.voices.length === 3 && !j(r.data).includes("test_ok"), j(r.data));
const VOICE = r.data.voices[0].id;
check("confirming without listening is refused", (await ann.call("/api/studio/voice/confirm", "POST", { voice_id: VOICE, language: "fr" })).data.error === "voice_not_confirmed");
r = await ann.call("/api/studio/voice/sample", "POST", { voice_id: VOICE, language: "fr", name: "Camille" });
check("a sample to listen to", r.status === 200 && /audio/.test(r.headers.get("content-type")) && r.data.byteLength > 1000);
check("heard is not yet chosen", (await order(ann, { count: 1, voice_id: VOICE })).data.error === "voice_not_confirmed");
await ann.call("/api/studio/voice/confirm", "POST", { voice_id: VOICE, language: "fr" });
check("a voice confirmed in French doesn't pass for English", (await order(ann, { count: 1, voice_id: VOICE, language: "en" })).data.error === "voice_not_confirmed");
check("a gone voice says so", (await ann.call("/api/studio/voice/sample", "POST", { voice_id: "testvoiceGONE0000", language: "fr" })).data.error === "voice_gone");

await ann.call("/api/workspace/plan", "POST", { plan: "team" });
r = await order(ann, { count: 1, voice_id: VOICE, channels: [c1] });
check("an order with the confirmed voice", r.status === 201, j(r.data));
const O3 = r.data.id;
const [y1] = await videos(ann, O3);
x = await after.tool("make_voice_audio", { video_id: y1.id, text: "Bonjour" });
check("voice only for the video being made", /get_next_job/.test(x.error ?? ""), x.text);
let job = (await after.tool("get_next_job")).data;
while (job?.video_id && job.video_id !== y1.id) { await after.tool("release_job", { video_id: job.video_id, reason: "skip" }); await ann.call(`/api/studio/orders/${job.order_id}/cancel`, "POST", {}); job = (await after.tool("get_next_job")).data; }
check("the job names the voice", job?.video_id === y1.id && job.voice.name === "Camille", j(job));
x = await after.tool("make_voice_audio", { video_id: y1.id, text: "Bonjour à tous" });
let audio = x.data && (await fetch(x.data.download_url));
check("audio made with the person's voice, fetched by its link", audio?.status === 200 && /audio/.test(audio.headers.get("content-type")) && x.data.characters_used === 14, x.text);
check("the link needs its secret", (await fetch(x.data.download_url.replace(/t=.*/, "t=no"))).status === 403);
x = await after.tool("make_voice_audio", { video_id: y1.id, text: "a".repeat(2501) });
check("too long for one call", /characters of voice/.test(x.error ?? ""), x.text);
await after.tool("make_voice_audio", { video_id: y1.id, text: "a".repeat(2500) });
await after.tool("make_voice_audio", { video_id: y1.id, text: "a".repeat(2500) });
x = await after.tool("make_voice_audio", { video_id: y1.id, text: "a".repeat(2000) });
check("a video's voice budget runs out", /characters of voice/.test(x.error ?? ""), x.text);
await setKey(ann, "test_quota_000000000000000");
x = await after.tool("make_voice_audio", { video_id: y1.id, text: "Encore" });
check("ElevenLabs credits used up are said plainly", /credits are used up/.test(x.error ?? ""), x.text);
await ann.call("/api/studio/voice-key", "DELETE");
x = await after.tool("make_voice_audio", { video_id: y1.id, text: "Encore" });
check("disconnected: voice stops", /isn't connected/.test(x.error ?? ""), x.text);
check("and a new order can't use the old voice", (await order(ann, { count: 1, voice_id: VOICE })).data.error === "voice_not_confirmed");

/* ---------- a paid plan: big files, the approval switch ---------- */
const big = mp4(90 * MB + 1000);
x = await after.tool("start_upload", { name: "big.mp4", type: "video/mp4", size: big.length });
check("a big file is asked in parts of 20 MB", x.data?.parts.length === 5 && x.data.parts[0].bytes === 20 * MB && /split/.test(x.data.how), x.text);
x = await send(after, big);
check("sent in parts and put together", !!x.data?.media_id, x.text);
const bigId = x.data.media_id;
r = await ann.call(`/api/media/${bigId}`);
check("the file comes back whole", r.data.byteLength === big.length && Buffer.from(r.data).equals(big), String(r.data.byteLength));
const yId = (await send(after, mp4())).data.media_id;
x = await after.tool("submit_draft", { video_id: y1.id, media_id: yId, title: "Y", caption: "y" });
check("draft-only stays the rule on paid plans", x.data?.state === "draft" && x.data.scheduled === false, x.text);
x = await after.tool("create_post", { channel_ids: [c1], text: "sneak", when: "schedule", publish_at: "2027-05-01T10:00", media_ids: [yId] });
check("the AI can't schedule an unapproved draft by the posts door", /hasn't been approved/.test(x.error ?? ""), x.text);
x = await after.tool("create_post", { channel_ids: [c1], text: "a draft of it", media_ids: [yId] });
const sneaky = x.data?.created?.[0]?.id;
x = await after.tool("edit_post", { post_id: sneaky, when: "queue" });
check("nor by editing a draft post into the queue", /hasn't been approved/.test(x.error ?? ""), x.text);
x = await after.tool("schedule_video", { video_id: y1.id });
check("nor with schedule_video before approval", /Not approved/.test(x.error ?? ""), x.text);
await approve(ann, y1.id, { version: 1 });
x = await after.tool("schedule_video", { video_id: y1.id, publish_at: "2027-05-02T10:00" });
check("approved: the AI may put it on the calendar", x.data?.scheduled === y1.id, x.text);
const onCal = (await ann.call("/api/posts")).data.posts.find((p) => p.status === "scheduled");
x = await after.tool("edit_post", { post_id: onCal.id, media_ids: [(await send(after, mp4())).data.media_id] });
check("but not swap the approved file", /hasn't been approved/.test(x.error ?? ""), x.text);
x = await after.tool("edit_post", { post_id: onCal.id, text: "typo fixed" });
check("fixing its text stays possible", !x.error, x.text);

r = await order(ann, { count: 1, channels: [c1], auto: true });
const O4 = r.data.id;
const [z1] = await videos(ann, O4);
job = (await after.tool("get_next_job")).data;
while (job?.video_id && job.video_id !== z1.id) { await ann.call(`/api/studio/orders/${job.order_id}/cancel`, "POST", {}); job = (await after.tool("get_next_job")).data; }
x = await after.tool("submit_draft", { video_id: z1.id, media_id: (await send(after, mp4())).data.media_id, title: "Z", caption: "z" });
check("switched on for this order: the draft goes to the calendar", x.data?.scheduled === true && (await videos(ann, O4))[0].state === "scheduled", x.text);
await ann.call(`/api/studio/orders/${O4}`, "PATCH", { auto: false });
check("and can be switched off", (await studio(ann)).orders.find((o) => o.id === O4).auto === false);

/* ---------- deleting removes the files ---------- */
await act(ann, z1.id, "unschedule");
const zMedia = (await detail(ann, z1.id)).versions[0].media.id;
for (const p of (await ann.call("/api/posts")).data.posts.filter((p) => p.media.length)) await ann.call(`/api/posts/${p.id}`, "DELETE");
r = await ann.call(`/api/studio/orders/${O4}`, "DELETE");
check("delete an order: its files and cards are gone", r.data.ok && (await ann.call(`/api/media/${zMedia}`)).status === 404 && (await ann.call(`/api/studio/videos/${z1.id}`)).status === 404, j(r.data));

/* ---------- people leaving ---------- */
await setKey(ann, "test_ok_0000000000000000");
for (const who of [ann, bob, cat]) await who.call("/api/me/delete", "POST", { password: "pastry-owl-42", confirm: "DELETE" });
check("deleting the account cuts the AI", !!(await after.tool("list_orders")).error);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
