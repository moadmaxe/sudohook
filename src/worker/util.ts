import type { Context } from "hono";
import type { Ctx, Role } from "./types";

/** An error the browser translates: `code` is a key of its dictionary (err.<code>), `vars` fill it in. */
export const fail = (code: string, status = 400, vars: Record<string, unknown> = {}) => Response.json({ error: code, vars }, { status });
export const uid = () => crypto.randomUUID();
export const read = async (c: Context<Ctx>): Promise<any> => (await c.req.json().catch(() => null)) ?? {};
export const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
export const parse = <T>(s: unknown, fallback: T): T => { try { const v = JSON.parse(String(s)); return v ?? fallback; } catch { return fallback; } };
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** Who may do what. contributor = "Editor (needs approval)". */
const RANK: Record<Role, number> = { contributor: 1, editor: 2, admin: 3, owner: 4 };
export const atLeast = (role: Role, need: Role) => RANK[role] >= RANK[need];

/** Channels this member may use: owners and admins always all of them. An AI never any YouTube channel (internal.ts NO_AI). */
export function mayUse(c: Context<Ctx>, channelId: string) {
  if (c.get("ai") && (c.get("aiBlocked") ?? []).includes(channelId)) return false;
  const access = c.get("access");
  return atLeast(c.get("role"), "admin") || !access || access.includes(channelId);
}
