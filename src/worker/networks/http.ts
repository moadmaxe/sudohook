/** Small helpers shared by the real networks: one HTTP call with a time limit, and waiting. */
import { ProviderError } from "../errors";
import type { OutMedia } from "../providers";

export interface Reply { status: number; body: any; headers: Headers }

/** One call to a network. A network that can't be reached is a "try again later", never a crash. */
export async function hit(network: string, url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<Reply> {
  let res: Response;
  const stream = typeof ReadableStream !== "undefined" && init.body instanceof ReadableStream;
  try { res = await fetch(url, { ...init, ...(stream ? { duplex: "half" } : {}), signal: AbortSignal.timeout(timeoutMs) } as RequestInit); }
  catch { throw new ProviderError("temporary", `${network} could not be reached. SudoHook will try again.`); }
  const text = await res.text();
  let body: any = text;
  try { body = text ? JSON.parse(text) : {}; } catch { /* not JSON: keep the text */ }
  return { status: res.status, body, headers: res.headers };
}

/** A post's file held whole, for the networks that take a form upload (small files: each caller checks the size). */
export async function asBlob(m: OutMedia) {
  const f = await m.open();
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" } as Record<string, string>)[m.mime] ?? "bin";
  if (f.size > 50 * 1024 * 1024) throw new ProviderError("rejected", "This network takes files up to 50 MB.");
  return { blob: new Blob([await new Response(f.body).arrayBuffer()], { type: m.mime }), name: `${m.id}.${ext}` };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const form = (o: Record<string, string | number | boolean | undefined | null>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)] as [string, string]));

/** A file body with its length known in advance (networks refuse uploads of unknown length). */
export function sized(body: ReadableStream, size: number): ReadableStream {
  const F = (globalThis as any).FixedLengthStream;
  if (!F) return body;
  const fixed = new F(size);
  body.pipeTo(fixed.writable).catch(() => {});
  return fixed.readable;
}

/** Only https addresses, except a local test server on the laptop. */
export function safeBase(raw: string, local: boolean) {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const isLocal = ["localhost", "127.0.0.1"].includes(u.hostname);
  if (u.protocol === "https:" && !isLocal) return u.origin;
  return local && isLocal ? u.origin : null;
}

/** Takes exact slices out of a stream, one after the other. */
export function slicer(stream: ReadableStream) {
  const reader = stream.getReader();
  let rest = new Uint8Array(0);
  return async (size: number) => {
    const out = new Uint8Array(size);
    let used = 0;
    while (used < size) {
      if (!rest.byteLength) {
        const { value, done } = await reader.read();
        if (done) break;
        rest = value;
      }
      const take = Math.min(size - used, rest.byteLength);
      out.set(rest.subarray(0, take), used);
      used += take; rest = rest.subarray(take);
    }
    return out.subarray(0, used);
  };
}
