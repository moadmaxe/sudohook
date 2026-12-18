/** Calls one of the app's own routes from inside, as a given person: the same rules as the app's pages. */
import { Hono } from "hono";
import type { Ctx, Env, Role, User, Workspace } from "./types";

/** Networks an AI (the MCP connector, or anything else that comes in with a token) can never see or touch.
 *  YouTube: Google's API rules (III.I.15, III.I.2, III.C.3) - everything for YouTube is written and approved by the
 *  person on the SudoHook website. Enforced here, on the server, for every route an AI reaches. */
export const NO_AI = ["youtube"];
export const aiBlockedIds = async (env: Env, ws: string) =>
  (await env.DB.prepare(`SELECT id FROM channels WHERE workspace_id=? AND provider IN (${NO_AI.map(() => "?").join(",")})`).bind(ws, ...NO_AI).all<{ id: string }>()).results.map((r) => r.id);

export interface Who { user: User; ws: Workspace; role: Role; access: string[] | null; ai?: { id: string; name: string } }

export async function callApp(routes: Hono<Ctx>[], env: Env, ctx: ExecutionContext, origin: string, who: Who, path: string, method = "GET", body?: unknown) {
  const app = new Hono<Ctx>();
  const blocked = who.ai ? await aiBlockedIds(env, who.ws.id) : undefined;
  app.use("*", async (c, next) => {
    c.set("user", who.user); c.set("ws", who.ws); c.set("role", who.role); c.set("access", who.access);
    if (who.ai) { c.set("ai", who.ai); c.set("aiBlocked", blocked ?? []); }
    await next();
  });
  for (const r of routes) app.route("/api", r);
  const res = await app.request(`${origin}/api${path}`, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined }, env, ctx);
  const data: any = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}
