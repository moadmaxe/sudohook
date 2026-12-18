/**
 * Paid plans through Stripe: its own payment page (no card ever touches SudoHook), its customer portal to change card
 * or cancel, and a signed webhook that tells which plan a workspace has. Open only when both secrets are set:
 * STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET. Prices are sent with each payment, so nothing to create in Stripe.
 */
import { Hono } from "hono";
import { applyLimits, notePlan, RANK, setPlan } from "./plan";
import { fail, read } from "./util";
import { PLANS, type Ctx, type Env } from "./types";

/** Euro cents per month. The screens show the same numbers. */
export const PRICES: Record<string, number> = { essentials: 900, team: 1900 };
const NAMES: Record<string, string> = { essentials: "SudoHook Essentials", team: "SudoHook Team" };

export const billingOpen = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
/** True while the key is a test key: the screens then say that no real money moves. */
export const testMoney = (env: Env) => billingOpen(env) && /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY!.trim());

async function stripe(env: Env, path: string, params?: Record<string, string>, method = params ? "POST" : "GET") {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const body: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error("stripe", path, r.status, body?.error?.message);
    throw Object.assign(new Error("stripe"), { status: r.status });
  }
  return body;
}

export const billing = new Hono<Ctx>();

const monthly = (plan: string, prefix: string): Record<string, string> => ({
  [`${prefix}[currency]`]: "eur", [`${prefix}[unit_amount]`]: String(PRICES[plan]), [`${prefix}[recurring][interval]`]: "month",
});

/** The first paid plan: Stripe's own payment page shows the price and asks for the card. */
billing.post("/billing/checkout", async (c) => {
  if (!billingOpen(c.env)) return fail("payments_later", 403);
  if (c.get("role") !== "owner") return fail("forbidden", 403);
  const plan = String((await read(c)).plan);
  const ws = c.get("ws") as any, user = c.get("user"), origin = new URL(c.req.url).origin;
  if (!PRICES[plan] || ws.stripe_sub) return fail("bad_value"); // an existing subscription is changed, never doubled
  try {
    const session = await stripe(c.env, "checkout/sessions", {
      mode: "subscription",
      success_url: `${origin}/settings/billing?paid=1`,
      cancel_url: `${origin}/settings/billing`,
      client_reference_id: ws.id,
      ...(ws.stripe_customer ? { customer: ws.stripe_customer } : { customer_email: user.email }),
      "line_items[0][quantity]": "1", ...monthly(plan, "line_items[0][price_data]"), "line_items[0][price_data][product_data][name]": NAMES[plan],
      "metadata[ws]": ws.id, "metadata[plan]": plan,
      "subscription_data[metadata][ws]": ws.id, "subscription_data[metadata][plan]": plan,
    });
    return c.json({ url: session.url });
  } catch {
    return fail("payment_down", 502);
  }
});

/** One product per plan in Stripe, made the first time it is needed. */
async function product(env: Env, plan: string): Promise<string> {
  const id = `sudohook_${plan}`;
  try { await stripe(env, `products/${id}`); }
  catch (e: any) { if (e.status !== 404) throw e; await stripe(env, "products", { id, name: NAMES[plan] }); }
  return id;
}
const periodEnd = (sub: any) => Number(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? 0) * 1000;
const kindOf = (ws: any, plan: string) =>
  plan === ws.plan ? (ws.next_plan ? "resume" : "same") : RANK[plan] > RANK[ws.plan] ? "upgrade" : plan === "free" ? "cancel" : "downgrade";
/** The new price of the subscription's only line. */
async function priceParams(env: Env, ws: any, sub: any, plan: string, prefix: string): Promise<Record<string, string>> {
  return { [`${prefix}[id]`]: sub.items.data[0].id, ...monthly(plan, `${prefix}[price_data]`), [`${prefix}[price_data][product]`]: await product(env, plan) };
}

/** What a change would do, before anything happens: the money today, the date, and what would stop. */
billing.post("/billing/preview", async (c) => {
  if (!billingOpen(c.env)) return fail("payments_later", 403);
  if (c.get("role") !== "owner") return fail("forbidden", 403);
  const plan = String((await read(c)).plan);
  const ws = c.get("ws") as any;
  if (!(plan in RANK) || !ws.stripe_sub) return fail("bad_value");
  const kind = kindOf(ws, plan);
  try {
    const sub = await stripe(c.env, `subscriptions/${encodeURIComponent(ws.stripe_sub)}`);
    const now = Math.floor(Date.now() / 1000);
    let dueNow = 0;
    if (kind === "upgrade") {
      const bill = await stripe(c.env, "invoices/create_preview", {
        subscription: ws.stripe_sub, ...(await priceParams(c.env, ws, sub, plan, "subscription_details[items][0]")),
        "subscription_details[proration_behavior]": "always_invoice", "subscription_details[proration_date]": String(now),
        "subscription_details[cancel_at_period_end]": "false",
      });
      dueNow = Number(bill.amount_due);
    }
    const limit = PLANS[plan];
    const channels = (await c.env.DB.prepare(`SELECT name FROM channels WHERE workspace_id=? ORDER BY locked, position, created_at`).bind(ws.id).all<{ name: string }>()).results;
    const people = (await c.env.DB.prepare(`SELECT u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY (m.role='owner') DESC, m.locked, m.created_at`).bind(ws.id).all<{ name: string }>()).results;
    return c.json({
      kind, plan, dueNow, price: PRICES[plan] ?? 0, date: periodEnd(sub), prorationDate: now,
      channels: channels.slice(limit.channels).map((x) => x.name), people: people.slice(limit.members).map((x) => x.name),
      scheduled: limit.scheduled,
    });
  } catch {
    return fail("payment_down", 502);
  }
});

/** Upgrading charges the difference at once. Downgrading and cancelling wait for the end of the paid month. */
billing.post("/billing/change", async (c) => {
  if (!billingOpen(c.env)) return fail("payments_later", 403);
  if (c.get("role") !== "owner") return fail("forbidden", 403);
  const body = await read(c);
  const plan = String(body.plan);
  const ws = c.get("ws") as any;
  if (!(plan in RANK) || !ws.stripe_sub) return fail("bad_value");
  const kind = kindOf(ws, plan);
  if (kind === "same") return fail("bad_value");
  const path = `subscriptions/${encodeURIComponent(ws.stripe_sub)}`;
  const later = (next: string | null, date: number) => c.env.DB.prepare(`UPDATE workspaces SET next_plan=?, period_end=? WHERE id=?`).bind(next, date, ws.id).run();
  try {
    const sub = await stripe(c.env, path);
    const date = periodEnd(sub);
    if (kind === "upgrade") {
      if (sub.status === "past_due") return fail("payment_due", 402);
      const now = Math.floor(Date.now() / 1000), asked = Number(body.prorationDate);
      // error_if_incomplete: a refused card changes nothing at all.
      await stripe(c.env, path, {
        ...(await priceParams(c.env, ws, sub, plan, "items[0]")), "metadata[ws]": ws.id, "metadata[plan]": plan,
        proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete", cancel_at_period_end: "false",
        proration_date: String(asked > now - 900 && asked <= now ? asked : now),
      });
      await setPlan(c.env, ws.id, plan);
      return c.json({ kind });
    }
    // Written here first, so Stripe's message about this very change never takes the paid plan away early.
    await later(kind === "resume" ? null : plan, date);
    try {
      await stripe(c.env, path, kind === "cancel" ? { cancel_at_period_end: "true" } : {
        ...(await priceParams(c.env, ws, sub, plan, "items[0]")), "metadata[ws]": ws.id, "metadata[plan]": plan,
        proration_behavior: "none", cancel_at_period_end: "false",
      });
    } catch (e) {
      await later(ws.next_plan ?? null, ws.period_end ?? date);
      throw e;
    }
    return c.json({ kind, date });
  } catch (e: any) {
    return e.status === 402 ? fail("card_refused", 402) : fail("payment_down", 502);
  }
});

/** Stripe's own pages to change the card, get invoices or cancel. */
billing.post("/billing/portal", async (c) => {
  if (!billingOpen(c.env)) return fail("payments_later", 403);
  if (c.get("role") !== "owner") return fail("forbidden", 403);
  const ws = c.get("ws") as any;
  if (!ws.stripe_customer) return fail("not_found", 404);
  try {
    const s = await stripe(c.env, "billing_portal/sessions", { customer: ws.stripe_customer, return_url: `${new URL(c.req.url).origin}/settings/billing` });
    return c.json({ url: s.url });
  } catch {
    return fail("payment_down", 502);
  }
});

/** Before a workspace is deleted: nobody keeps paying for something that is gone. Throws if Stripe can't be told. */
export async function cancelSubscription(env: Env, wsId: string) {
  const ws = await env.DB.prepare(`SELECT stripe_sub FROM workspaces WHERE id=?`).bind(wsId).first<{ stripe_sub: string | null }>();
  if (!ws?.stripe_sub || !env.STRIPE_SECRET_KEY) return;
  await stripe(env, `subscriptions/${encodeURIComponent(ws.stripe_sub)}`, undefined, "DELETE");
}

async function signed(secret: string, header: string, body: string, now: number) {
  const parts = header.split(",").map((x) => x.split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!t || Math.abs(now / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`)));
  const want = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return parts.some(([k, v]) => k === "v1" && v?.length === want.length && [...v].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ want.charCodeAt(i)), 0) === 0);
}

/** POST /stripe/webhook: the only thing allowed to give or take away a paid plan. */
export async function stripeWebhook(env: Env, req: Request, now = Date.now()): Promise<Response> {
  if (!billingOpen(env)) return new Response("closed", { status: 404 });
  const body = await req.text();
  if (!(await signed(env.STRIPE_WEBHOOK_SECRET!, req.headers.get("Stripe-Signature") ?? "", body, now))) return new Response("bad signature", { status: 400 });
  const event = JSON.parse(body);
  const o = event.data?.object ?? {};
  const wsId = o.metadata?.ws, plan = o.metadata?.plan;
  if (!wsId || !PRICES[plan]) return new Response("ignored");
  const ws = await env.DB.prepare(`SELECT plan, next_plan, period_end, stripe_sub FROM workspaces WHERE id=?`).bind(wsId).first<any>();
  if (!ws) return new Response("ignored");

  if (event.type === "checkout.session.completed" && o.mode === "subscription" && o.payment_status !== "unpaid") {
    // Paid twice (two tabs): the older subscription is stopped, never billed in parallel.
    if (ws.stripe_sub && ws.stripe_sub !== o.subscription) await stripe(env, `subscriptions/${encodeURIComponent(ws.stripe_sub)}`, undefined, "DELETE").catch(() => {});
    await env.DB.prepare(`UPDATE workspaces SET plan=?, next_plan=NULL, stripe_customer=?, stripe_sub=? WHERE id=?`).bind(plan, o.customer, o.subscription, wsId).run();
    await notePlan(env, wsId, ws.plan, plan, "stripe");
    await applyLimits(env, wsId);
  } else if (event.type === "customer.subscription.updated" && ws.stripe_sub === o.id) {
    const date = periodEnd(o);
    const waiting = !!ws.next_plan && now < Number(ws.period_end);
    if (!["active", "trialing", "past_due"].includes(o.status)) await setPlan(env, wsId, "free");
    else if (o.cancel_at_period_end || o.cancel_at) {
      // Cancelled here or on Stripe's pages: everything stays until the paid month ends.
      await env.DB.prepare(`UPDATE workspaces SET next_plan=?, period_end=? WHERE id=?`).bind("free", Number(o.cancel_at ?? 0) * 1000 || date, wsId).run();
    } else if (waiting && RANK[plan] < RANK[ws.plan]) {
      await env.DB.prepare(`UPDATE workspaces SET next_plan=?, period_end=? WHERE id=?`).bind(plan, Number(ws.period_end), wsId).run();
    } else {
      await setPlan(env, wsId, plan);
      if (date) await env.DB.prepare(`UPDATE workspaces SET period_end=? WHERE id=?`).bind(date, wsId).run();
    }
  } else if (event.type === "customer.subscription.deleted" && ws.stripe_sub === o.id) {
    await env.DB.prepare(`UPDATE workspaces SET plan='free', next_plan=NULL, stripe_sub=NULL WHERE id=?`).bind(wsId).run();
    await notePlan(env, wsId, ws.plan, "free", "stripe");
    await applyLimits(env, wsId);
  }
  return new Response("ok");
}
