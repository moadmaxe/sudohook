/**
 * ElevenLabs. The person pastes a restricted key once (Text to Speech + Voices: read): ElevenLabs' one-click sign-in is
 * made for AI apps talking to its MCP server, not for websites calling its API (checked December 2026). The key is stored
 * encrypted and never sent back. Audio is paid from that person's own ElevenLabs credits.
 */
import { Hono } from "hono";
import { seal, unseal } from "./crypto";
import { atLeast, fail, read, str } from "./util";
import type { Ctx, Env } from "./types";

const API = "https://api.elevenlabs.io/v1";
const MODEL = "eleven_multilingual_v2";
const PER_HOUR = 40; // listening samples per workspace
export const VOICE_ID = /^[A-Za-z0-9]{8,40}$/;
export const LANGUAGES = ["en", "fr", "es", "de", "it", "pt", "nl", "ar"];
const SAMPLE: Record<string, string> = {
  en: "Hi! This is how your next videos could sound. Do you like this voice?",
  fr: "Salut ! Voilà à quoi pourraient ressembler tes prochaines vidéos. Elle te plaît, cette voix ?",
  es: "¡Hola! Así podrían sonar tus próximos vídeos. ¿Te gusta esta voz?",
  de: "Hallo! So könnten deine nächsten Videos klingen. Gefällt dir diese Stimme?",
  it: "Ciao! Così potrebbero suonare i tuoi prossimi video. Ti piace questa voce?",
  pt: "Olá! É assim que os teus próximos vídeos podem soar. Gostas desta voz?",
  nl: "Hallo! Zo zouden je volgende video's kunnen klinken. Vind je deze stem mooi?",
  ar: "مرحبا! هكذا يمكن أن تبدو فيديوهاتك القادمة. هل يعجبك هذا الصوت؟",
};

export class VoiceError extends Error { constructor(public code: string) { super(code); } }

/** On the laptop only, a key starting with "test_" talks to a pretend ElevenLabs (the tests use it). */
const pretend = (env: Env, key: string) => env.LOCAL === "1" && key.startsWith("test_");
function tone(seconds: number) {
  const rate = 8000, n = Math.round(rate * seconds), out = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, s: string) => [...s].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF"); out.setUint32(4, 36 + n * 2, true); text(8, "WAVEfmt "); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  text(36, "data"); out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 220) * 6000 * Math.min(1, (n - i) / 800), true);
  return out.buffer;
}
function pretendAnswer(key: string, path: string) {
  const bad = (status: number, s: string) => Response.json({ detail: { status: s } }, { status });
  if (key.startsWith("test_bad")) return bad(401, "invalid_api_key");
  if (key.startsWith("test_noperm")) return bad(401, "missing_permissions");
  if (key.startsWith("test_down")) return bad(503, "unavailable");
  if (path.startsWith("/voices")) return Response.json({ voices: [
    { voice_id: "testvoiceAAAA1111", name: "Camille", labels: { language: "fr", gender: "female", accent: "parisian" } },
    { voice_id: "testvoiceBBBB2222", name: "Hugo", labels: { language: "fr", gender: "male" } },
    { voice_id: "testvoiceCCCC3333", name: "Rachel", labels: { language: "en", gender: "female", accent: "american" } },
  ] });
  if (key.startsWith("test_quota")) return bad(401, "quota_exceeded");
  if (path.includes("testvoiceGONE")) return bad(404, "voice_not_found");
  return new Response(tone(1.2), { headers: { "Content-Type": "audio/wav" } });
}

async function eleven(env: Env, key: string, path: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = pretend(env, key) ? pretendAnswer(key, path) : await fetch(API + path, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(body ? 60_000 : 15_000),
      headers: { "xi-api-key": key, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new VoiceError("voice_down"); }
  if (res.ok) return res;
  const status = String((await res.json().catch(() => null) as any)?.detail?.status ?? "");
  throw new VoiceError(
    /quota/.test(status) ? "voice_quota" : /permission/.test(status) ? "voice_key_perms" : res.status === 401 || res.status === 403 ? "voice_key_bad"
    : /voice_not_found/.test(status) || res.status === 404 ? "voice_gone" : res.status === 429 ? "voice_busy" : res.status >= 500 ? "voice_down" : "voice_refused");
}

export async function keyOf(env: Env, ws: string) {
  const row = await env.DB.prepare(`SELECT key_enc FROM eleven_keys WHERE workspace_id=?`).bind(ws).first<{ key_enc: string }>();
  const key = row ? await unseal(env, row.key_enc) : null;
  if (!key) throw new VoiceError("voice_missing");
  return key;
}

/** Speech for a text, as a file. */
export async function speak(env: Env, ws: string, voiceId: string, text: string) {
  const res = await eleven(env, await keyOf(env, ws), `/text-to-speech/${voiceId}?output_format=mp3_44100_128`, { text, model_id: MODEL });
  const mime = res.headers.get("Content-Type")?.split(";")[0] || "audio/mpeg";
  return { bytes: await res.arrayBuffer(), mime };
}

export const voiceFail = (e: unknown) => {
  if (!(e instanceof VoiceError)) throw e;
  return fail(e.code, e.code === "voice_down" ? 502 : 400);
};

export const voice = new Hono<Ctx>();

/** Whether a key is there, never the key itself. */
export async function voiceState(env: Env, ws: string) {
  const row = await env.DB.prepare(`SELECT e.created_at, u.name FROM eleven_keys e LEFT JOIN users u ON u.id=e.created_by WHERE e.workspace_id=?`).bind(ws).first<{ created_at: number; name: string }>();
  const confirmed = (await env.DB.prepare(`SELECT voice_id, voice_name, language FROM eleven_samples WHERE workspace_id=? AND confirmed_at IS NOT NULL ORDER BY confirmed_at DESC`).bind(ws).all()).results;
  return { connected: !!row, since: row?.created_at ?? null, by: row?.name ?? null, confirmed: row ? confirmed : [] };
}

voice.put("/studio/voice-key", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const key = String((await read(c)).key ?? "").trim();
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(key)) return fail("voice_key_bad");
  try { await eleven(c.env, key, "/voices"); } catch (e) { return voiceFail(e); }
  const ws = c.get("ws").id;
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO eleven_keys (workspace_id, key_enc, created_by, created_at) VALUES (?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET key_enc=excluded.key_enc, created_by=excluded.created_by, created_at=excluded.created_at`)
      .bind(ws, await seal(c.env, key), c.get("user").id, Date.now()),
    c.env.DB.prepare(`DELETE FROM eleven_samples WHERE workspace_id=?`).bind(ws), // another account has other voices
  ]);
  return c.json({ ok: true });
});

voice.delete("/studio/voice-key", async (c) => {
  if (!atLeast(c.get("role"), "admin")) return fail("forbidden", 403);
  const ws = c.get("ws").id;
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM eleven_keys WHERE workspace_id=?`).bind(ws),
    c.env.DB.prepare(`DELETE FROM eleven_samples WHERE workspace_id=?`).bind(ws),
  ]);
  return c.json({ ok: true });
});

voice.get("/studio/voices", async (c) => {
  try {
    const data: any = await (await eleven(c.env, await keyOf(c.env, c.get("ws").id), "/voices")).json();
    return c.json({ voices: (data.voices ?? []).slice(0, 300).map((v: any) => ({
      id: String(v.voice_id), name: str(v.name, 80), about: str([v.labels?.gender, v.labels?.accent, v.labels?.language].filter(Boolean).join(" · "), 80),
    })) });
  } catch (e) { return voiceFail(e); }
});

/** A short sentence in the chosen language, so the person hears the voice before any video uses it. */
voice.post("/studio/voice/sample", async (c) => {
  const b = await read(c);
  const id = String(b.voice_id ?? ""), language = LANGUAGES.includes(b.language) ? (b.language as string) : "en", ws = c.get("ws").id;
  if (!VOICE_ID.test(id)) return fail("voice_gone");
  const w = await c.env.DB.prepare(`SELECT win_at, win_n FROM eleven_keys WHERE workspace_id=?`).bind(ws).first<{ win_at: number; win_n: number }>();
  if (!w) return fail("voice_missing");
  const fresh = Date.now() - w.win_at > 3600_000;
  if (!fresh && w.win_n >= PER_HOUR) return fail("voice_busy", 429);
  await c.env.DB.prepare(`UPDATE eleven_keys SET win_at=?, win_n=? WHERE workspace_id=?`).bind(fresh ? Date.now() : w.win_at, fresh ? 1 : w.win_n + 1, ws).run();
  try {
    const out = await speak(c.env, ws, id, SAMPLE[language]);
    await c.env.DB.prepare(`INSERT INTO eleven_samples (workspace_id, voice_id, language, voice_name, heard_at) VALUES (?,?,?,?,?) ON CONFLICT(workspace_id, voice_id, language) DO UPDATE SET heard_at=excluded.heard_at, voice_name=excluded.voice_name`)
      .bind(ws, id, language, str(b.name, 80) || "Voice", Date.now()).run();
    return new Response(out.bytes, { headers: { "Content-Type": out.mime, "Cache-Control": "no-store" } });
  } catch (e) { return voiceFail(e); }
});

voice.post("/studio/voice/confirm", async (c) => {
  const b = await read(c);
  const r = await c.env.DB.prepare(`UPDATE eleven_samples SET confirmed_at=? WHERE workspace_id=? AND voice_id=? AND language=?`).bind(Date.now(), c.get("ws").id, String(b.voice_id ?? ""), String(b.language ?? "")).run();
  return r.meta.changes ? c.json({ ok: true }) : fail("voice_not_confirmed");
});
