// Payments, checked offline: a pretend Stripe and a tiny pretend database.
import { build } from "esbuild";
import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "sh-bill-"));
const out = join(dir, "billing.mjs");
await build({ stdin: { contents: `import { Hono } from "hono"; import { billing } from "./src/worker/billing.ts";
  export * from "./src/worker/billing.ts"; export * from "./src/worker/plan.ts";
  export const app = (who) => { const a = new Hono(); a.use("*", async (c, next) => { const w = who(); c.set("ws", w.ws); c.set("role", w.role); c.set("user", { email: "a@b.c" }); await next(); }); a.route("/", billing); return a; };`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], outfile: out, logLevel: "error" });
const { stripeWebhook, cancelSubscription, app, applyDuePlans, applyLimits } = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let failed = 0, passed = 0;
const check = (name, ok) => { console.log(ok ? "PASS" : "FAIL", name); ok ? passed++ : failed++; };

// The real tables (all migrations) in memory, behind the few D1 calls the code uses.
const sql = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").sort()) sql.exec(readFileSync(join("migrations", f), "utf8"));
sql.exec("PRAGMA foreign_keys=OFF");
const stmt = (q, a = []) => {
  const run = (kind) => { const st = sql.prepare(q); const named = /\?\d/.test(q) ? [Object.fromEntries(a.map((v, i) => [`?${i + 1}`, v]))] : a; return st[kind](...named); };
  return { bind: (...b) => stmt(q, b), first: async () => run("get") ?? null, all: async () => ({ results: run("all") }), run: async () => ({ meta: { changes: run("run").changes } }) };
};
const DB = { prepare: (q) => stmt(q), batch: async (list) => { for (const x of list) await x.run(); } };
/** Inserts a row, filling the columns the test doesn't care about. */
const put = (table, row) => {
  for (const col of sql.prepare(`PRAGMA table_info(${table})`).all()) if (col.notnull && col.dflt_value === null && !(col.name in row)) row[col.name] = /INT/i.test(col.type) ? 0 : "x";
  const keys = Object.keys(row);
  sql.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...keys.map((k) => row[k]));
};
put("workspaces", { id: "w1", name: "W", plan: "free", owner_id: "u1" });
const ws = new Proxy({}, { get: (_, k) => sql.prepare("SELECT * FROM workspaces WHERE id='w1'").get()[k] });
const env = { DB, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" };

// A pretend Stripe with one subscription.
const calls = [];
const END = Math.floor(Date.now() / 1000) + 20 * 86400;
let refuse = false;
globalThis.fetch = async (url, init = {}) => {
  const params = Object.fromEntries(new URLSearchParams(init.body ?? ""));
  calls.push({ url: String(url), method: init.method, params });
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (String(url).includes("/products/")) return reply({ error: { message: "none" } }, 404);
  if (String(url).includes("create_preview")) return reply({ amount_due: 667 });
  if (String(url).includes("/subscriptions/")) return refuse && init.method === "POST" ? reply({ error: { message: "declined" } }, 402) : reply({ id: "sub_1", status: "active", current_period_end: END, items: { data: [{ id: "si_1" }] } });
  return reply({ id: "x", url: "https://stripe.test/pay" });
};
let role = "owner";
const api = app(() => ({ ws: sql.prepare("SELECT * FROM workspaces WHERE id='w1'").get(), role }));
const call = async (path, body) => { const r = await api.request(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, env); return { status: r.status, ...(await r.json()) }; };
const sent = () => calls.filter((c) => c.method === "POST" && c.url.includes("/subscriptions/")).at(-1)?.params;

const send = (type, object, { secret = "whsec_x", age = 0 } = {}) => {
  const body = JSON.stringify({ type, data: { object } }), t = Math.floor(Date.now() / 1000) - age;
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return stripeWebhook(env, new Request("https://x/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${t},v1=${v1}` }, body }));
};
const paid = { mode: "subscription", payment_status: "paid", customer: "cus_1", subscription: "sub_1", metadata: { ws: "w1", plan: "team" } };

check("a forged message changes nothing", (await send("checkout.session.completed", paid, { secret: "nope" })).status === 400 && ws.plan === "free");
check("an old replayed message changes nothing", (await send("checkout.session.completed", paid, { age: 3600 })).status === 400 && ws.plan === "free");
await send("checkout.session.completed", { ...paid, payment_status: "unpaid" });
check("an unpaid checkout gives no plan", ws.plan === "free");
await send("checkout.session.completed", paid);
check("a paid checkout gives the plan", ws.plan === "team" && ws.stripe_sub === "sub_1" && ws.stripe_customer === "cus_1");
await send("customer.subscription.deleted", { id: "sub_old", metadata: { ws: "w1", plan: "team" } });
check("an older subscription ending changes nothing", ws.plan === "team");
await send("customer.subscription.updated", { id: "sub_1", status: "unpaid", metadata: { ws: "w1", plan: "team" } });
check("unpaid subscription = free", ws.plan === "free");
await send("customer.subscription.updated", { id: "sub_1", status: "active", metadata: { ws: "w1", plan: "essentials" } });
check("paying again = the plan back", ws.plan === "essentials");
await cancelSubscription(env, "w1");
check("deleting a workspace cancels its subscription", calls.at(-1).method === "DELETE" && calls.at(-1).url.endsWith("/subscriptions/sub_1"));
await send("customer.subscription.deleted", { id: "sub_1", metadata: { ws: "w1", plan: "essentials" } });
check("cancelled = free", ws.plan === "free" && ws.stripe_sub === null);
check("without keys, payments are closed", (await stripeWebhook({ DB }, new Request("https://x", { method: "POST", body: "{}" }))).status === 404);

// ---- Changing plan ----
for (let i = 1; i <= 12; i++) put("channels", { id: `c${i}`, workspace_id: "w1", provider: "practice", account_id: `a${i}`, name: `Channel ${i}`, position: i, created_at: i });
for (let i = 1; i <= 5; i++) { put("users", { id: `u${i}`, email: `u${i}@x.fr`, name: `Person ${i}` }); put("members", { workspace_id: "w1", user_id: `u${i}`, role: i === 1 ? "owner" : "editor", created_at: i }); }
const lockedCh = () => sql.prepare("SELECT id FROM channels WHERE locked=1 ORDER BY position").all().map((r) => r.id).join();
const lockedPeople = () => sql.prepare("SELECT user_id FROM members WHERE locked=1 ORDER BY created_at").all().map((r) => r.user_id).join();
await send("checkout.session.completed", paid);
await applyLimits(env, "w1");
check("team plan: nothing is locked", lockedCh() === "" && lockedPeople() === "");
check("a second checkout is refused while subscribed", (await call("/billing/checkout", { plan: "essentials" })).status === 400);

let p = await call("/billing/preview", { plan: "essentials" });
check("preview of a downgrade: nothing to pay, names what stops", p.kind === "downgrade" && p.dueNow === 0 && p.channels.length === 2 && p.people.length === 2 && p.date === END * 1000);
role = "admin";
check("only the owner changes the plan", (await call("/billing/change", { plan: "essentials" })).status === 403);
role = "owner";
await call("/billing/change", { plan: "essentials" });
check("a downgrade waits for the end of the month, with no money moving", ws.plan === "team" && ws.next_plan === "essentials" && sent().proration_behavior === "none" && lockedCh() === "");
await send("customer.subscription.updated", { id: "sub_1", status: "active", current_period_end: END, metadata: { ws: "w1", plan: "essentials" } });
check("Stripe's own message about it keeps the paid plan", ws.plan === "team" && ws.next_plan === "essentials");
await applyDuePlans(env, END * 1000 - 1000);
check("not a second early", ws.plan === "team");
await applyDuePlans(env, END * 1000 + 1000);
check("at the date: smaller plan, extra channels and people wait", ws.plan === "essentials" && ws.next_plan === null && lockedCh() === "c11,c12" && lockedPeople() === "u4,u5");

p = await call("/billing/preview", { plan: "team" });
check("preview of an upgrade gives the exact amount today", p.kind === "upgrade" && p.dueNow === 667);
refuse = true;
const bad = await call("/billing/change", { plan: "team", prorationDate: p.prorationDate });
check("a refused card changes nothing", bad.status === 402 && bad.error === "card_refused" && ws.plan === "essentials" && lockedCh() === "c11,c12");
refuse = false;
await call("/billing/change", { plan: "team", prorationDate: p.prorationDate });
check("an upgrade charges now and gives everything back", ws.plan === "team" && sent().proration_behavior === "always_invoice" && sent().payment_behavior === "error_if_incomplete" && sent().proration_date === String(p.prorationDate) && lockedCh() === "" && lockedPeople() === "");

p = await call("/billing/preview", { plan: "free" });
check("preview of a cancellation", p.kind === "cancel" && p.channels.length === 9 && p.people.length === 3);
await call("/billing/change", { plan: "free" });
check("cancelling keeps everything until the end", ws.plan === "team" && ws.next_plan === "free" && sent().cancel_at_period_end === "true" && lockedCh() === "");
await send("customer.subscription.updated", { id: "sub_1", status: "active", cancel_at_period_end: true, current_period_end: END, metadata: { ws: "w1", plan: "team" } });
check("still until the end after Stripe's message", ws.plan === "team" && ws.next_plan === "free");
await call("/billing/change", { plan: "team" });
check("keeping the plan undoes the cancellation", ws.next_plan === null && sent().cancel_at_period_end === "false" && sent().proration_behavior === "none");
await send("customer.subscription.updated", { id: "sub_1", status: "active", cancel_at_period_end: true, current_period_end: END, metadata: { ws: "w1", plan: "team" } });
check("cancelled on Stripe's pages: noted, not applied yet", ws.plan === "team" && ws.next_plan === "free" && ws.period_end === END * 1000);
await send("customer.subscription.deleted", { id: "sub_1", metadata: { ws: "w1", plan: "team" } });
check("when it really ends: free, the oldest 3 channels and 2 people stay", ws.plan === "free" && ws.next_plan === null && lockedCh() === "c4,c5,c6,c7,c8,c9,c10,c11,c12" && lockedPeople() === "u3,u4,u5");

console.log(`billing: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
