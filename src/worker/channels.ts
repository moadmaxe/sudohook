/** Connected channels: connect through the network's own login (OAuth + PKCE), refresh, settings, posting times, queue. */
import { Hono } from "hono";
import { randomToken, seal, sha256b64, unseal } from "./crypto";
import { ProviderError } from "./errors";
import { practiceTest } from "./practice";
import { PROVIDERS, RULES, type Provider, type RemoteAccount, type TokenSet } from "./providers";
import { reflow, shuffled } from "./queue";
import { bestTimes } from "./best-times";
import { applyLimits } from "./plan";
import { networkOff } from "./site";
import { TIME, validZone } from "./time";
import { atLeast, fail, mayUse, read, uid } from "./util";
import { PLANS, type Ctx, type Env } from "./types";

const ALL_DAYS = 127;

export const channels = new Hono<Ctx>();

/** The channel list, never with tokens. */
export async function listChannels(env: Env, workspaceId: string) {
  const db = env.DB;
  const [rows, times, members, queued] = await db.batch<any>([
    db.prepare(`SELECT id, provider, account_id, name, handle, avatar, status, error, timezone, paused, locked, position, demo, token_expires_at, created_at, pin_remind FROM channels WHERE workspace_id=? ORDER BY position, created_at`).bind(workspaceId),
    db.prepare(`SELECT t.id, t.channel_id, t.days, t.time FROM posting_times t JOIN channels ch ON ch.id=t.channel_id WHERE ch.workspace_id=? ORDER BY t.time`).bind(workspaceId),
    db.prepare(`SELECT role, channels FROM members WHERE workspace_id=?`).bind(workspaceId),
    db.prepare(`SELECT channel_id, COUNT(*) AS n FROM posts WHERE workspace_id=? AND status IN ('scheduled','pending') GROUP BY channel_id`).bind(workspaceId),
  ]);
  return rows.results.map((ch: any) => ({
    ...ch, paused: !!ch.paused, locked: !!ch.locked, demo: !!ch.demo, pin_remind: !!ch.pin_remind,
    times: times.results.filter((t: any) => t.channel_id === ch.id).map(({ channel_id, ...t }: any) => t),
    members: members.results.filter((m: any) => m.role === "owner" || m.role === "admin" || !m.channels || JSON.parse(m.channels).includes(ch.id)).length,
    scheduled: queued.results.find((q: any) => q.channel_id === ch.id)?.n ?? 0,
  }));
}

channels.get("/channels", async (c) => {
  const list = await listChannels(c.env, c.get("ws").id);
  return c.json({ channels: list.filter((ch) => mayUse(c, ch.id)) });
});

/** The networks in the "Connect channel" picker and whether each one can be connected yet. */
/** Built but not open yet: the owner decides when they go live. */
const list = (v?: string) => String(v ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
const LATER = (c: any) => list(c.env.HIDDEN_NETWORKS);
const later = (c: any, id: string) => !isTester(c) && LATER(c).includes(id);
/** Coded and keys set, but the network has not approved SudoHook yet, so only testers can connect them.
 *  Take a name out of this list on the day its approval arrives. */
const WAITING = (c: any) => list(c.env.WAITING_NETWORKS); // e.g. "instagram,facebook,threads" during Meta's app review
const closed = (c: any, id: string) => !isTester(c) && (id === "practice" || WAITING(c).includes(id));
/** The owner's own accounts (TESTER_EMAILS), and test mode on the laptop: they can try everything. */
export const isTester = (c: any) => c.env.LOCAL === "1" ||
  String(c.env.TESTER_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean).includes(String(c.get("user")?.email ?? "").toLowerCase());

/** The settings a network needs on this server (docs/networks.md). Names only, never values. */
const NEEDS: Record<string, string[]> = {
  youtube: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], instagram: ["META_APP_ID", "META_APP_SECRET", "INSTAGRAM_CONFIG_ID"],
  facebook: ["META_APP_ID", "META_APP_SECRET", "FACEBOOK_CONFIG_ID"], threads: ["THREADS_APP_ID", "THREADS_APP_SECRET"],
  linkedin: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"], pinterest: ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET"],
  tiktok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"], x: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
};
const needs = (c: any, id: string) => (PROVIDERS[id].ready(c.env) || !NEEDS[id] ? null : NEEDS[id].filter((n) => !c.env[n]));

channels.get("/providers", (c) => c.json({
  // The practice network is a testing tool: nobody else even sees it.
  providers: Object.entries(RULES.NETWORKS).filter(([id]) => !later(c, id) && !(id === "practice" && closed(c, id))).map(([id, n]) => ({ id, name: n.name, ready: PROVIDERS[id].ready(c.env) && !closed(c, id), kind: PROVIDERS[id].kind ?? "oauth", setup: RULES.SETUP[id] ?? null, needs: needs(c, id) })),
}));

const origin = (c: any) => new URL(c.req.url).origin;

/** A network's refusal while connecting, shown right away. */
function providerFail(e: unknown) {
  if (!(e instanceof ProviderError)) throw e;
  if (e.code) return fail(e.code);
  return e.kind === "temporary" ? fail("network_down", 502) : fail("network_refused", 400, { reason: e.message });
}

/** Step 1: send the person to the network's login page. */
channels.post("/channels/connect", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const b = await read(c);
  if (later(c, String(b.provider))) return fail("not_found", 404);
  const provider = PROVIDERS[String(b.provider)];
  if (!provider) return fail("bad_value");
  if (!provider.ready(c.env) || closed(c, provider.id)) return fail("provider_not_ready");
  if (await networkOff(c.env, provider.id)) return fail("network_off", 503);
  if (provider.kind === "password") return c.json({ login: provider.id });
  const instance = String(b.instance ?? "").trim().slice(0, 200);
  if (provider.needsInstance && !instance) return c.json({ instance: provider.id });
  const ws = c.get("ws");
  const state = randomToken(18), verifier = randomToken(32);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM oauth_states WHERE created_at<?`).bind(Date.now() - 3600_000),
    c.env.DB.prepare(`INSERT INTO oauth_states (id, workspace_id, user_id, provider, verifier, created_at, extra) VALUES (?,?,?,?,?,?,?)`).bind(state, ws.id, c.get("user").id, provider.id, verifier, Date.now(), instance || null),
  ]);
  try {
    const url = await provider.authorizeUrl(c.env, { origin: origin(c), state, redirectUri: `${origin(c)}/connect/callback`, challenge: await sha256b64(verifier), instance });
    return c.json({ url });
  } catch (e) { return providerFail(e); }
});

/** Step 2: the network sends the person back here with a code; it becomes tokens, stored encrypted. Same path for "Refresh". */
export async function connectCallback(c: any) {
  const q = c.req.query();
  const back = (params: Record<string, string>) => c.redirect(`/settings/channels?${new URLSearchParams(params)}`, 302);
  const st = q.state ? await c.env.DB.prepare(`SELECT * FROM oauth_states WHERE id=? AND created_at>?`).bind(q.state, Date.now() - 3600_000).first() : null;
  if (!st || st.user_id !== c.get("user").id) return back({ error: "state" });
  await c.env.DB.prepare(`DELETE FROM oauth_states WHERE id=?`).bind(q.state).run();
  if (q.error) return back({ error: q.error === "access_denied" ? "denied" : "network" });
  const provider = PROVIDERS[st.provider];
  let got;
  try { got = await provider.exchange(c.env, { code: String(q.code ?? ""), redirectUri: `${origin(c)}/connect/callback`, verifier: st.verifier, instance: st.extra ?? undefined }); }
  catch (e) { console.error("connect", provider.id, e instanceof Error ? e.message : e); return back({ error: "network" }); }
  const n = await saveAccounts(c.env, st.workspace_id, provider, got);
  return back({ added: String(n.added), refreshed: String(n.refreshed), skipped: String(n.skipped) });
}

/** The accounts a login gave: new ones become channels (within the plan's limit), known ones get the new login. */
async function saveAccounts(env: Env, workspaceId: string, provider: Provider, got: { tokens: TokenSet; accounts: RemoteAccount[] }) {
  const db = env.DB;
  const ws = await db.prepare(`SELECT * FROM workspaces WHERE id=?`).bind(workspaceId).first<any>();
  const limit = (PLANS[ws.plan] ?? PLANS.free).channels;
  let added = 0, refreshed = 0, skipped = 0;
  for (const a of got.accounts) {
    const own = a.tokens ?? got.tokens;
    const token = await seal(env, own.access), refresh = await seal(env, own.refresh);
    const old = await db.prepare(`SELECT id FROM channels WHERE workspace_id=? AND provider=? AND account_id=?`).bind(ws.id, provider.id, a.id).first<any>();
    if (old) {
      await db.prepare(`UPDATE channels SET token=?, refresh=?, token_expires_at=?, status='ok', error=NULL, name=?, handle=?, avatar=? WHERE id=?`)
        .bind(token, refresh, own.expiresAt ?? null, a.name, a.handle, a.avatar, old.id).run();
      refreshed++;
      continue;
    }
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM channels WHERE workspace_id=?`).bind(ws.id).first<any>();
    if (n.n >= limit) { skipped++; continue; }
    const id = uid();
    await db.batch([
      db.prepare(`INSERT INTO channels (id, workspace_id, provider, account_id, name, handle, avatar, token, refresh, token_expires_at, timezone, position, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, ws.id, provider.id, a.id, a.name, a.handle, a.avatar, token, refresh, own.expiresAt ?? null, ws.timezone, n.n, Date.now()),
      ...bestTimes(provider.id).map((t) => db.prepare(`INSERT INTO posting_times (id, channel_id, days, time) VALUES (?,?,?,?)`).bind(uid(), id, t.days, t.time)),
    ]);
    added++;
  }
  return { added, refreshed, skipped };
}

/** Networks without a login page (Bluesky, Discord, Telegram): the person types a key the network
 *  made. What is kept is encrypted (see each connector). Same path to reconnect an account. */
channels.post("/channels/connect-password", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const b = await read(c);
  if (later(c, String(b.provider))) return fail("not_found", 404);
  const provider = PROVIDERS[String(b.provider)];
  if (!provider?.login) return fail("bad_value");
  if (closed(c, provider.id)) return fail("provider_not_ready");
  if (await networkOff(c.env, provider.id)) return fail("network_off", 503);
  const identifier = String(b.identifier ?? "").trim().slice(0, 253), password = String(b.password ?? "").slice(0, 250);
  if (!password || (!identifier && provider.id !== "discord")) return fail("login_fields");
  let got;
  try { got = await provider.login(c.env, { identifier, password, service: String(b.service ?? "").slice(0, 200) }); }
  catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.code) return fail(e.code);
    return e.kind === "temporary" ? fail("network_down", 502) : fail("network_refused", 400, { reason: e.message });
  }
  return c.json(await saveAccounts(c.env, c.get("ws").id, provider, got));
});


async function own(c: any) {
  const ch = await c.env.DB.prepare(`SELECT * FROM channels WHERE id=? AND workspace_id=?`).bind(c.req.param("id"), c.get("ws").id).first();
  return ch && mayUse(c, ch.id) ? ch : null;
}

/** "Refresh": quietly with the refresh token if it still works, else back through the network's login. */
channels.post("/channels/:id/refresh", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  if (ch.demo) {
    await c.env.DB.prepare(`UPDATE channels SET status='ok', error=NULL WHERE id=?`).bind(ch.id).run();
    return c.json({ ok: true });
  }
  const provider = PROVIDERS[ch.provider];
  const r = await unseal(c.env, ch.refresh);
  if (r) {
    try {
      const t = await provider.refresh(c.env, r);
      await c.env.DB.prepare(`UPDATE channels SET token=?, refresh=?, token_expires_at=?, status='ok', error=NULL WHERE id=?`)
        .bind(await seal(c.env, t.access), await seal(c.env, t.refresh ?? r), t.expiresAt ?? null, ch.id).run();
      return c.json({ ok: true });
    } catch (e) { if (!(e instanceof ProviderError)) throw e; }
  }
  if (provider.kind === "password") return c.json({ login: ch.provider, handle: ch.handle });
  const state = randomToken(18), verifier = randomToken(32);
  const instance = provider.needsInstance ? String(ch.handle ?? "").split("@").pop() : "";
  await c.env.DB.prepare(`INSERT INTO oauth_states (id, workspace_id, user_id, provider, verifier, created_at, extra) VALUES (?,?,?,?,?,?,?)`).bind(state, ch.workspace_id, c.get("user").id, ch.provider, verifier, Date.now(), instance || null).run();
  try { return c.json({ url: await provider.authorizeUrl(c.env, { origin: origin(c), state, redirectUri: `${origin(c)}/connect/callback`, challenge: await sha256b64(verifier), instance }) }); }
  catch (e) { return providerFail(e); }
});

channels.patch("/channels/:id", async (c) => {
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const b = await read(c);
  if (b.timezone !== undefined) {
    if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
    if (!validZone(b.timezone)) return fail("zone_bad");
    await c.env.DB.prepare(`UPDATE channels SET timezone=? WHERE id=?`).bind(b.timezone, ch.id).run();
    await reflow(c.env, ch.id);
  }
  if (typeof b.pinRemind === "boolean") {
    if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
    await c.env.DB.prepare(`UPDATE channels SET pin_remind=? WHERE id=?`).bind(b.pinRemind ? 1 : 0, ch.id).run();
  }
  if (typeof b.paused === "boolean") {
    if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
    await c.env.DB.prepare(`UPDATE channels SET paused=? WHERE id=?`).bind(b.paused ? 1 : 0, ch.id).run();
  }
  return c.json({ ok: true });
});

/** Disconnect: the channel and its posts in SudoHook go; nothing is deleted on the network itself. */
channels.delete("/channels/:id", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const db = c.env.DB;
  // Give the permission back to the network, unless the same account is still connected somewhere else.
  const revoke = PROVIDERS[ch.provider]?.revoke;
  if (revoke && !(await db.prepare(`SELECT 1 FROM channels WHERE provider=? AND account_id=? AND id<>? LIMIT 1`).bind(ch.provider, ch.account_id, ch.id).first())) {
    const token = (await unseal(c.env, ch.refresh)) ?? (await unseal(c.env, ch.token));
    if (token) await revoke(c.env, token).catch(() => {}); // the network being down never blocks a disconnect
  }
  const keys = (await db.prepare(`SELECT DISTINCT m.r2_key FROM media m JOIN posts p ON p.id=m.post_id WHERE p.channel_id=?`).bind(ch.id).all<{ r2_key: string }>()).results;
  const sub = `SELECT id FROM posts WHERE channel_id=?`;
  await db.batch([
    db.prepare(`DELETE FROM media WHERE post_id IN (${sub})`).bind(ch.id),
    db.prepare(`DELETE FROM post_tags WHERE post_id IN (${sub})`).bind(ch.id),
    db.prepare(`DELETE FROM metrics WHERE post_id IN (${sub})`).bind(ch.id),
    db.prepare(`DELETE FROM comments WHERE channel_id=?`).bind(ch.id),
    db.prepare(`DELETE FROM posts WHERE channel_id=?`).bind(ch.id),
    db.prepare(`DELETE FROM posting_times WHERE channel_id=?`).bind(ch.id),
    db.prepare(`DELETE FROM channels WHERE id=?`).bind(ch.id),
  ]);
  await applyLimits(c.env, ch.workspace_id); // a freed spot goes to a channel that was waiting
  for (const k of keys) if (!(await db.prepare(`SELECT 1 FROM media WHERE r2_key=? LIMIT 1`).bind(k.r2_key).first())) { await c.env.MEDIA.delete(k.r2_key); await c.env.MEDIA.delete(`${k.r2_key}.thumb`); }
  return c.json({ ok: true });
});

channels.post("/channels/order", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const b = await read(c);
  const ids: string[] = Array.isArray(b.ids) ? b.ids : [];
  await c.env.DB.batch(ids.slice(0, 200).map((id, i) => c.env.DB.prepare(`UPDATE channels SET position=? WHERE id=? AND workspace_id=?`).bind(i, String(id), c.get("ws").id)));
  return c.json({ ok: true });
});

/* ---------- posting times ---------- */
function cleanTime(b: any) {
  const days = Number(b.days);
  if (!Number.isInteger(days) || days < 1 || days > ALL_DAYS) return "days_needed";
  if (typeof b.time !== "string" || !TIME.test(b.time)) return "time_bad";
  return { days, time: b.time };
}

/** After a smaller plan: choose which channels stay active. This one comes back, the other one waits. */
channels.post("/channels/:id/activate", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ch = await own(c);
  const other = await c.env.DB.prepare(`SELECT id FROM channels WHERE id=? AND workspace_id=? AND locked=0`).bind(String((await read(c)).instead), c.get("ws").id).first<{ id: string }>();
  if (!ch?.locked || !other) return fail("bad_value");
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE channels SET locked=0 WHERE id=?`).bind(ch.id),
    c.env.DB.prepare(`UPDATE channels SET locked=1 WHERE id=?`).bind(other.id),
  ]);
  return c.json({ ok: true });
});

/** Replaces the channel's posting times with the best ones for its network. */
channels.post("/channels/:id/times/best", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM posting_times WHERE channel_id=?`).bind(ch.id),
    ...bestTimes(ch.provider).map((t) => c.env.DB.prepare(`INSERT INTO posting_times (id, channel_id, days, time) VALUES (?,?,?,?)`).bind(uid(), ch.id, t.days, t.time)),
  ]);
  await reflow(c.env, ch.id);
  return c.json({ ok: true });
});

channels.post("/channels/:id/times", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const t = cleanTime(await read(c));
  if (typeof t === "string") return fail(t);
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM posting_times WHERE channel_id=?`).bind(ch.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 50) return fail("too_many_times");
  // Same hour already there: add the days to it instead of a second row.
  const same = await c.env.DB.prepare(`SELECT id, days FROM posting_times WHERE channel_id=? AND time=?`).bind(ch.id, t.time).first<{ id: string; days: number }>();
  if (same) await c.env.DB.prepare(`UPDATE posting_times SET days=? WHERE id=?`).bind(same.days | t.days, same.id).run();
  else await c.env.DB.prepare(`INSERT INTO posting_times (id, channel_id, days, time) VALUES (?,?,?,?)`).bind(uid(), ch.id, t.days, t.time).run();
  await reflow(c.env, ch.id);
  return c.json({ ok: true }, 201);
});

channels.put("/channels/:id/times/:tid", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const t = cleanTime(await read(c));
  if (typeof t === "string") return fail(t);
  const r = await c.env.DB.prepare(`UPDATE posting_times SET days=?, time=? WHERE id=? AND channel_id=?`).bind(t.days, t.time, c.req.param("tid"), ch.id).run();
  if (!r.meta.changes) return fail("not_found", 404);
  await reflow(c.env, ch.id);
  return c.json({ ok: true });
});

channels.delete("/channels/:id/times/:tid", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  await c.env.DB.prepare(`DELETE FROM posting_times WHERE id=? AND channel_id=?`).bind(c.req.param("tid"), ch.id).run();
  await reflow(c.env, ch.id);
  return c.json({ ok: true });
});

/** Remove every posting time at once (Buffer's "Clear all posting times"). */
channels.delete("/channels/:id/times", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  await c.env.DB.prepare(`DELETE FROM posting_times WHERE channel_id=?`).bind(ch.id).run();
  return c.json({ ok: true });
});

/* ---------- the queue ---------- */
channels.post("/channels/:id/shuffle", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const ids = (await c.env.DB.prepare(`SELECT id FROM posts WHERE channel_id=? AND queued=1 AND status IN ('scheduled','pending')`).bind(ch.id).all<{ id: string }>()).results.map((r) => r.id);
  await reflow(c.env, ch.id, shuffled(ids));
  return c.json({ ok: true });
});

channels.post("/channels/:id/queue-order", async (c) => {
  if (!atLeast(c.get("role"), "editor")) return fail("forbidden", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const b = await read(c);
  if (!Array.isArray(b.ids)) return fail("bad_value");
  await reflow(c.env, ch.id, b.ids.map(String));
  return c.json({ ok: true });
});

/** Test mode: make the practice network fail on purpose (expired login, removed access, refused post). */
channels.post("/channels/:id/test", async (c) => {
  if (c.env.LOCAL !== "1") return fail("test_only", 403);
  const ch = await own(c);
  if (!ch) return fail("not_found", 404);
  const action = String((await read(c)).action);
  if (ch.demo || ch.provider !== "practice") {
    if (action !== "revoke") return fail("bad_value");
    await c.env.DB.prepare(`UPDATE channels SET status='needs_refresh', error='Login expired (test)' WHERE id=?`).bind(ch.id).run();
    return c.json({ ok: true });
  }
  if (!(await practiceTest(c.env, ch.account_id, action))) return fail("bad_value");
  if (action === "expire") await c.env.DB.prepare(`UPDATE channels SET token_expires_at=? WHERE id=?`).bind(Date.now() - 1000, ch.id).run();
  return c.json({ ok: true });
});
