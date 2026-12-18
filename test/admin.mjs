// The owner's control room, on the laptop (npm run dev, test mode): it answers only on 127.0.0.1, never on the
// clients' address, and its actions really act (suspend, plans, banner, networks). Online, Cloudflare Access and the
// signed-pass check guard it too (checked separately, see admin-auth.ts).
const BASE = process.env.BASE ?? "http://localhost:8787";
const ROOM = BASE.replace("localhost", "127.0.0.1");
const RUN = Date.now().toString(36);
let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };

function client(base) {
  let cookie = "";
  const call = async (path, method = "GET", body, headers = {}) => {
    const h = { Origin: base, ...headers };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined) h["Content-Type"] ??= "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie?.() ?? []) if (c.startsWith("sh_session=")) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, data: type.includes("json") ? await res.json() : await res.text(), headers: res.headers };
  };
  return { call };
}
const room = client(ROOM);
const PASS = "pastry-owl-42";

/* ---------- where it exists ---------- */
for (const p of ["/admin", "/admin/", "/admin/admin.js", "/admin/admin.css", "/admin/index.html"]) check(`not on the clients' address: ${p}`, (await fetch(BASE + p)).status === 404);
check("client API has no admin routes", (await fetch(BASE + "/api/overview")).status !== 200);
const page = await fetch(ROOM + "/");
check("room page on its own address", page.ok && (await page.text()).includes("Control room"));
check("room is never cached nor indexed", page.headers.get("cache-control") === "no-store" && /noindex/.test(page.headers.get("x-robots-tag") ?? ""));
check("room serves no client page", !(await (await fetch(ROOM + "/calendar")).text()).includes('id="shell"'));
check("room has no client API", (await room.call("/api/channels")).status === 404);
check("write from another site refused", (await room.call("/api/settings/banner", "POST", { text: "x" }, { Origin: "https://evil.example" })).status === 403);
check("write without a JSON body refused", (await room.call("/api/settings/banner", "POST", "text=x", { "Content-Type": "application/x-www-form-urlencoded" })).status === 415);

/* ---------- what it shows ---------- */
const o = (await room.call("/api/overview")).data;
check("overview has the numbers", typeof o.users === "number" && o.signups?.length === 30 && o.plans?.free);
const ann = client(BASE);
const email = `ann.${RUN}@example.com`;
check("a client signs up", (await ann.call("/api/auth/signup", "POST", { name: "Ann Admin", email, password: PASS })).status < 300);
const people = (await room.call("/api/people")).data.people;
const me = people.find((p) => p.email === email);
check("the new person is listed", !!me && me.methods.includes("password"));
check("no password fingerprint anywhere", !JSON.stringify(people).includes("pbkdf2"));
const detail = (await room.call(`/api/people/${me.id}`)).data;
check("detail: workspace and session", detail.workspaces.length === 1 && detail.sessions.length >= 1);
const wsId = detail.workspaces[0].id;
for (const p of ["/api/workspaces", `/api/workspaces/${wsId}`, "/api/networks", "/api/posts", "/api/studio", "/api/health", "/api/settings", "/api/log"]) {
  const r = await room.call(p);
  check(`${p} answers`, r.status === 200, r.status);
  check(`${p} shows no secret`, !/pbkdf2|"token"|"refresh"|key_enc|access_hash|refresh_hash/.test(JSON.stringify(r.data)));
}

/* ---------- actions ---------- */
check("gift Team for a month", (await room.call(`/api/workspaces/${wsId}/plan`, "POST", { plan: "team", until: Date.now() + 30 * 864e5 })).status === 200);
const ws = (await room.call(`/api/workspaces/${wsId}`)).data.workspace;
check("plan is Team, back to Free later", ws.plan === "team" && ws.next_plan === "free" && ws.period_end > Date.now());
check("the client sees Team", (await ann.call("/api/me")).data.plan?.id === "team");
check("plan history recorded", (await room.call(`/api/workspaces/${wsId}`)).data.planEvents[0]?.source === "admin");

check("banner set", (await room.call("/api/settings/banner", "POST", { text: `Hello ${RUN}`, kind: "warn" })).status === 200);
await new Promise((r) => setTimeout(r, 50));
const site = (await ann.call("/api/me")).data.site;
check("clients get the banner", site?.banner?.text === `Hello ${RUN}` && site.banner.kind === "warn", JSON.stringify(site));
await room.call("/api/settings/banner", "POST", { text: "" });

check("practice network switched off", (await room.call("/api/settings/network", "POST", { id: "practice", off: true })).status === 200);
check("connecting it is refused", (await ann.call("/api/channels/connect", "POST", { provider: "practice" })).data.error === "network_off");
await room.call("/api/settings/network", "POST", { id: "practice", off: false });
check("and works again once on", (await ann.call("/api/channels/connect", "POST", { provider: "practice" })).data.error !== "network_off");

check("suspend", (await room.call(`/api/people/${me.id}/suspend`, "POST", { on: true })).status === 200);
check("suspended: logged out", (await ann.call("/api/me")).status === 401);
check("suspended: cannot log in", (await ann.call("/api/auth/login", "POST", { email, password: PASS })).data.error === "suspended");
check("restore", (await room.call(`/api/people/${me.id}/suspend`, "POST", { on: false })).status === 200);
check("restored: can log in", (await ann.call("/api/auth/login", "POST", { email, password: PASS })).status === 200);

check("delete needs the exact email", (await room.call(`/api/people/${me.id}/delete`, "POST", { confirm: "nope" })).data.error === "confirm_email");
check("delete", (await room.call(`/api/people/${me.id}/delete`, "POST", { confirm: email })).status === 200);
check("deleted: gone with their workspace", (await room.call(`/api/people/${me.id}`)).status === 404 && (await room.call(`/api/workspaces/${wsId}`)).status === 404);
const log = (await room.call("/api/log")).data.log.map((e) => e.action);
check("every action is in the log", ["plan", "banner", "network", "suspend", "restore", "delete_user"].every((a) => log.includes(a)), log.join(","));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
