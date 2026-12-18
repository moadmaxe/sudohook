/** Settings the owner changes from the control room (the ADMIN_HOST address): a message to every client, networks switched off. */
import type { Env } from "./types";

export type Banner = { text: string; kind: "info" | "warn" } | null;
export type Site = { banner: Banner; networksOff: string[] };

let seen: { at: number; site: Site } | null = null;

/** Read at most every 20 seconds per Worker (the clock runs every minute, /me on every page load). */
export async function siteSettings(env: Env, fresh = false): Promise<Site> {
  if (!fresh && seen && Date.now() - seen.at < 20_000) return seen.site;
  const rows = (await env.DB.prepare(`SELECT key, value FROM site_settings`).all<{ key: string; value: string }>().catch(() => ({ results: [] as { key: string; value: string }[] }))).results;
  const get = (k: string) => { try { return JSON.parse(rows.find((r) => r.key === k)?.value ?? "null"); } catch { return null; } };
  const b = get("banner"), off = get("networks_off");
  const site: Site = {
    banner: b && typeof b.text === "string" && b.text.trim() ? { text: b.text.slice(0, 280), kind: b.kind === "warn" ? "warn" : "info" } : null,
    networksOff: Array.isArray(off) ? off.filter((x: unknown) => typeof x === "string") : [],
  };
  seen = { at: Date.now(), site };
  return site;
}

export async function saveSetting(env: Env, key: "banner" | "networks_off", value: unknown) {
  await env.DB.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=?2, updated_at=?3`)
    .bind(key, JSON.stringify(value), Date.now()).run();
  seen = null;
}

export const networkOff = async (env: Env, provider: string) => (await siteSettings(env)).networksOff.includes(provider);
