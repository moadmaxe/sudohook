// Runs SudoHook 24/7 on your own machine or server, without a Cloudflare account.
//   node scripts/selfhost.mjs            (or: npm run selfhost, or the Docker image)
// It uses workerd, Cloudflare's open-source Workers runtime (through wrangler), with the database, the files and the
// key store saved in DATA_DIR. A small proxy in front of it fires the every-minute clock and keeps the runtime's
// internal pages private. Settings come from the environment or a .env file (see .env.example).
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = Number(process.env.PORT || 8787);
const INNER = Number(process.env.INNER_PORT || PORT + 1);
const DATA = resolve(root, process.env.DATA_DIR || "data");
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
mkdirSync(DATA, { recursive: true });

// The key that encrypts the networks' tokens. Made once and kept with the data if you don't give one.
const keyFile = join(DATA, "token-key.hex");
let TOKEN_KEY = process.env.TOKEN_KEY || (existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "");
if (!/^[0-9a-f]{64}$/i.test(TOKEN_KEY)) {
  if (process.env.TOKEN_KEY) { console.error("TOKEN_KEY must be 64 hex characters."); process.exit(1); }
  TOKEN_KEY = randomBytes(32).toString("hex");
  writeFileSync(keyFile, TOKEN_KEY + "\n", { mode: 0o600 });
  console.log(`Made a new TOKEN_KEY in ${keyFile}. Back it up with your data: without it, connected channels must be connected again.`);
}

// Every setting the Worker reads (src/worker/types.ts). Anything else in the environment stays out.
const NAMES = ["APP_URL", "CONTACT_EMAIL", "MAIL_FROM", "DEFAULT_PLAN", "SIGNUP_EMAILS", "TESTER_EMAILS", "WAITING_NETWORKS",
  "HIDDEN_NETWORKS", "RESEND_API_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "B2_ENDPOINT", "B2_BUCKET", "B2_KEY_ID",
  "B2_APP_KEY", "OWNER_EMAIL", "ACCESS_AUD", "ACCESS_TEAM", "ADMIN_HOST", "META_APP_ID", "META_APP_SECRET", "INSTAGRAM_CONFIG_ID",
  "FACEBOOK_CONFIG_ID", "INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET", "INSTAGRAM_API_VERSION", "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET", "LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_VERSION", "FACEBOOK_APP_ID",
  "FACEBOOK_APP_SECRET", "META_API_VERSION", "THREADS_APP_ID", "THREADS_APP_SECRET", "PINTEREST_APP_ID", "PINTEREST_APP_SECRET",
  "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "X_CLIENT_ID", "X_CLIENT_SECRET"];
const vars = { DEFAULT_PLAN: "team", ...Object.fromEntries(NAMES.filter((n) => process.env[n]).map((n) => [n, process.env[n]])),
  APP_URL, TOKEN_KEY, SELF_HOSTED: "1", LOCAL: "" };
if (!vars.SIGNUP_EMAILS) console.log("SIGNUP_EMAILS is empty: nobody can sign up yet. Put your own email in it (see .env.example).");
// Passed to the runtime as a file inside DATA_DIR (readable by this user only), never on the command line.
const runtimeEnv = join(DATA, "runtime.env");
writeFileSync(runtimeEnv, Object.entries(vars).map(([k, v]) => `${k}=${JSON.stringify(String(v))}`).join("\n") + "\n", { mode: 0o600 });

const wrangler = join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const base = ["--persist-to", DATA];
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" };
const migrate = spawnSync(process.execPath, [wrangler, "d1", "migrations", "apply", "sudohook", "--local", ...base], { cwd: root, env, stdio: "inherit" });
if (migrate.status !== 0) { console.error("The database update failed (see above)."); process.exit(1); }

const worker = spawn(process.execPath, [wrangler, "dev", "--ip", "127.0.0.1", "--port", String(INNER), ...base, "--env-file", runtimeEnv,
  "--test-scheduled", "--show-interactive-dev-session=false", "--log-level", "warn"], { cwd: root, env, stdio: "inherit" });
worker.on("exit", (code) => { console.error(`The runtime stopped (${code}).`); process.exit(code || 1); });
const stop = () => { worker.kill(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);

// The proxy: everything goes to the Worker except the runtime's own tools.
const BLOCKED = /^\/(__scheduled|cdn-cgi\/)/;
http.createServer((req, res) => {
  if (BLOCKED.test(req.url || "")) { res.writeHead(404).end(); return; }
  const up = http.request({ host: "127.0.0.1", port: INNER, method: req.method, path: req.url, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers); r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" }); res.end("SudoHook is starting, try again in a few seconds."); });
  req.pipe(up);
}).listen(PORT, process.env.HOST || "0.0.0.0", () => console.log(`SudoHook is running on port ${PORT}. Open ${APP_URL}`));

// The clock: publishes what is due, every minute (Cloudflare does this with the cron trigger).
setInterval(() => {
  http.get({ host: "127.0.0.1", port: INNER, path: "/__scheduled?cron=*+*+*+*+*" }, (r) => r.resume()).on("error", () => {});
}, 60_000);
