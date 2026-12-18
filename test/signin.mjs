// "Continue with Mastodon" end to end, against the app on this laptop (npm run dev) and a pretend Mastodon server.
import { createServer } from "node:http";
const BASE = process.env.BASE ?? "http://localhost:8787";
const RUN = Date.now().toString(36);
let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };

let who = { id: "1", username: "ana", display_name: "Ana Test" };
const fake = createServer((req, res) => {
  const send = (o) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  if (req.url === "/api/v1/apps") return send({ client_id: "cid", client_secret: "sec" });
  if (req.url === "/oauth/token") return send({ access_token: "tok" });
  if (req.url === "/api/v1/accounts/verify_credentials") return send(who);
  res.writeHead(404); res.end();
});
await new Promise((r) => fake.listen(0, "127.0.0.1", r));
const SERVER = `127.0.0.1:${fake.address().port}`;

function client() {
  const jar = {};
  return async (path, method = "GET", body) => {
    const h = { Origin: BASE, Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") };
    if (body) h["Content-Type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers: h, body: body && JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) jar[k] = v; else delete jar[k]; }
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, data: type.includes("json") ? await res.json() : await res.text(), to: res.headers.get("location") ?? "" };
  };
}
const start = async (c, invite) => {
  const r = await c("/api/auth/social", "POST", { provider: "mastodon", instance: SERVER, lang: "en", timezone: "Europe/Paris", invite });
  return new URL(r.data.url).searchParams;
};
const comeBack = (c, q) => c(`/auth/callback/mastodon?code=abc&state=${q.get("state")}`);
const codeFor = async (c, email) => (await c(`/api/dev/last-email?to=${encodeURIComponent(email)}`)).data.email?.subject.match(/\d{6}/)?.[0];
const email = (n) => `${n}.${RUN}@example.com`;
const PASS = "pastry-owl-42";

try {
  const A = client();
  check("Mastodon is offered", (await A("/api/auth/social")).data.providers.includes("mastodon"));
  who = { ...who, id: `a${RUN}` };
  let q = await start(A);
  check("goes to the server's page, read-only", q.get("scope") === "read:accounts" && q.get("code_challenge_method") === "S256");
  check("a callback with someone else's state is refused", (await A("/auth/callback/mastodon?code=abc&state=nope")).to === "/login?error=state");
  check("another browser can't finish it", (await comeBack(client(), q)).to === "/login?error=state");
  check("comes back to ask for the email", (await comeBack(A, q)).to === "/welcome");
  check("not logged in before the email is proven", (await A("/api/me")).status === 401);
  check("asks for the email", (await A("/api/auth/flow")).data.step === "email");
  check("bad email refused", (await A("/api/auth/flow/email", "POST", { email: "nope" })).data.error === "email_bad");
  await A("/api/auth/flow/email", "POST", { email: email("ana") });
  const code = await codeFor(A, email("ana"));
  check("a 6-digit code is emailed", /^\d{6}$/.test(code ?? ""));
  check("wrong code refused", (await A("/api/auth/flow/code", "POST", { code: code === "000000" ? "111111" : "000000" })).data.error === "code_wrong");
  let r = await A("/api/auth/flow/code", "POST", { code });
  check("right code makes the account and offers the channel", r.data.next?.startsWith("/calendar?welcome=mastodon&server="), JSON.stringify(r.data));
  let me = (await A("/api/me")).data;
  check("account has its email and no password", me.user?.email === email("ana") && me.user.has_password === false && me.role === "owner");

  const B = client();
  q = await start(B);
  check("next time: straight in, no code", (await comeBack(B, q)).to === "/calendar" && (await B("/api/me")).data.user.email === email("ana"));
  check("can set a first password", (await B("/api/me/password", "POST", { next: PASS })).status === 200 && (await client()("/api/auth/login", "POST", { email: email("ana"), password: PASS })).status === 200);

  // An account made with a password, never confirmed: linking asks the password once.
  const O = client(), C = client();
  await O("/api/auth/signup", "POST", { name: "Old", email: email("old"), password: PASS });
  who = { id: `b${RUN}`, username: "old", display_name: "Old" };
  q = await start(C); await comeBack(C, q);
  await C("/api/auth/flow/email", "POST", { email: email("old") });
  r = await C("/api/auth/flow/code", "POST", { code: await codeFor(C, email("old")) });
  check("existing unconfirmed account: asks its password", r.data.step === "password" && (await C("/api/me")).status === 401);
  check("wrong password refused", (await C("/api/auth/flow/password", "POST", { password: "nope-nope-1" })).data.error === "password_wrong");
  check("right password links and logs in", (await C("/api/auth/flow/password", "POST", { password: PASS })).data.done === true && (await C("/api/me")).data.user.email === email("old"));

  const D = client();
  who = { id: `c${RUN}`, username: "dee", display_name: "Dee" };
  q = await start(D); await comeBack(D, q);
  await D("/api/auth/flow/email", "POST", { email: email("dee") });
  const good = await codeFor(D, email("dee"));
  for (let i = 0; i < 5; i++) await D("/api/auth/flow/code", "POST", { code: good === "000000" ? "111111" : "000000" });
  check("after 5 wrong codes even the right one is refused", (await D("/api/auth/flow/code", "POST", { code: good })).data.error === "code_old");

  // "Continue with email": a code, no password, no network.
  const E = client(), addr = email("eve");
  check("email code is sent", (await E("/api/auth/email", "POST", { email: addr, lang: "en" })).data.ok === true && (await E("/api/auth/flow")).data.step === "code");
  r = await E("/api/auth/flow/code", "POST", { code: await codeFor(E, addr) });
  check("the code makes the account and logs in", r.data.next === "/calendar" && (await E("/api/me")).data.user.email === addr, JSON.stringify(r.data));
  const F = client();
  await F("/api/auth/email", "POST", { email: addr });
  await F("/api/auth/flow/code", "POST", { code: await codeFor(F, addr) });
  check("next time the code alone logs in", (await F("/api/me")).data.user.email === addr);
  await E("/api/me/delete", "POST", { confirm: "DELETE" });

  for (const c of [B, C]) await c("/api/me/delete", "POST", { password: PASS, confirm: "DELETE" });
  check("test accounts deleted", (await B("/api/me")).status === 401 && (await C("/api/me")).status === 401);
} finally { fake.close(); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
