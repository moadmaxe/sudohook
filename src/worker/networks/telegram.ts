/**
 * Telegram channels and groups, through the person's own bot (made in one minute with @BotFather). Free, no review.
 * The bot must be an administrator of the channel. Its token is stored encrypted; the person can revoke it in
 * BotFather at any time. Every call address contains the token, so addresses are never logged or shown.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { Provider, PublishInput, PublishResult } from "../providers";
import { asBlob, hit, type Reply } from "./http";

const TOKEN = /^\d{5,}:[\w-]{30,}$/;
const PHOTO_MAX = 10 * 1024 * 1024;
const TOTAL_MAX = 50 * 1024 * 1024; // the Bot API's upload limit

const API = "https://api.telegram.org";
type Key = { t: string; u?: string }; // bot token, and the channel's public name (for links)
function unpack(v: string): Key {
  try { const o = JSON.parse(v); if (o?.t) return o; } catch { /* below */ }
  throw new ProviderError("auth", "The Telegram key can't be read. Connect the channel again.");
}

function problem(r: Reply, what: string): ProviderError {
  const why = String(r.body?.description ?? "").replace(/^(Bad Request|Forbidden): /, "");
  if (r.status === 401 || r.status === 403 || (r.status === 404 && !why.includes("message")))
    return new ProviderError("auth", "Telegram no longer lets the bot in. Check it is still an administrator of the channel, then connect it again.");
  if (/not enough rights|need administrator|CHAT_WRITE_FORBIDDEN/i.test(why)) return new ProviderError("rejected", "The bot isn't allowed to post. In Telegram, give it the administrator right to post messages.");
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `Telegram is busy (${r.status}). SudoHook will try again.`);
  return new ProviderError("rejected", `Telegram refused ${what}${why ? `: ${why}` : ""}.`);
}

const call = (token: string, method: string, body?: FormData | Record<string, unknown>, timeout?: number) =>
  hit("Telegram", `${API}/bot${token}/${method}`, body instanceof FormData ? { method: "POST", body }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }, timeout);

async function ok(token: string, method: string, what: string, body?: FormData | Record<string, unknown>, timeout?: number) {
  const r = await call(token, method, body, timeout);
  if (!r.body?.ok) throw problem(r, what);
  return r.body.result;
}

/** "@mychannel", "t.me/mychannel" or the number of a private channel (-100…). */
export function chatOf(raw: string) {
  const s = raw.trim().replace(/^(https?:\/\/)?t\.me\//i, "").replace(/\/+$/, "");
  if (/^-100\d{5,}$/.test(s)) return s;
  const name = s.replace(/^@/, "");
  return /^[a-z][\w]{3,31}$/i.test(name) ? `@${name}` : null;
}

export const telegram: Provider = {
  id: "telegram",
  kind: "password",
  ready: () => true,
  authorizeUrl() { throw new ProviderError("rejected", "Telegram connects with a bot, not a login page."); },
  async exchange() { throw new ProviderError("rejected", "Telegram connects with a bot, not a login page."); },

  async login(_env: Env, o) {
    const token = o.password.trim();
    if (!TOKEN.test(token)) throw new ProviderError("rejected", "Paste the bot token BotFather gave you.", "tg_token");
    const chat = chatOf(o.identifier);
    if (!chat) throw new ProviderError("rejected", "Type your channel's name, like @mychannel.", "tg_channel");
    const me = await call(token, "getMe");
    if (me.status === 401 || me.status === 404) throw new ProviderError("auth", "Telegram doesn't know this bot token.", "tg_token_wrong");
    if (!me.body?.ok) throw problem(me, "the bot");
    const info = await call(token, "getChat", { chat_id: chat });
    if (!info.body?.ok) throw new ProviderError("rejected", "The bot can't see that channel.", "tg_not_found");
    const c = info.body.result;
    const role = await call(token, "getChatMember", { chat_id: c.id, user_id: me.body.result.id });
    const m = role.body?.result;
    if (!role.body?.ok || !["administrator", "creator"].includes(m?.status) || (c.type === "channel" && m.can_post_messages === false))
      throw new ProviderError("rejected", "Make the bot an administrator of the channel first.", "tg_admin");
    return {
      tokens: { access: JSON.stringify({ t: token, u: c.username || undefined }) },
      accounts: [{ id: String(c.id), name: String(c.title || c.username || "Telegram").slice(0, 80), handle: c.username ? `@${c.username}` : String(c.id), avatar: "" }],
    };
  },

  async refresh() { throw new ProviderError("auth", "Connect the Telegram channel again."); },

  async publish(_env, o: PublishInput): Promise<PublishResult> {
    const { t, u } = unpack(o.tokens.access);
    const chat_id = o.accountId;
    const n = [...o.text].length, max = o.media.length ? 1024 : 4096;
    if (n > max) throw new ProviderError("rejected", `Telegram limits ${o.media.length ? "a caption under a picture or video to 1024" : "a message to 4096"} characters.`);
    if (o.media.length > 10) throw new ProviderError("rejected", "Telegram takes up to 10 photos or videos in one post.");

    let sent: any[];
    if (!o.media.length) sent = [await ok(t, "sendMessage", "the message", { chat_id, text: o.text })];
    else {
      const files = [];
      let total = 0;
      for (const m of o.media) {
        const f = await asBlob(m);
        const video = m.mime.startsWith("video/");
        if (!video && f.blob.size > PHOTO_MAX) throw new ProviderError("rejected", "Telegram takes photos up to 10 MB.");
        total += f.blob.size;
        if (total > TOTAL_MAX) throw new ProviderError("rejected", "Telegram takes up to 50 MB of photos and videos in one post.");
        files.push({ ...f, video });
      }
      const form = new FormData();
      form.append("chat_id", chat_id);
      if (files.length === 1) {
        const [f] = files;
        const kind = f.video ? "video" : "photo";
        if (o.text) form.append("caption", o.text);
        if (f.video) form.append("supports_streaming", "true");
        form.append(kind, f.blob, f.name);
        sent = [await ok(t, f.video ? "sendVideo" : "sendPhoto", "the post", form, 180_000)];
      } else {
        form.append("media", JSON.stringify(files.map((f, i) => ({ type: f.video ? "video" : "photo", media: `attach://f${i}`, ...(i === 0 && o.text ? { caption: o.text } : {}) }))));
        files.forEach((f, i) => form.append(`f${i}`, f.blob, f.name));
        sent = await ok(t, "sendMediaGroup", "the post", form, 180_000);
      }
    }
    // An album is several messages: all their numbers are kept, so deleting takes the whole album.
    const ids = sent.map((m: any) => m.message_id);
    const url = u ? `https://t.me/${u}/${ids[0]}` : chat_id.startsWith("-100") ? `https://t.me/c/${chat_id.slice(4)}/${ids[0]}` : undefined;
    return { id: ids.join(","), url };
  },

  async edit(_env, o) {
    const { t } = unpack(o.tokens.access);
    const at = { chat_id: o.accountId, message_id: Number(o.externalId.split(",")[0]) };
    let r = await call(t, "editMessageText", { ...at, text: o.text });
    // A post with a picture or a video has a caption, not a text.
    if (/no text in the message/i.test(r.body?.description ?? "")) {
      if ([...o.text].length > 1024) throw new ProviderError("rejected", "Telegram limits a caption under a picture or video to 1024 characters.");
      r = await call(t, "editMessageCaption", { ...at, caption: o.text });
    }
    if (!r.body?.ok && !/not modified/i.test(r.body?.description ?? "")) throw problem(r, "to change the message");
  },

  async remove(_env, o) {
    const { t } = unpack(o.tokens.access);
    for (const id of o.externalId.split(",")) {
      const r = await call(t, "deleteMessage", { chat_id: o.accountId, message_id: Number(id) });
      if (!r.body?.ok && !/to delete not found/i.test(r.body?.description ?? "")) throw problem(r, "to delete the message");
    }
  },
};
