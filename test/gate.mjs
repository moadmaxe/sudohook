// Who sees which network: with WAITING_NETWORKS / HIDDEN_NETWORKS set, only TESTER_EMAILS may try those; empty = all open.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "sh-gate-"));
const out = join(dir, "gate.mjs");
await build({
  stdin: { contents: `import { Hono } from "hono"; import { channels } from "./src/worker/channels.ts";
    export const as = (email) => { const a = new Hono(); a.use("*", async (c, next) => { c.set("user", { id: "u", email }); c.set("role", "owner"); c.set("ws", { id: "w" }); await next(); }); a.route("/", channels); return a; };`, resolveDir: ".", loader: "ts" },
  bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], outfile: out, logLevel: "error",
});
const { as } = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };
const keys = { META_APP_ID: "1", META_APP_SECRET: "s", INSTAGRAM_CONFIG_ID: "2", FACEBOOK_CONFIG_ID: "3", THREADS_APP_ID: "4", THREADS_APP_SECRET: "s", GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "s" };
const set = { ...keys, TESTER_EMAILS: "boss@example.com", WAITING_NETWORKS: "instagram, facebook,threads", HIDDEN_NETWORKS: "discord,telegram" };
const list = async (email, env = set) => (await (await as(email).request("/providers", {}, env)).json()).providers;
const open = (ps) => ps.filter((p) => p.ready).map((p) => p.id).sort().join();

const them = await list("someone@example.com"), me = await list("Boss@Example.com");
check("everyone else: only approved networks", open(them) === "bluesky,mastodon,youtube", open(them));
check("everyone else: no practice, Discord or Telegram", !them.some((p) => ["practice", "discord", "telegram"].includes(p.id)));
check("owner: can try all of them", open(me) === "bluesky,discord,facebook,instagram,mastodon,practice,telegram,threads,youtube", open(me));
for (const provider of ["instagram", "facebook", "threads", "practice", "discord", "telegram"]) {
  const r = await as("someone@example.com").request("/channels/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider }) }, set).catch((e) => ({ status: e.status ?? e.res?.status ?? 500 }));
  check(`everyone else: connecting ${provider} is refused`, r.status >= 400 && r.status < 500, r.status);
}
// A fresh self-hosted instance (no lists): every network with keys is open to everyone, the practice network stays hidden.
const plain = await list("someone@example.com", keys);
check("default config: every configured network open", open(plain) === "bluesky,discord,facebook,instagram,mastodon,telegram,threads,youtube", open(plain));
console.log(`who sees what: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
