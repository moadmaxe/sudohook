/** Who may open the control room (the ADMIN_HOST address): only the owner, proven by Cloudflare Access.
 *  Cloudflare Access stops everyone else before the Worker runs. The Worker checks again anyway, as Cloudflare advises:
 *  the signed pass Access adds (Cf-Access-Jwt-Assertion, RS256) must come from the owner's team, be meant for this
 *  application (its AUD tag), not be expired, and carry the owner's email. Any missing setting = nobody gets in. */
import type { Env } from "./types";

type Jwk = JsonWebKey & { kid?: string };
type KeyFetch = (url: string) => Promise<{ keys: Jwk[] }>;

const b64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
};
const json = (s: string) => JSON.parse(new TextDecoder().decode(b64url(s)));

/** "myteam", "myteam.cloudflareaccess.com" or the full address: always https://myteam.cloudflareaccess.com */
export function teamUrl(team: string): string | null {
  const name = team.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.cloudflareaccess\.com$/, "");
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name) ? `https://${name}.cloudflareaccess.com` : null;
}

const cache = new Map<string, { at: number; keys: Map<string, CryptoKey> }>();
const defaultFetch: KeyFetch = async (url) => {
  const r = await fetch(url, { cf: { cacheTtl: 300 } } as RequestInit);
  if (!r.ok) throw new Error(`certs ${r.status}`);
  return r.json();
};

async function keysOf(team: string, getKeys: KeyFetch, force = false) {
  const hit = cache.get(team);
  if (hit && !force && Date.now() - hit.at < 600_000) return hit.keys;
  const out = new Map<string, CryptoKey>();
  for (const k of (await getKeys(`${team}/cdn-cgi/access/certs`)).keys ?? []) {
    if (k.kty !== "RSA" || !k.kid) continue;
    out.set(k.kid, await crypto.subtle.importKey("jwk", { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
  }
  cache.set(team, { at: Date.now(), keys: out });
  return out;
}

/** The email inside a valid Access pass, or null. */
export async function accessEmail(token: string, o: { team: string; aud: string; now?: number; getKeys?: KeyFetch }): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 8000) return null;
  try {
    const head = json(parts[0]), body = json(parts[1]);
    if (head.alg !== "RS256" || typeof head.kid !== "string") return null;
    const getKeys = o.getKeys ?? defaultFetch;
    let key = (await keysOf(o.team, getKeys)).get(head.kid);
    if (!key) key = (await keysOf(o.team, getKeys, true)).get(head.kid); // Cloudflare rotated its keys
    if (!key) return null;
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const now = (o.now ?? Date.now()) / 1000;
    const auds = Array.isArray(body.aud) ? body.aud : [body.aud];
    if (body.iss !== o.team || !auds.includes(o.aud)) return null;
    if (typeof body.exp !== "number" || body.exp < now) return null;
    if (typeof body.nbf === "number" && body.nbf > now + 60) return null;
    return typeof body.email === "string" ? body.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The control room's own address. On the laptop (test mode only) it is 127.0.0.1, next to localhost for clients. */
export const adminHost = (env: Env) => (env.LOCAL === "1" ? "127.0.0.1" : (env.ADMIN_HOST || "control-room.disabled.invalid").toLowerCase());

/** The owner's email if this request may open the control room, else null. */
export async function adminWho(env: Env, req: Request): Promise<string | null> {
  const url = new URL(req.url);
  if (url.hostname !== adminHost(env)) return null;
  // The laptop has no Cloudflare in front: test mode, reachable only from this computer.
  if (env.LOCAL === "1") return (env.OWNER_EMAIL || "owner@localhost").trim().toLowerCase();
  const owner = (env.OWNER_EMAIL ?? "").trim().toLowerCase(), aud = (env.ACCESS_AUD ?? "").trim(), team = teamUrl(env.ACCESS_TEAM ?? "");
  if (!owner || !aud || !team || url.protocol !== "https:") return null;
  const token = req.headers.get("Cf-Access-Jwt-Assertion") ?? "";
  const email = token ? await accessEmail(token, { team, aud }) : null;
  return email && email === owner ? email : null;
}
