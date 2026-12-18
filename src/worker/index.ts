import { Hono } from "hono";
import { autoRepost } from "./repost";
import { account } from "./account";
import { admin } from "./admin";
import { adminHost } from "./admin-auth";
import { billing, stripeWebhook } from "./billing";
import { channels, connectCallback } from "./channels";
import { tick } from "./clock";
import { makeDemo } from "./demo";
import { mcp } from "./mcp";
import { ai, authorizePage, oauth } from "./oauth";
import { features } from "./features";
import { practiceSite } from "./practice";
import { posts } from "./posts";
import { currentUser, needUser } from "./session";
import { signin, signinCallback } from "./signin";
import { team } from "./team";
import { sendFile, uploads } from "./uploads";
import { drops, studioTidy } from "./studio-upload";
import { checkMediaLink } from "./crypto";
import { fail } from "./util";
import { kvStore } from "./kvstore";
import { b2Store, layered } from "./b2";
import type { Ctx, Env } from "./types";

const CSP = "default-src 'self'; img-src 'self' blob: data: https:; media-src 'self' blob: https://static.heygen.ai https://stream.mux.com https://*.mux.com https://docs.manim.community https://raw.githubusercontent.com https://github.com https://release-assets.githubusercontent.com https://github-production-user-asset-6210df.s3.amazonaws.com https://cdn.jsdelivr.net https://demos.digitalsamba.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; frame-ancestors 'none'; base-uri 'self'";

const app = new Hono<Ctx>();

app.use("*", async (c, next) => {
  // One address only (the login cookie and the networks' return address belong to it).
  const at = new URL(c.req.url);
  // Never over plain http: the password and the login cookie would travel unprotected.
  // APP_URL is the one public address: "www." and plain http on that name are sent to it.
  const home = c.env.APP_URL && c.env.APP_URL.startsWith("https://") ? new URL(c.env.APP_URL) : null;
  if (home && (at.hostname === `www.${home.hostname}` || (at.hostname === home.hostname && at.protocol === "http:"))) return c.redirect(`${home.origin}${at.pathname}${at.search}`, 301);
  // Writes only from SudoHook's own pages (no other website can make your browser post for you).
  // The AI apps' doors use no cookie (a token or a one-time code), so they have no such check; /mcp has its own.
  if (!["GET", "HEAD"].includes(c.req.method) && !/^\/(mcp$|oauth\/(register|token|revoke)$)/.test(at.pathname)) {
    const origin = c.req.header("Origin");
    if (origin && origin !== "null" && new URL(origin).host !== new URL(c.req.url).host) return c.text("Not allowed", 403);
  }
  await next();
  const res = new Response(c.res.body, c.res);
  res.headers.set("Content-Security-Policy", CSP);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "same-origin");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (new URL(c.req.url).protocol === "https:") res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.res = res;
});

/* A signed link to one file, valid a day: how Instagram downloads a video it is asked to publish. No login, but
   nobody can guess or change the link, and it only works for that one file until it runs out. */
app.get("/m/:id", async (c) => {
  const id = c.req.param("id");
  if (!(await checkMediaLink(c.env, id, Number(c.req.query("e")), String(c.req.query("s") ?? "")))) return c.text("This link has expired.", 403);
  const row = await c.env.DB.prepare(`SELECT r2_key, mime, size FROM media WHERE id=?`).bind(id).first<{ r2_key: string; mime: string; size: number }>();
  if (!row) return c.notFound();
  return sendFile(c.env, row, c.req.header("Range"), "private, no-store");
});

/* "Connect your AI": the MCP server and SudoHook's OAuth for it (mcp.ts, oauth.ts). */
app.all("/mcp", mcp);
/* Where a connected AI sends its files, with a short-lived secret link (studio-upload.ts). */
/** Which storage takes new files, and whether Backblaze accepts its key. Says nothing about the files or the key. */
let storageSeen: { at: number; store: string; why?: string } | null = null;
app.get("/storage-status", async (c) => {
  if (!storageSeen || Date.now() - storageSeen.at > 60_000) {
    const b2 = backblaze(c.env);
    const why = b2 ? await b2.check().catch(() => "BadValues") : "";
    storageSeen = { at: Date.now(), store: !b2 ? "cloudflare" : why ? "backblaze-refused" : "backblaze", ...(why ? { why } : {}) };
  }
  return c.json({ store: storageSeen.store, why: storageSeen.why });
});

app.route("/", drops);
app.route("/", oauth);
app.get("/oauth/authorize", authorizePage);

/* The practice network's own pages (a pretend other website). */
app.route("/practice", practiceSite as any);

/* The network sends people back here after its login page. */
// Stripe calls this itself (no login): the signature is what is checked.
app.post("/stripe/webhook", (c) => stripeWebhook(c.env, c.req.raw));

// Back from "Continue with ...": no login yet, the sign-in cookie says whose it is.
app.get("/auth/callback/:provider", signinCallback);

app.get("/connect/callback", async (c) => {
  const user = await currentUser(c);
  if (!user) return c.redirect("/login", 302);
  let inside = false;
  const r = await needUser(c, async () => { inside = true; });
  return inside ? connectCallback(c) : (r ?? c.redirect("/login", 302));
});

/* Test mode: the newest email sent to an address (to follow "forgot password" and invitations on the laptop). */
app.get("/api/dev/last-email", async (c) => {
  if (c.env.LOCAL !== "1") return fail("test_only", 403);
  const row = await c.env.DB.prepare(`SELECT subject, body, created_at FROM outbox WHERE to_email=? ORDER BY created_at DESC LIMIT 1`).bind(String(c.req.query("to") ?? "").toLowerCase()).first();
  return c.json({ email: row ?? null });
});

/* Everything under /api needs a logged-in person, except signing up and logging in. */
app.use("/api/*", async (c, next) => (c.req.path.startsWith("/api/auth/") ? next() : needUser(c, next)));
app.route("/api", signin);
app.route("/api", account);
app.route("/api", team);
app.route("/api", channels);
app.route("/api", posts);
app.route("/api", features);
app.route("/api", uploads);
app.route("/api", billing);
app.route("/api", ai);

/* Test mode: run the hourly automatic repost now, for this workspace only. */
app.post("/api/dev/repost-now", async (c) => {
  if (c.env.LOCAL !== "1") return fail("test_only", 403);
  return c.json({ planned: await autoRepost(c.env, new URL(c.req.url).origin, Date.now(), c.get("ws").id) });
});

app.post("/api/demo", async (c) => {
  if (c.env.LOCAL !== "1") return fail("test_only", 403);
  const id = await makeDemo(c.env, c.get("user"), new URL(c.req.url).origin);
  return c.json({ id }, 201);
});

app.all("/api/*", () => fail("not_found", 404));

/* The app's pages: files as they are, every other address opens the app (it reads the address itself). */
app.get("*", async (c) => {
  const path = new URL(c.req.url).pathname;
  // The owner's control room lives only on its own address (the ADMIN_HOST address), never here.
  if (/^\/admin(\/|$)/.test(path)) return c.notFound();
  // The two legal pages the networks ask for are real files (privacy.html, terms.html, legal.html), served without ".html".
  if (path === "/privacy" || path === "/terms" || path === "/legal" || path === "/claude") return c.env.ASSETS.fetch(c.req.raw);
  if (/\.[a-z0-9]+$/i.test(path)) {
    const res = await c.env.ASSETS.fetch(c.req.raw);
    // Code and styles are checked again on each visit, so an update shows at once (pictures can be kept longer).
    if (!/\.(js|css|html)$/i.test(path)) return res;
    const out = new Response(res.body, res);
    out.headers.set("Cache-Control", "no-cache");
    return out;
  }
  const res = await c.env.ASSETS.fetch(new Request(new URL("/", c.req.url)));
  return new Response(res.body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
});

/** Without R2, the files live in KV behind the same few calls. */
/** Where files live: R2 if it is on, else KV; with the Backblaze secrets set, Backblaze in front of it. */
const backblaze = (env: Env) => (env.B2_ENDPOINT && env.B2_BUCKET && env.B2_KEY_ID && env.B2_APP_KEY
  ? b2Store({ endpoint: env.B2_ENDPOINT.trim(), bucket: env.B2_BUCKET.trim(), keyId: env.B2_KEY_ID.trim(), appKey: env.B2_APP_KEY.trim() }) : null);
function withStorage(env: Env): Env {
  const old = env.MEDIA ?? (env.FILES ? kvStore(env.FILES) : undefined), b2 = backblaze(env);
  if (!old || (env.MEDIA && !b2)) return env;
  return { ...env, MEDIA: (b2 ? layered(b2, old) : old) as unknown as R2Bucket };
}

/** Self-hosted (scripts/selfhost.mjs): the Worker sits behind a local proxy, maybe behind https, so the address
 *  people use is APP_URL, not the internal one. Only the self-host runner sets SELF_HOSTED. */
function selfHosted(req: Request, env: Env): Request {
  if (env.SELF_HOSTED !== "1" || !env.APP_URL) return req;
  const at = new URL(req.url), home = new URL(env.APP_URL);
  if (at.origin === home.origin) return req;
  at.protocol = home.protocol; at.host = home.host;
  return new Request(at.toString(), req);
}

export default {
  // the ADMIN_HOST address is a separate app (the owner's control room): none of the client routes or cookies exist there.
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => {
    req = selfHosted(req, env);
    return (new URL(req.url).hostname === adminHost(env) ? admin : app).fetch(req, withStorage(env), ctx);
  },
  async scheduled(_event: ScheduledController, raw: Env, ctx: ExecutionContext) {
    const env = withStorage(raw);
    ctx.waitUntil(tick(env, env.APP_URL || undefined));
    ctx.waitUntil(studioTidy(env));
  },
} satisfies ExportedHandler<Env>;
