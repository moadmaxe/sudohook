import type { Env } from "./types";

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from((s.match(/../g) ?? []).map((h) => parseInt(h, 16)));
export const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
export const sha256b64 = async (s: string) => b64url(await crypto.subtle.digest("SHA-256", enc.encode(s)));

/* ---------- passwords: PBKDF2-SHA256, 100 000 rounds (the most Workers allow), random salt ---------- */
export async function hashPassword(password: string, salt = crypto.getRandomValues(new Uint8Array(16)), rounds = 100_000) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256);
  return `pbkdf2$${rounds}$${hex(salt)}$${hex(bits)}`;
}
export async function checkPassword(password: string, stored: string) {
  const [kind, rounds, salt] = stored.split("$");
  if (kind !== "pbkdf2") return false;
  const again = await hashPassword(password, unhex(salt), Number(rounds));
  if (again.length !== stored.length) return false;
  let diff = 0;
  for (let i = 0; i < again.length; i++) diff |= again.charCodeAt(i) ^ stored.charCodeAt(i);
  return diff === 0;
}

/* ---------- networks' tokens are stored encrypted (AES-GCM) ---------- */
let cached: { raw: string; key: CryptoKey } | null = null;
async function tokenKey(env: Env) {
  let raw = env.TOKEN_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(raw)) {
    // Only the laptop may fall back to a fixed key, and only for the practice network.
    if (env.LOCAL !== "1") throw new Error("TOKEN_KEY is missing: set it with `wrangler secret put TOKEN_KEY`.");
    raw = await sha256("sudohook-laptop-only-key");
  }
  if (cached?.raw !== raw) cached = { raw, key: await crypto.subtle.importKey("raw", unhex(raw), "AES-GCM", false, ["encrypt", "decrypt"]) };
  return cached.key;
}
export async function seal(env: Env, plain: string | null | undefined) {
  if (!plain) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await tokenKey(env), enc.encode(plain));
  return `v1.${b64url(iv)}.${b64url(box)}`;
}
export async function unseal(env: Env, sealed: string | null | undefined) {
  if (!sealed) return null;
  const [v, iv, box] = sealed.split(".");
  if (v !== "v1") return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(iv) }, await tokenKey(env), unb64url(box));
    return new TextDecoder().decode(plain);
  } catch { return null; }
}

/* ---------- short-lived public links to one file (Instagram fetches the video itself from SudoHook) ---------- */
async function linkKey(env: Env) {
  const raw = /^[0-9a-f]{64}$/i.test(env.TOKEN_KEY ?? "") ? env.TOKEN_KEY! : env.LOCAL === "1" ? await sha256("sudohook-laptop-only-key") : "";
  if (!raw) throw new Error("TOKEN_KEY is missing.");
  return crypto.subtle.importKey("raw", enc.encode("media-link:" + raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
export async function signMedia(env: Env, id: string, expires: number) {
  return b64url(await crypto.subtle.sign("HMAC", await linkKey(env), enc.encode(`${id}.${expires}`)));
}
export async function checkMediaLink(env: Env, id: string, expires: number, sig: string) {
  if (!(expires > Date.now()) || !/^[A-Za-z0-9_-]{20,}$/.test(sig)) return false;
  try { return await crypto.subtle.verify("HMAC", await linkKey(env), unb64url(sig), enc.encode(`${id}.${expires}`)); } catch { return false; }
}
