// Discord and Telegram, checked offline: every call to a network is answered by a pretend server.
// These checks prove SudoHook's side against the documented answers; only a real account can prove the network's side.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "sh-easy-"));
const out = join(dir, "easy.mjs");
const names = ["discord", "telegram"];
await build({
  stdin: { contents: names.map((n) => `export * from "./src/worker/networks/${n}.ts";`).join("") + `export { ProviderError } from "./src/worker/errors.ts"; import "./public/rules.js"; export const RULES = globalThis.SH_RULES;`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "neutral", outfile: out, logLevel: "error",
});
const M = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { if (!ok) console.log("FAIL", name, extra); ok ? passed++ : failed++; };

let routes = [], calls = [];
const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  let body = init.body;
  if (body instanceof FormData) body = Object.fromEntries(body);
  else if (body instanceof Blob) body = { bytes: body.size };
  else if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* text */ } }
  const call = { method: init.method ?? "GET", url: u, path: u.pathname, q: Object.fromEntries(u.searchParams), headers: new Headers(init.headers), body };
  calls.push(call);
  for (const [m, re, answer] of routes) if (m === call.method && re.test(u.host + u.pathname)) return answer(call);
  throw new TypeError("fetch failed: " + call.method + " " + u.pathname);
};
const on = (method, re, answer) => routes.push([method, re, answer]);
const reset = () => { routes = []; calls = []; };
const why = async (p) => { try { await p; return "ok"; } catch (e) { return e instanceof M.ProviderError ? e.code ?? e.kind : `crash:${e.message}`; } };
const file = (mime, bytes) => ({ id: "f" + bytes, mime, alt: "a cat", open: async () => ({ body: new Response(new Uint8Array(bytes)).body, size: bytes }) });
const post = (access, over = {}) => ({ tokens: { access }, accountId: "acc1", text: "Hello", options: { title: "My title" }, media: [], ...over });

/* ---------- Discord ---------- */
const hook = "https://discord.com/api/webhooks/111/abc-DEF_9";
check("discord: only a real webhook address is taken", (await why(M.discord.login({}, { identifier: "", password: "https://evil.example/api/webhooks/1/x" }))) === "discord_url" && calls.length === 0);
reset(); on("GET", /webhooks\/111/, () => json(404, { code: 10015, message: "Unknown Webhook" }));
check("discord: a deleted webhook is said plainly", (await why(M.discord.login({}, { identifier: "", password: hook }))) === "discord_gone");
reset(); on("GET", /webhooks\/111/, () => json(200, { id: "111", name: "News", avatar: null, channel_id: "222", guild_id: "333" }));
let got = await M.discord.login({}, { identifier: "", password: ` ${hook}/ ` });
check("discord: the webhook's channel becomes the channel", got.accounts[0].id === "222" && got.accounts[0].name === "News" && got.tokens.access === hook);
on("POST", /webhooks\/111/, () => json(200, { id: "999", channel_id: "222" }));
let r = await M.discord.publish({}, post(hook));
check("discord: message posted with its link, no @everyone", r.url === "https://discord.com/channels/333/222/999" && calls.find((c) => c.method === "POST").body.allowed_mentions.parse.join() === "users");
calls = []; await M.discord.publish({}, post(hook, { media: [file("image/png", 10), file("video/mp4", 20)] }));
const sent = calls.find((c) => c.method === "POST").body;
check("discord: files go with the text", sent["files[0]"].size === 10 && sent["files[1]"].size === 20 && JSON.parse(sent.payload_json).content === "Hello");
check("discord: over 10 MB is refused before sending", (await why(M.discord.publish({}, post(hook, { media: [file("video/mp4", 11 * 1024 * 1024)] })))) === "rejected");
on("PATCH", /messages\/999/, () => json(200, {})); on("DELETE", /messages\/999/, () => json(204));
check("discord: edit and delete", (await why(M.discord.edit({}, { tokens: { access: hook }, externalId: "999", text: "new" }))) === "ok" && (await why(M.discord.remove({}, { tokens: { access: hook }, externalId: "999" }))) === "ok");
reset();
check("discord: unreachable = try later", (await why(M.discord.publish({}, post(hook)))) === "temporary");

/* ---------- Telegram ---------- */
const bot = "123456789:" + "A".repeat(35);
const tg = (result) => () => json(200, { ok: true, result });
const tgNo = (code, description) => () => json(code, { ok: false, error_code: code, description });
check("telegram: channel names are understood", M.chatOf("https://t.me/my_channel") === "@my_channel" && M.chatOf("@abcd") === "@abcd" && M.chatOf("-1001234567890") === "-1001234567890" && M.chatOf("no spaces here") === null);
reset(); on("POST", /getMe/, tgNo(401, "Unauthorized"));
check("telegram: wrong token", (await why(M.telegram.login({}, { identifier: "@chan", password: bot }))) === "tg_token_wrong");
reset(); on("POST", /getMe/, tg({ id: 7 })); on("POST", /getChat$/, tg({ id: -1005, title: "My Channel", username: "chan", type: "channel" })); on("POST", /getChatMember/, tg({ status: "member" }));
check("telegram: the bot must be an administrator", (await why(M.telegram.login({}, { identifier: "@chan", password: bot }))) === "tg_admin");
routes = routes.slice(0, 2); on("POST", /getChatMember/, tg({ status: "administrator", can_post_messages: true }));
got = await M.telegram.login({}, { identifier: "chan", password: bot });
check("telegram: the channel is connected", got.accounts[0].id === "-1005" && got.accounts[0].handle === "@chan");
const key = got.tokens.access;
reset(); on("POST", /sendMessage/, tg({ message_id: 42 }));
r = await M.telegram.publish({}, post(key, { accountId: "-1005" }));
check("telegram: text posted with its link", r.id === "42" && r.url === "https://t.me/chan/42" && calls[0].body.chat_id === "-1005");
on("POST", /sendPhoto/, tg({ message_id: 43 })); on("POST", /sendMediaGroup/, tg([{ message_id: 44 }, { message_id: 45 }]));
r = await M.telegram.publish({}, post(key, { media: [file("image/jpeg", 10)] }));
check("telegram: one photo with its caption", r.id === "43" && calls.at(-1).body.caption === "Hello" && calls.at(-1).body.photo.size === 10);
r = await M.telegram.publish({}, post(key, { media: [file("image/jpeg", 10), file("video/mp4", 10)] }));
check("telegram: an album keeps every message number", r.id === "44,45" && JSON.parse(calls.at(-1).body.media)[1].type === "video");
check("telegram: a caption over 1024 is refused", (await why(M.telegram.publish({}, post(key, { text: "x".repeat(1025), media: [file("image/jpeg", 10)] })))) === "rejected");
on("POST", /deleteMessage/, tg(true)); calls = [];
await M.telegram.remove({}, { tokens: { access: key }, accountId: "-1005", externalId: "44,45" });
check("telegram: deleting removes the whole album", calls.map((c) => c.body.message_id).join() === "44,45");
on("POST", /editMessageText/, tgNo(400, "Bad Request: there is no text in the message to edit")); on("POST", /editMessageCaption/, tg(true));
check("telegram: editing a photo post changes its caption", (await why(M.telegram.edit({}, { tokens: { access: key }, accountId: "-1005", externalId: "43", text: "new" }))) === "ok" && calls.at(-1).body.caption === "new");
reset(); on("POST", /sendMessage/, tgNo(403, "Forbidden: bot was kicked from the channel chat"));
check("telegram: kicked bot = connect again", (await why(M.telegram.publish({}, post(key)))) === "auth");

/* ---------- the composer's rules ---------- */
const ruled = (net, o) => M.RULES.blocking(M.RULES.check(net, "post", o)).map((c) => c.key);
check("rules: telegram allows 4096 alone but 1024 with a picture", !ruled("telegram", { text: "x".repeat(2000) }).length && ruled("telegram", { text: "x".repeat(2000), media: [{ mime: "image/png" }] }).includes("text"));

console.log(`easy networks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
