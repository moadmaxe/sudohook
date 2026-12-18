/**
 * Discord, through a channel "webhook" (Server settings > Integrations > Webhooks). Free, no app, no review.
 * The webhook's address is the key: it can only write in that one channel, and the person can delete it at any time.
 * It is stored encrypted like any other login.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { Provider, PublishInput, PublishResult } from "../providers";
import { asBlob, hit, type Reply } from "./http";

const HOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/(\d+)\/([\w-]+)$/;
const FAKE = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+\/api\/webhooks\/(\d+)\/([\w-]+)$/; // tests on the laptop
const FILE_MAX = 10 * 1024 * 1024; // Discord's limit for one message's files (server without boosts)

function hookOf(env: Env, raw: string) {
  const url = raw.trim().replace(/\/+$/, "");
  if (HOOK.test(url) || (env.LOCAL === "1" && FAKE.test(url))) return url;
  throw new ProviderError("rejected", "Paste the whole webhook address: https://discord.com/api/webhooks/…", "discord_url");
}

function problem(r: Reply, what: string): ProviderError {
  if (r.status === 401 || r.body?.code === 10015 || r.body?.code === 50027)
    return new ProviderError("auth", "This Discord webhook was deleted. Make a new one and connect the channel again.");
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `Discord is busy (${r.status}). SudoHook will try again.`);
  if (r.status === 413 || r.body?.code === 40005) return new ProviderError("rejected", "Discord refused the files: they are over 10 MB together.");
  return new ProviderError("rejected", `Discord refused ${what}${r.body?.message ? `: ${r.body.message}` : ""}.`);
}

/** A webhook never pings @everyone or a whole role: a slip in a scheduled post would wake the whole server. */
const quiet = { parse: ["users"] };
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const message = (hook: string, id: string) => `${hook}/messages/${encodeURIComponent(id)}`;

export const discord: Provider = {
  id: "discord",
  kind: "password",
  ready: () => true,
  authorizeUrl() { throw new ProviderError("rejected", "Discord connects with a webhook address, not a login page."); },
  async exchange() { throw new ProviderError("rejected", "Discord connects with a webhook address, not a login page."); },

  async login(env, o) {
    const hook = hookOf(env, o.password);
    const r = await hit("Discord", hook);
    if (r.status === 404 || r.status === 401) throw new ProviderError("auth", "Discord doesn't know this webhook.", "discord_gone");
    if (r.status !== 200 || !r.body?.channel_id) throw problem(r, "the webhook");
    const w = r.body;
    const name = String(w.name || "Discord").slice(0, 80);
    return {
      tokens: { access: hook },
      accounts: [{
        id: String(w.channel_id), name, handle: "webhook",
        avatar: w.avatar ? `https://cdn.discordapp.com/avatars/${w.id}/${w.avatar}.png?size=128` : "",
      }],
    };
  },

  async refresh() { throw new ProviderError("auth", "Connect the Discord webhook again."); },

  async publish(_env, o: PublishInput): Promise<PublishResult> {
    const hook = o.tokens.access;
    if (o.media.length > 10) throw new ProviderError("rejected", "Discord takes up to 10 files in one message.");
    if ([...o.text].length > 2000) throw new ProviderError("rejected", "Discord messages are limited to 2000 characters.");
    const payload: any = { content: o.text, allowed_mentions: quiet };
    let init: RequestInit = json("POST", payload);
    if (o.media.length) {
      const form = new FormData();
      let total = 0;
      payload.attachments = [];
      for (const [i, m] of o.media.entries()) {
        const f = await asBlob(m);
        total += f.blob.size;
        if (total > FILE_MAX) throw new ProviderError("rejected", "Discord takes files up to 10 MB in one message.");
        form.append(`files[${i}]`, f.blob, f.name);
        payload.attachments.push({ id: i, filename: f.name, ...(m.alt ? { description: m.alt.slice(0, 1024) } : {}) });
      }
      form.append("payload_json", JSON.stringify(payload));
      init = { method: "POST", body: form };
    }
    const r = await hit("Discord", `${hook}?wait=true`, init, 120_000);
    if (r.status !== 200 || !r.body?.id) throw problem(r, "the post");
    // The message's own link needs the server's number, which only the webhook's description gives.
    const w = await hit("Discord", hook).catch(() => null);
    const guild = w?.status === 200 ? w.body?.guild_id : null;
    return { id: String(r.body.id), url: guild ? `https://discord.com/channels/${guild}/${r.body.channel_id}/${r.body.id}` : undefined };
  },

  async edit(_env, o) {
    const r = await hit("Discord", message(o.tokens.access, o.externalId), json("PATCH", { content: o.text, allowed_mentions: quiet }));
    if (r.status !== 200) throw problem(r, "to change the message");
  },

  async remove(_env, o) {
    const r = await hit("Discord", message(o.tokens.access, o.externalId), { method: "DELETE" });
    if (r.status !== 204 && r.body?.code !== 10008) throw problem(r, "to delete the message"); // 10008: already gone
  },
};
