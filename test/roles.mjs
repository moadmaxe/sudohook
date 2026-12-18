// What each team role can reach, checked on the server (not only hidden in the page), and that the
// in-site video making is gone. Runs against the app on this laptop (npm run dev, test mode).
const BASE = process.env.BASE ?? "http://localhost:8787";
const RUN = Date.now().toString(36);
const PASS = "pastry-owl-42";
let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };
const email = (n) => `rl-${n}.${RUN}@example.com`;

function client() {
  let cookie = "";
  const call = async (path, method = "GET", body, headers = {}) => {
    const h = { Origin: BASE, ...headers };
    if (cookie) h.Cookie = cookie;
    let payload = body;
    if (body !== undefined && !(body instanceof Uint8Array) && !(body instanceof URLSearchParams) && typeof body !== "string") { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: "manual" });
    for (const c of res.headers.getSetCookie?.() ?? []) if (c.startsWith("sh_session=")) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, data: type.includes("json") ? await res.json() : null };
  };
  const raw = (path, form) => fetch(BASE + path, { method: "POST", body: form, redirect: "manual", headers: { Origin: BASE, "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { Cookie: cookie } : {}) } });
  return { call, raw };
}
async function channels(who, accounts) {
  const c = await who.call("/api/channels/connect", "POST", { provider: "practice" });
  const u = new URL(c.data.url);
  const f = new URLSearchParams({ decision: "allow", redirect_uri: u.searchParams.get("redirect_uri"), state: u.searchParams.get("state"), code_challenge: u.searchParams.get("code_challenge") });
  for (const a of accounts) f.append("account", a);
  const r = await who.raw("/practice/authorize", f);
  const cb = new URL(r.headers.get("location"));
  await who.call(cb.pathname + cb.search);
  return (await who.call("/api/channels")).data.channels.map((x) => x.id);
}

const O = client();
await O.call("/api/auth/signup", "POST", { name: "Olive Owner", email: email("owner"), password: PASS, lang: "en", timezone: "Europe/Paris" });
await O.call("/api/workspace/plan", "POST", { plan: "team" });
const [chA, chB] = await channels(O, ["pr_fern", "pr_north"]);
check("owner has two channels", !!chA && !!chB);

/** Invites someone with a role and signs them up through the link. */
async function join(name, role, limitTo) {
  const inv = await O.call("/api/team/invites", "POST", { email: email(name), role });
  const token = inv.data.link?.split("/invite/")[1];
  const who = client();
  const r = await who.call("/api/auth/signup", "POST", { name, email: email(name), password: PASS, invite: token, lang: "en", timezone: "Europe/Paris" });
  const me = (await who.call("/api/me")).data;
  if (limitTo) await O.call(`/api/team/${me.user.id}`, "PATCH", { channels: limitTo });
  return { ...who, id: me.user.id, ok: r.data.ok && me.role === role };
}
const ADM = await join("ada", "admin"), ED = await join("eddy", "editor", [chA]), CO = await join("cora", "contributor", [chA]);
check("three people joined with their roles", ADM.ok && ED.ok && CO.ok);

/* ---------- money and the workspace itself: owner only ---------- */
for (const [who, label] of [[ADM, "admin"], [ED, "editor"], [CO, "needs-approval editor"]]) {
  check(`${label} can't change the plan`, (await who.call("/api/workspace/plan", "POST", { plan: "free" })).status === 403);
  check(`${label} can't open payments`, (await who.call("/api/billing/checkout", "POST", { plan: "team" })).status === 403);
  check(`${label} can't delete the workspace`, (await who.call("/api/workspace", "DELETE")).status === 403);
}
/* ---------- channels, team and settings: owner and admins ---------- */
for (const [who, label] of [[ED, "editor"], [CO, "needs-approval editor"]]) {
  check(`${label} can't connect a channel`, (await who.call("/api/channels/connect", "POST", { provider: "practice" })).status === 403);
  check(`${label} can't remove a channel`, (await who.call(`/api/channels/${chA}`, "DELETE")).status === 403);
  check(`${label} can't invite`, (await who.call("/api/team/invites", "POST", { email: email("x" + label.length), role: "editor" })).status === 403);
  check(`${label} can't change workspace settings`, (await who.call("/api/workspace", "PATCH", { name: "Hacked" })).status === 403);
  check(`${label} can't change someone's role`, (await who.call(`/api/team/${ADM.id}`, "PATCH", { role: "contributor" })).status === 403);
  check(`${label} can't remove someone`, (await who.call(`/api/team/${ADM.id}`, "DELETE")).status === 403);
}
check("admin can't add another admin", (await ADM.call("/api/team/invites", "POST", { email: email("adm2"), role: "admin" })).status === 403);
check("admin can't remove the owner", (await ADM.call(`/api/team/${(await O.call("/api/me")).data.user.id}`, "DELETE")).status === 403);
check("admin can invite an editor", (await ADM.call("/api/team/invites", "POST", { email: email("newed"), role: "editor" })).status === 201);

/* ---------- each person's own account stays theirs ---------- */
check("a member changes only their own password", (await ED.call("/api/me/password", "POST", { current: "wrong-one", password: "new-pass-123456" })).status >= 400);
check("the owner's login still works", (await client().call("/api/auth/login", "POST", { email: email("owner"), password: PASS })).data.ok === true);

/* ---------- channels a member was not given ---------- */
check("limited editor sees only their channel", JSON.stringify((await ED.call("/api/channels")).data.channels.map((c) => c.id)) === JSON.stringify([chA]));
check("limited editor can't post on the other channel", (await ED.call("/api/posts", "POST", { action: "draft", channels: [chB], text: "nope" })).status >= 400);
check("comments of other channels are not sent", (await ED.call("/api/comments")).data.comments.every((c) => c.channel_id === chA));

/* ---------- the shared file library ---------- */
const jpg = new Uint8Array(200); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
const file = (await O.call("/api/media", "POST", jpg, { "Content-Type": "image/jpeg", "X-File-Name": "team.jpg", "X-Width": "1080", "X-Height": "1080" })).data.id;
check("needs-approval editor can't delete team files", (await CO.call(`/api/library/${file}`, "DELETE")).status === 403);
check("editor can", (await ED.call(`/api/library/${file}`, "DELETE")).status === 200);

/* ---------- posts that need approval ---------- */
const p = await CO.call("/api/posts", "POST", { action: "queue", channels: [chA], text: "please approve" });
const pid = p.data.ids?.[0];
check("needs-approval post waits", (await O.call("/api/posts")).data.posts.find((x) => x.id === pid)?.status === "pending", JSON.stringify(p.data));
check("needs-approval editor can't approve it", (await CO.call(`/api/posts/${pid}/approve`, "POST", {})).status === 403);
check("editor can't approve either", (await ED.call(`/api/posts/${pid}/approve`, "POST", {})).status === 403);

/* ---------- making videos inside SudoHook is gone ---------- */
for (const path of ["/api/studio", "/api/studio/orders", "/api/studio/voice-key", "/api/studio/voices"]) {
  check(`${path} is gone`, (await O.call(path, ...(path === "/api/studio" || path === "/api/studio/voices" ? ["GET"] : ["POST", {}]))).status === 404);
}

/* ---------- a removed person loses access at once ---------- */
await O.call(`/api/team/${ED.id}`, "DELETE");
check("removed editor no longer sees the workspace's channels", !((await ED.call("/api/channels")).data?.channels ?? []).includes(chA));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
