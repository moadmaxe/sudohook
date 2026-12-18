/**
 * The practice network: a pretend social network living inside SudoHook. It plays the other side of a real
 * connection: its own login and "Allow SudoHook?" page, codes, tokens that expire, refresh tokens that can be
 * revoked, a feed where published posts appear, and failures on demand. Nothing leaves the laptop.
 */
import { Hono } from "hono";
import "../../public/rules.js";
import { randomToken, sha256b64 } from "./crypto";
import { ProviderError } from "./errors";
import { parse, uid } from "./util";
import type { Env } from "./types";

const ACCESS_LIFE = 2 * 3600_000;
const REFRESH_LIFE = 60 * 86400_000;

export const PRACTICE_ACCOUNTS = [
  { id: "pr_fern", name: "Fern & Fable Bakery", handle: "fernfable", color: "#c9784a" },
  { id: "pr_north", name: "Northwind Cycles", handle: "northwind", color: "#3f7d6e" },
  { id: "pr_lumen", name: "Lumen Studio", handle: "lumen.studio", color: "#6a5acd" },
];
const account = (id: string) => PRACTICE_ACCOUNTS.find((a) => a.id === id);
const avatarUrl = (id: string) => `/practice/avatar/${id}.svg`;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function issue(env: Env, accounts: string[]) {
  const now = Date.now();
  const access = "pa_" + randomToken(24), refresh = "pr_" + randomToken(24);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO practice_tokens (token, accounts, kind, expires_at) VALUES (?,?,?,?)`).bind(access, JSON.stringify(accounts), "access", now + ACCESS_LIFE),
    env.DB.prepare(`INSERT INTO practice_tokens (token, accounts, kind, expires_at) VALUES (?,?,?,?)`).bind(refresh, JSON.stringify(accounts), "refresh", now + REFRESH_LIFE),
  ]);
  return { access, refresh, expiresAt: now + ACCESS_LIFE };
}
export const issueForDemo = issue;

async function valid(env: Env, token: string, kind: string) {
  const t = await env.DB.prepare(`SELECT * FROM practice_tokens WHERE token=? AND kind=?`).bind(token, kind).first<any>();
  if (!t || t.revoked || t.expires_at < Date.now()) return null;
  return parse<string[]>(t.accounts, []);
}

/** SudoHook's side of the practice network: the same shape every real network will have. */
export const practice = {
  id: "practice",
  ready: () => true,
  authorizeUrl(_env: Env, o: { origin: string; state: string; redirectUri: string; challenge: string }) {
    const q = new URLSearchParams({ client_id: "sudohook", response_type: "code", scope: "publish insights", state: o.state, redirect_uri: o.redirectUri, code_challenge: o.challenge, code_challenge_method: "S256" });
    return `${o.origin}/practice/authorize?${q}`;
  },
  async exchange(env: Env, o: { code: string; redirectUri: string; verifier: string }) {
    const row = await env.DB.prepare(`SELECT * FROM practice_codes WHERE code=?`).bind(o.code).first<any>();
    await env.DB.prepare(`DELETE FROM practice_codes WHERE code=?`).bind(o.code).run();
    if (!row || row.expires_at < Date.now() || row.redirect !== o.redirectUri || row.challenge !== (await sha256b64(o.verifier)))
      throw new ProviderError("auth", "The practice network refused the login code.");
    const ids = parse<string[]>(row.accounts, []);
    const tokens = await issue(env, ids);
    return { tokens, accounts: ids.map((id) => ({ id, name: account(id)!.name, handle: account(id)!.handle, avatar: avatarUrl(id) })) };
  },
  async refresh(env: Env, refreshToken: string) {
    const ids = await valid(env, refreshToken, "refresh");
    if (!ids) throw new ProviderError("auth", "The practice network no longer accepts this login.");
    const t = await issue(env, ids);
    await env.DB.prepare(`UPDATE practice_tokens SET revoked=1 WHERE token=?`).bind(refreshToken).run(); // refresh tokens are single use
    return t;
  },
  async publish(env: Env, o: { tokens: { access: string }; accountId: string; text: string; options: Record<string, any>; media: { id: string; mime: string; width?: number; height?: number; duration?: number; size?: number }[] }) {
    const ids = await valid(env, o.tokens.access, "access");
    if (!ids?.includes(o.accountId)) throw new ProviderError("auth", "The practice network says this login expired.");
    const state = await env.DB.prepare(`SELECT fail_next FROM practice_state WHERE account_id=?`).bind(o.accountId).first<any>();
    if (state?.fail_next) {
      await env.DB.prepare(`UPDATE practice_state SET fail_next=0 WHERE account_id=?`).bind(o.accountId).run();
      throw new ProviderError("rejected", "The practice network refused this post (the test failure you asked for).");
    }
    if (/#fail\b/i.test(o.text)) throw new ProviderError("rejected", "The practice network refused this post because it contains #fail.");
    const problems = globalThis.SH_RULES.blocking(globalThis.SH_RULES.check("practice", "post", { text: o.text, media: o.media }));
    if (problems.length) throw new ProviderError("rejected", `The practice network refused this post (${problems[0].key}).`);
    const id = uid();
    await env.DB.prepare(`INSERT INTO practice_feed (id, account_id, text, media, options, created_at) VALUES (?,?,?,?,?,?)`)
      .bind(id, o.accountId, o.text, JSON.stringify(o.media.map((m) => ({ id: m.id, mime: m.mime }))), JSON.stringify(o.options ?? {}), Date.now()).run();
    return { id, url: `/practice/feed/${o.accountId}#p-${id}` };
  },
};

/** Test-mode switches, so every failure can be tried on purpose. */
export async function practiceTest(env: Env, accountId: string, action: string) {
  const like = `%"${accountId}"%`;
  if (action === "expire") await env.DB.prepare(`UPDATE practice_tokens SET expires_at=? WHERE kind='access' AND accounts LIKE ?`).bind(Date.now() - 1000, like).run();
  else if (action === "revoke") await env.DB.prepare(`UPDATE practice_tokens SET revoked=1 WHERE accounts LIKE ?`).bind(like).run();
  else if (action === "fail_next") await env.DB.prepare(`INSERT INTO practice_state (account_id, fail_next) VALUES (?,1) ON CONFLICT(account_id) DO UPDATE SET fail_next=1`).bind(accountId).run();
  else return false;
  return true;
}

/* ---------- the practice network's own pages (it looks like another website on purpose) ---------- */
const page = (title: string, body: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Practice network</title><style>
*{box-sizing:border-box;margin:0}body{font:15px/1.5 system-ui,"Segoe UI",sans-serif;background:#eef0fb;color:#1d2140;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:40px 16px}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:19px;color:#3b46c4;margin-bottom:22px}.brand i{width:30px;height:30px;border-radius:9px;background:#5b6cf0;display:grid;place-items:center;color:#fff;font-style:normal}
.card{background:#fff;border-radius:16px;box-shadow:0 10px 40px rgba(40,50,120,.12);padding:28px;width:100%;max-width:440px}
h1{font-size:20px;margin-bottom:6px}p{color:#565b7d}.app{display:flex;gap:12px;align-items:center;margin:18px 0;padding:12px;border-radius:12px;background:#f5f6fd}
.app b{display:block}.app span{color:#6a6f93;font-size:13px}ul{margin:10px 0 18px 18px;color:#3d4166}
label.acc{display:flex;align-items:center;gap:12px;padding:10px;border:1.5px solid #dde0f3;border-radius:12px;margin-bottom:8px;cursor:pointer}label.acc:hover{border-color:#5b6cf0}
label.acc img{width:38px;height:38px;border-radius:50%}label.acc small{display:block;color:#6a6f93}input[type=checkbox]{width:18px;height:18px;accent-color:#5b6cf0;margin-left:auto}
.btns{display:flex;gap:10px;margin-top:18px}button{flex:1;height:44px;border-radius:12px;border:0;font:inherit;font-weight:700;cursor:pointer}.allow{background:#5b6cf0;color:#fff}.deny{background:#eceefa;color:#3d4166}
.note{font-size:12.5px;color:#8a8fb0;margin-top:16px;text-align:center}.post{border-top:1px solid #eceefa;padding:16px 0}.post:first-child{border:0}.post time{font-size:12.5px;color:#8a8fb0}
.post .pics{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px;margin-top:8px}.post img,.post video{width:100%;border-radius:10px;aspect-ratio:1;object-fit:cover;background:#eef}
.who{display:flex;gap:12px;align-items:center;margin-bottom:10px}.who img{width:54px;height:54px;border-radius:50%}
</style></head><body><div class="brand"><i>P</i>Practice network</div>${body}<p class="note">A pretend network for testing SudoHook. Nothing here is public.</p></body></html>`;

export const practiceSite = new Hono<{ Bindings: Env }>();

practiceSite.get("/avatar/:file", (c) => {
  const a = account(c.req.param("file").replace(/\.svg$/, ""));
  const letters = (a?.name ?? "P").split(/\s+/).filter((w) => /\w/.test(w)).slice(0, 2).map((w) => w[0]).join("");
  return c.body(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="${a?.color ?? "#5b6cf0"}"/><text x="40" y="51" font-family="Segoe UI,Arial" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">${esc(letters)}</text></svg>`,
    200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
});

function okRedirect(c: any, redirect: string) {
  try { const u = new URL(redirect); return u.origin === new URL(c.req.url).origin && u.pathname === "/connect/callback"; } catch { return false; }
}

practiceSite.get("/authorize", (c) => {
  const q = c.req.query();
  if (q.client_id !== "sudohook" || !q.state || !q.code_challenge || !okRedirect(c, q.redirect_uri ?? ""))
    return c.html(page("Error", `<div class="card"><h1>This link is not valid</h1><p>Go back to SudoHook and press Connect again.</p></div>`), 400);
  const hidden = ["state", "redirect_uri", "code_challenge"].map((k) => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join("");
  const accounts = PRACTICE_ACCOUNTS.map((a, i) => `<label class="acc"><img src="${avatarUrl(a.id)}" alt=""><span><b>${esc(a.name)}</b><small>@${esc(a.handle)}</small></span><input type="checkbox" name="account" value="${a.id}" ${i === 0 ? "checked" : ""}></label>`).join("");
  return c.html(page("Allow SudoHook", `<form class="card" method="post" action="/practice/authorize">${hidden}
    <h1>Allow SudoHook to post for you?</h1><p>You are logged in to the practice network as <b>demo@practice</b>.</p>
    <div class="app"><img src="/icon.svg" width="40" height="40" alt=""><div><b>SudoHook</b><span>wants to:</span></div></div>
    <ul><li>publish posts on the accounts you choose</li><li>read the numbers of those posts</li></ul>
    <p style="margin-bottom:8px;font-weight:600;color:#1d2140">Choose the accounts</p>${accounts}
    <div class="btns"><button class="deny" name="decision" value="deny">Cancel</button><button class="allow" name="decision" value="allow">Allow</button></div></form>`));
});

practiceSite.post("/authorize", async (c) => {
  const f = await c.req.parseBody({ all: true });
  const redirect = String(f.redirect_uri ?? "");
  if (!okRedirect(c, redirect)) return c.text("Bad request", 400);
  const back = new URL(redirect);
  back.searchParams.set("state", String(f.state ?? ""));
  const chosen = [f.account].flat().map(String).filter((id) => account(id));
  if (f.decision !== "allow" || !chosen.length) {
    back.searchParams.set("error", "access_denied");
    return c.redirect(back.toString(), 302);
  }
  const code = randomToken(18);
  await c.env.DB.prepare(`INSERT INTO practice_codes (code, accounts, challenge, redirect, expires_at) VALUES (?,?,?,?,?)`)
    .bind(code, JSON.stringify(chosen), String(f.code_challenge ?? ""), redirect, Date.now() + 10 * 60_000).run();
  back.searchParams.set("code", code);
  return c.redirect(back.toString(), 302);
});

/** The account's public page on the practice network: where published posts land. */
practiceSite.get("/feed/:account", async (c) => {
  const a = account(c.req.param("account"));
  if (!a) return c.notFound();
  const rows = (await c.env.DB.prepare(`SELECT * FROM practice_feed WHERE account_id=? ORDER BY created_at DESC LIMIT 100`).bind(a.id).all<any>()).results;
  const posts = rows.map((p) => {
    const media = parse<{ id: string; mime: string }[]>(p.media, []);
    const pics = media.length ? `<div class="pics">${media.map((m) => m.mime.startsWith("video") ? `<video src="/api/media/${esc(m.id)}" controls muted></video>` : `<img src="/api/media/${esc(m.id)}" alt="">`).join("")}</div>` : "";
    return `<div class="post" id="p-${esc(p.id)}"><time>${new Date(p.created_at).toUTCString()}</time><p style="color:#1d2140;white-space:pre-wrap">${esc(p.text)}</p>${pics}</div>`;
  }).join("") || `<p>Nothing published yet.</p>`;
  return c.html(page(a.name, `<div class="card" style="max-width:560px"><div class="who"><img src="${avatarUrl(a.id)}" alt=""><div><h1>${esc(a.name)}</h1><p>@${esc(a.handle)} · ${rows.length} posts</p></div></div>${posts}</div>`));
});
