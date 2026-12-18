/**
 * "Continue with Google / Facebook / Instagram / Mastodon". The network only says who the person is: nothing is posted
 * and no channel is connected here (that is a separate, explicit step). An email address is always needed: Google's is
 * already confirmed; with the others the person types one and proves it with a 6-digit code.
 */
import { testMoney } from "./billing";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { acceptInvite } from "./account";
import { checkPassword, randomToken, sha256, sha256b64 } from "./crypto";
import { ProviderError } from "./errors";
import { appFor, baseOf, instanceOf } from "./networks/mastodon";
import { form, hit } from "./networks/http";
import { sendEmail } from "./notify";
import { newWorkspace, noteFailure, startSession, tooMany } from "./session";
import { validZone } from "./time";
import { EMAIL, fail, read, str, uid } from "./util";
import type { Ctx, Env } from "./types";

export interface Who { subject: string; name: string; avatar: string; email: string; proven: boolean }
interface Way {
  ready(env: Env): boolean;
  url(env: Env, o: { redirectUri: string; state: string; challenge: string; instance: string }): string | Promise<string>;
  who(env: Env, o: { code: string; redirectUri: string; verifier: string; instance: string }): Promise<Who>;
}

const refused = () => new ProviderError("auth", "The sign-in was refused.");
const picture = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u.slice(0, 600) : "");
const metaVersion = (v: string | undefined) => (/^v\d+\.\d+$/.test(v ?? "") ? v! : "v24.0");

export const WAYS: Record<string, Way> = {
  google: {
    ready: (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    url: (env, o) => `https://accounts.google.com/o/oauth2/v2/auth?${form({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: o.redirectUri, response_type: "code", scope: "openid email profile", state: o.state, code_challenge: o.challenge, code_challenge_method: "S256", prompt: "select_account" })}`,
    async who(env, o) {
      const t = await hit("Google", "https://oauth2.googleapis.com/token", { method: "POST", body: form({ code: o.code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: o.redirectUri, grant_type: "authorization_code", code_verifier: o.verifier }) });
      if (!t.body?.access_token) throw refused();
      const me = await hit("Google", "https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${t.body.access_token}` } });
      if (!me.body?.sub) throw refused();
      return { subject: String(me.body.sub), name: String(me.body.name ?? ""), avatar: picture(me.body.picture), email: String(me.body.email ?? ""), proven: me.body.email_verified === true || me.body.email_verified === "true" };
    },
  },
  facebook: {
    ready: (env) => !!(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET),
    url: (env, o) => `https://www.facebook.com/${metaVersion(env.META_API_VERSION)}/dialog/oauth?${form({ client_id: env.FACEBOOK_APP_ID, redirect_uri: o.redirectUri, state: o.state, scope: "public_profile,email", response_type: "code" })}`,
    async who(env, o) {
      const g = `https://graph.facebook.com/${metaVersion(env.META_API_VERSION)}`;
      const t = await hit("Facebook", `${g}/oauth/access_token?${form({ client_id: env.FACEBOOK_APP_ID, client_secret: env.FACEBOOK_APP_SECRET, redirect_uri: o.redirectUri, code: o.code })}`);
      if (!t.body?.access_token) throw refused();
      const me = await hit("Facebook", `${g}/me?${form({ fields: "id,name,email,picture{url}", access_token: t.body.access_token })}`);
      if (!me.body?.id) throw refused();
      return { subject: String(me.body.id), name: String(me.body.name ?? ""), avatar: picture(me.body.picture?.data?.url), email: String(me.body.email ?? ""), proven: false };
    },
  },
  instagram: {
    ready: (env) => !!(env.INSTAGRAM_APP_ID && env.INSTAGRAM_APP_SECRET),
    url: (env, o) => `https://www.instagram.com/oauth/authorize?${form({ client_id: env.INSTAGRAM_APP_ID, redirect_uri: o.redirectUri, response_type: "code", scope: "instagram_business_basic", state: o.state, enable_fb_login: 0 })}`,
    async who(env, o) {
      const t = await hit("Instagram", "https://api.instagram.com/oauth/access_token", { method: "POST", body: form({ client_id: env.INSTAGRAM_APP_ID, client_secret: env.INSTAGRAM_APP_SECRET, grant_type: "authorization_code", redirect_uri: o.redirectUri, code: o.code.replace(/#_$/, "") }) });
      const token = t.body?.access_token ?? t.body?.data?.[0]?.access_token;
      if (!token) throw refused();
      const me = await hit("Instagram", `https://graph.instagram.com/${metaVersion(env.INSTAGRAM_API_VERSION)}/me?${form({ fields: "user_id,username,name,profile_picture_url", access_token: token })}`);
      const id = me.body?.user_id ?? me.body?.id;
      if (!id) throw refused();
      return { subject: String(id), name: String(me.body.name || me.body.username || ""), avatar: picture(me.body.profile_picture_url), email: "", proven: false };
    },
  },
  mastodon: {
    ready: () => true,
    async url(env, o) {
      const local = env.LOCAL === "1";
      const host = instanceOf(o.instance, local);
      if (!host) throw new ProviderError("rejected", "Type your Mastodon server.", "masto_server");
      const app = await appFor(env, host, o.redirectUri);
      return `${baseOf(host, local)}/oauth/authorize?${form({ client_id: app.id, redirect_uri: o.redirectUri, response_type: "code", scope: "read:accounts", state: o.state, code_challenge: o.challenge, code_challenge_method: "S256" })}`;
    },
    async who(env, o) {
      const local = env.LOCAL === "1";
      const host = instanceOf(o.instance, local)!;
      const app = await appFor(env, host, o.redirectUri);
      const t = await hit("Mastodon", `${baseOf(host, local)}/oauth/token`, { method: "POST", body: form({ grant_type: "authorization_code", code: o.code, client_id: app.id, client_secret: app.secret, redirect_uri: o.redirectUri, code_verifier: o.verifier, scope: "read:accounts" }) });
      if (!t.body?.access_token) throw refused();
      const me = await hit("Mastodon", `${baseOf(host, local)}/api/v1/accounts/verify_credentials`, { headers: { Authorization: `Bearer ${t.body.access_token}` } });
      if (!me.body?.id) throw refused();
      return { subject: `${host}:${me.body.id}`, name: String(me.body.display_name || me.body.username || ""), avatar: picture(me.body.avatar), email: "", proven: false };
    },
  },
};

const COOKIE = "sh_signin";
const HOUR = 3600_000;
const CODE_LIFE = 10 * 60_000;
const callback = (c: any, provider: string) => `${new URL(c.req.url).origin}/auth/callback/${provider}`;
const ip = (c: any) => c.req.header("CF-Connecting-IP") ?? "local";

/** The sign-in this browser is in the middle of. */
async function current(c: any): Promise<any> {
  const token = getCookie(c, COOKIE);
  if (!token || token.length > 100) return null;
  return c.env.DB.prepare(`SELECT * FROM sign_ins WHERE id=? AND created_at>?`).bind(await sha256(token), Date.now() - HOUR).first();
}
async function forget(c: any, id: string) {
  await c.env.DB.prepare(`DELETE FROM sign_ins WHERE id=?`).bind(id).run();
  deleteCookie(c, COOKIE, { path: "/" });
}

/** While sign-up is private: may this address open an account (on the list, invited, or it already has one)? */
async function mayJoin(env: Env, email: string, invite: string | null) {
  if (env.LOCAL === "1") return true;
  // "*" opens sign-up to everyone. Every path here proves the address first (a code, or Google).
  const list = (env.SIGNUP_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim());
  if (list.includes("*") || list.includes(email)) return true;
  if (await env.DB.prepare(`SELECT 1 FROM users WHERE email=?`).bind(email).first()) return true;
  const inv = invite ? await env.DB.prepare(`SELECT email FROM invites WHERE token=? AND expires_at>?`).bind(await sha256(invite), Date.now()).first<{ email: string }>() : null;
  return inv?.email === email;
}

/** The person and their email are known: open the account, make it, or ask for its password first. */
async function finish(c: any, s: any, email: string): Promise<{ done: true; next: string } | { step: "password" } | { error: "signup_closed" }> {
  const db = c.env.DB;
  const user = await db.prepare(`SELECT id, pass, email_ok FROM users WHERE email=?`).bind(email).first();
  // An account whose address was never confirmed could have been made by someone else: its password is asked once.
  if (user && !user.email_ok && user.pass) {
    await db.prepare(`UPDATE sign_ins SET email=?, email_proven=1, code=NULL WHERE id=?`).bind(email, s.id).run();
    return { step: "password" };
  }
  let id = user?.id as string | undefined;
  if (!id) {
    if (!(await mayJoin(c.env, email, s.invite))) { await forget(c, s.id); return { error: "signup_closed" }; }
    id = uid();
    const name = str(s.name, 60) || email.split("@")[0].slice(0, 60);
    await db.prepare(`INSERT INTO users (id, email, name, pass, lang, timezone, created_at, email_ok) VALUES (?,?,?,'',?,?,?,1)`).bind(id, email, name, s.lang, s.timezone, Date.now()).run();
    const joined = s.invite ? await acceptInvite(c.env, s.invite, { id, email }) : null;
    if (!joined) await newWorkspace(c.env, { id, name, timezone: s.timezone }, s.lang === "fr" ? `Espace de ${name}` : `${name}'s workspace`);
  } else {
    await db.prepare(`UPDATE users SET email_ok=1 WHERE id=?`).bind(id).run();
    if (s.invite) await acceptInvite(c.env, s.invite, { id, email });
  }
  return { done: true, next: await link(c, s, id!) };
}
/** Remembers the network account for next time and logs in. Gives the address to go to (it offers to connect a channel). */
async function link(c: any, s: any, userId: string) {
  if (s.provider === "email") { await forget(c, s.id); await startSession(c, userId); return "/calendar"; }
  await c.env.DB.prepare(`INSERT OR REPLACE INTO identities (provider, subject, user_id, created_at) VALUES (?,?,?,?)`).bind(s.provider, s.subject, userId, Date.now()).run();
  await forget(c, s.id);
  await startSession(c, userId);
  const server = s.provider === "mastodon" ? `&server=${encodeURIComponent(s.subject.slice(0, s.subject.lastIndexOf(":")))}` : "";
  return `/calendar?welcome=${s.provider}${server}`;
}

export const signin = new Hono<Ctx>();

signin.get("/auth/social", (c) => c.json({ providers: Object.keys(WAYS).filter((k) => WAYS[k].ready(c.env)), paymentsTest: testMoney(c.env) }));

/** Step 1: to the network's login page. */
signin.post("/auth/social", async (c) => {
  const b = await read(c);
  const way = WAYS[String(b.provider)];
  if (!way || !way.ready(c.env)) return fail("provider_not_ready");
  const instance = str(b.instance, 200);
  const token = randomToken(), state = randomToken(18), verifier = randomToken(32);
  let url;
  try { url = await way.url(c.env, { redirectUri: callback(c, b.provider), state, challenge: await sha256b64(verifier), instance }); }
  catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    return e.code ? fail(e.code) : fail("network_down", 502);
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM sign_ins WHERE created_at<?`).bind(Date.now() - HOUR),
    c.env.DB.prepare(`INSERT INTO sign_ins (id, provider, state, verifier, instance, invite, lang, timezone, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(await sha256(token), b.provider, state, verifier, instance || null, str(b.invite, 100) || null, b.lang === "fr" ? "fr" : "en", validZone(b.timezone) ? b.timezone : "Europe/Paris", Date.now()),
  ]);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: 3600, secure: new URL(c.req.url).protocol === "https:" });
  return c.json({ url });
});

/** A code to an address, with a limit per address and per visitor so nobody can flood someone's mailbox. */
async function sendCode(c: any, id: string, email: string, lang: string, invite: string | null): Promise<Response | null> {
  if (!(await mayJoin(c.env, email, invite))) return fail("signup_closed", 403);
  const keys = [`ce:${email}`, `ci:${ip(c)}`];
  if (await tooMany(c.env, keys)) return fail("too_many", 429);
  await noteFailure(c.env, keys);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  await c.env.DB.prepare(`UPDATE sign_ins SET email=?, email_proven=0, code=?, code_at=?, tries=0 WHERE id=?`).bind(email, await sha256(`${id}:${code}`), Date.now(), id).run();
  return (await sendEmail(c.env, email, "code", lang, { code })) ? null : fail("email_unsent", 502);
}

/** "Continue with email": no network, no password. The code proves the address; it logs in or makes the account. */
signin.post("/auth/email", async (c) => {
  const b = await read(c);
  const email = str(b.email, 254).toLowerCase();
  if (!EMAIL.test(email)) return fail("email_bad");
  const token = randomToken(), id = await sha256(token), lang = b.lang === "fr" ? "fr" : "en";
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM sign_ins WHERE created_at<?`).bind(Date.now() - HOUR),
    c.env.DB.prepare(`INSERT INTO sign_ins (id, provider, state, verifier, invite, lang, timezone, subject, created_at) VALUES (?,'email','','',?,?,?,?,?)`)
      .bind(id, str(b.invite, 100) || null, lang, validZone(b.timezone) ? b.timezone : "Europe/Paris", email, Date.now()),
  ]);
  const problem = await sendCode(c, id, email, lang, str(b.invite, 100) || null);
  if (problem) return problem;
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: 3600, secure: new URL(c.req.url).protocol === "https:" });
  return c.json({ ok: true });
});

/** Step 2: the network sends the person back (a normal page address, not under /api). */
export async function signinCallback(c: any) {
  const q = c.req.query();
  const back = (path: string) => c.redirect(path, 302);
  const s = await current(c);
  if (!s || !q.state || s.state !== q.state || s.provider !== c.req.param("provider") || s.subject) return back("/login?error=state");
  if (q.error || !q.code) { await forget(c, s.id); return back(`/login?error=${q.error === "access_denied" ? "denied" : "network"}`); }
  let who: Who;
  try { who = await WAYS[s.provider].who(c.env, { code: String(q.code), redirectUri: callback(c, s.provider), verifier: s.verifier, instance: s.instance ?? "" }); }
  catch (e) { console.error("sign-in", s.provider, e instanceof Error ? e.message : e); await forget(c, s.id); return back("/login?error=network"); }

  // Been here before with this account: straight in.
  const known = await c.env.DB.prepare(`SELECT i.user_id, u.email FROM identities i JOIN users u ON u.id=i.user_id WHERE i.provider=? AND i.subject=?`).bind(s.provider, who.subject).first();
  if (known) {
    if (s.invite) await acceptInvite(c.env, s.invite, { id: known.user_id, email: known.email });
    await forget(c, s.id);
    await startSession(c, known.user_id);
    return back("/calendar");
  }
  const email = who.email.trim().toLowerCase();
  const usable = EMAIL.test(email) ? email : "";
  await c.env.DB.prepare(`UPDATE sign_ins SET subject=?, name=?, avatar=?, email=?, state='' WHERE id=?`).bind(who.subject, who.name.slice(0, 80), who.avatar, usable || null, s.id).run();
  if (who.proven && usable) {
    const r = await finish(c, { ...s, subject: who.subject, name: who.name }, usable);
    if ("done" in r) return back(r.next);
    if ("error" in r) return back(`/login?error=${r.error}`);
  }
  return back("/welcome");
}

/** Where the sign-in stands, for the page that asks for the email, the code or the password. */
signin.get("/auth/flow", async (c) => {
  const s = await current(c);
  if (!s?.subject) return fail("signin_expired", 404);
  return c.json({ provider: s.provider, name: s.name, avatar: s.avatar, email: s.email ?? "", step: s.email_proven ? "password" : s.code ? "code" : "email" });
});

signin.post("/auth/flow/email", async (c) => {
  const s = await current(c);
  if (!s?.subject) return fail("signin_expired", 404);
  const email = str((await read(c)).email, 254).toLowerCase();
  if (!EMAIL.test(email)) return fail("email_bad");
  const problem = await sendCode(c, s.id, email, s.lang, s.invite);
  if (problem) return problem;
  return c.json({ ok: true });
});

signin.post("/auth/flow/code", async (c) => {
  const s = await current(c);
  if (!s?.subject || !s.code) return fail("signin_expired", 404);
  const code = String((await read(c)).code ?? "").replace(/\D/g, "");
  if (Date.now() - s.code_at > CODE_LIFE) return fail("code_old");
  // Counted before comparing, so many requests at once can't get more than 5 guesses.
  const t = await c.env.DB.prepare(`UPDATE sign_ins SET tries=tries+1 WHERE id=? AND tries<5`).bind(s.id).run();
  if (!t.meta.changes) return fail("code_old");
  if ((await sha256(`${s.id}:${code}`)) !== s.code) return fail("code_wrong");
  const r = await finish(c, s, s.email);
  if ("error" in r) return fail(r.error, 403);
  return c.json(r);
});

signin.post("/auth/flow/password", async (c) => {
  const s = await current(c);
  if (!s?.subject || !s.email_proven) return fail("signin_expired", 404);
  const keys = [`e:${s.email}`, `i:${ip(c)}`];
  if (await tooMany(c.env, keys)) return fail("too_many", 429);
  const user = await c.env.DB.prepare(`SELECT id, pass FROM users WHERE email=?`).bind(s.email).first<{ id: string; pass: string }>();
  if (!user || !(await checkPassword(String((await read(c)).password ?? ""), user.pass))) { await noteFailure(c.env, keys); return fail("password_wrong", 403); }
  await c.env.DB.prepare(`UPDATE users SET email_ok=1 WHERE id=?`).bind(user.id).run();
  if (s.invite) await acceptInvite(c.env, s.invite, { id: user.id, email: s.email });
  return c.json({ done: true, next: await link(c, s, user.id) });
});
