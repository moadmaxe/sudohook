// "Connect your AI" against the app running on this laptop (npm run dev, test mode): the OAuth sign-in an AI app goes
// through, the MCP protocol (old and new), and that every tool stays within the person's plan, role and channels.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const BASE = process.env.BASE ?? "http://localhost:8787";
const RUN = Date.now().toString(36);
let failed = 0, passed = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra); ok ? passed++ : failed++; };
const b64 = (b) => b.toString("base64url");
const j = (x) => JSON.stringify(x);

function client() {
  let cookie = "";
  const call = async (path, method = "GET", body, headers = {}) => {
    const h = { Origin: BASE, ...headers };
    if (cookie) h.Cookie = cookie;
    let payload = body;
    if (body !== undefined && typeof body !== "string" && !(body instanceof URLSearchParams)) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: "manual" });
    for (const c of res.headers.getSetCookie?.() ?? []) if (c.startsWith("sh_session=")) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, data: type.includes("json") ? await res.json() : await res.text(), headers: res.headers };
  };
  return { call };
}
const person = async (name) => {
  const c = client();
  const email = `ai-${name}.${RUN}@example.com`;
  const r = await c.call("/api/auth/signup", "POST", { name, email, password: "pastry-owl-42", lang: "en", timezone: "Europe/Paris" });
  if (!r.data.ok) throw new Error("signup " + j(r.data));
  return { ...c, email };
};
const post = (path, params, headers = {}) => fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(params) }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));

/* ---------- discovery ---------- */
let res = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
const www = res.headers.get("www-authenticate") ?? "";
check("without a token: 401 that says where to sign in", res.status === 401 && www.includes(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`), www);
const prm = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`)).json();
check("resource metadata names the exact MCP address", prm.resource === `${BASE}/mcp` && prm.authorization_servers[0] === BASE, j(prm));
const as = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
check("server metadata: PKCE S256, public clients, CIMD and registration", as.issuer === BASE && as.code_challenge_methods_supported[0] === "S256" && as.token_endpoint_auth_methods_supported[0] === "none" && as.client_id_metadata_document_supported && !!as.registration_endpoint, j(as));

/* ---------- registration ---------- */
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const register = (body) => fetch(`${BASE}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: j(body) }).then(async (r) => ({ status: r.status, data: await r.json() }));
let r = await register({ client_name: "Claude", redirect_uris: [REDIRECT] });
check("an app can register itself", r.status === 201 && !!r.data.client_id && r.data.token_endpoint_auth_method === "none", j(r));
const CID = r.data.client_id;
for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,x"]) check(`return address refused: ${bad}`, (await register({ redirect_uris: [bad] })).status === 400);

/* ---------- the sign-in ---------- */
const pkce = () => { const verifier = b64(randomBytes(32)); return { verifier, challenge: b64(createHash("sha256").update(verifier).digest()) }; };
const query = (cid, redirect, challenge, extra = {}) => "?" + new URLSearchParams({ response_type: "code", client_id: cid, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", resource: `${BASE}/mcp`, scope: "read write", ...extra });
const ann = await person("ann"), bob = await person("bob");
let p = pkce();
res = await fetch(`${BASE}/oauth/authorize${query(CID, REDIRECT, p.challenge)}`, { redirect: "manual" });
check("authorize shows the app's page", res.status === 200 && (await res.text()).includes('src="/ai.js"'));
res = await fetch(`${BASE}/oauth/authorize${query(CID, "https://evil.example/cb", p.challenge)}`, { redirect: "manual" });
check("a return address the app didn't register goes nowhere", res.status === 400 && !res.headers.get("location"));
res = await fetch(`${BASE}/oauth/authorize${query(CID, REDIRECT, p.challenge, { code_challenge_method: "plain" })}`, { redirect: "manual" });
check("no PKCE S256: sent back with an error", res.status === 302 && new URL(res.headers.get("location")).searchParams.get("error") === "invalid_request");
check("the allow screen needs a login", (await client().call(`/api/ai/request${query(CID, REDIRECT, p.challenge)}`)).status === 401);
r = await ann.call(`/api/ai/request${query(CID, REDIRECT, p.challenge)}`);
check("the allow screen knows who asks and where it returns", r.data.kind === "claude" && r.data.host === "claude.ai" && r.data.workspaces.length === 1 && r.data.workspaces[0].canSchedule === false, j(r.data));
const WS = r.data.workspaces[0].id;
check("another website can't press Allow", (await ann.call("/api/ai/authorize", "POST", { query: query(CID, REDIRECT, p.challenge), workspace: WS, write: true, allow: true }, { Origin: "https://evil.example" })).status === 403);
check("nobody gets a workspace they are not in", (await bob.call("/api/ai/authorize", "POST", { query: query(CID, REDIRECT, p.challenge), workspace: WS, write: true, allow: true })).status === 404);
r = await ann.call("/api/ai/authorize", "POST", { query: query(CID, REDIRECT, p.challenge), workspace: WS, write: true, allow: false });
check("Cancel sends the refusal back", new URL(r.data.redirect).searchParams.get("error") === "access_denied");

async function connect(who, { workspace, write = true, cid = CID, redirect = REDIRECT } = {}) {
  const k = pkce();
  const ws = workspace ?? (await who.call("/api/me")).data.workspace.id;
  const a = await who.call("/api/ai/authorize", "POST", { query: query(cid, redirect, k.challenge), workspace: ws, write, allow: true });
  if (!a.data.redirect) throw new Error(j(a.data));
  const back = new URL(a.data.redirect);
  const t = await post("/oauth/token", { grant_type: "authorization_code", code: back.searchParams.get("code"), client_id: cid, redirect_uri: redirect, code_verifier: k.verifier, resource: `${BASE}/mcp` });
  return { ...t.data, back, code: back.searchParams.get("code"), verifier: k.verifier };
}
p = pkce();
r = await ann.call("/api/ai/authorize", "POST", { query: query(CID, REDIRECT, p.challenge), workspace: WS, write: true, allow: true });
const back = new URL(r.data.redirect), code = back.searchParams.get("code");
check("Allow returns a code, the state and the issuer", !!code && back.searchParams.get("state") === "xyz" && back.searchParams.get("iss") === BASE);
let t = await post("/oauth/token", { grant_type: "authorization_code", code, client_id: CID, redirect_uri: REDIRECT, code_verifier: b64(randomBytes(32)) });
check("a wrong PKCE verifier gets nothing", t.data.error === "invalid_grant");
t = await post("/oauth/token", { grant_type: "authorization_code", code, client_id: CID, redirect_uri: REDIRECT, code_verifier: p.verifier });
check("a code works once only", t.data.error === "invalid_grant");
const first = await connect(ann);
check("the code becomes tokens", first.access_token?.startsWith("sh_at_") && !!first.refresh_token && first.expires_in === 3600 && first.scope === "read write", j(first));
t = await post("/oauth/token", { grant_type: "authorization_code", code: first.code, client_id: CID, redirect_uri: REDIRECT, code_verifier: first.verifier });
check("used code refused", t.data.error === "invalid_grant");

/* ---------- MCP, both protocol families ---------- */
let n = 0;
const mcp = async (token, method, params, headers = {}) => {
  const res = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`, ...headers }, body: j({ jsonrpc: "2.0", id: ++n, method, params }) });
  return { status: res.status, data: res.status === 202 ? null : await res.json().catch(() => null) };
};
const tool = async (token, name, args = {}) => {
  const x = await mcp(token, "tools/call", { name, arguments: args });
  const text = x.data?.result?.content?.[0]?.text ?? "";
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { error: x.data?.result?.isError ? text : x.data?.error?.message, data, text };
};
let A = first.access_token;
r = await mcp(A, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } });
check("initialize (older clients)", r.data.result.protocolVersion === "2025-11-25" && !!r.data.result.capabilities.tools, j(r.data));
res = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${A}` }, body: j({ jsonrpc: "2.0", method: "notifications/initialized" }) });
check("a notification gets 202", res.status === 202);
res = await fetch(`${BASE}/mcp`, { headers: { Authorization: `Bearer ${A}` } });
check("no server stream: GET is 405", res.status === 405);
check("a strange web page can't call /mcp", (await mcp(A, "tools/list", {}, { Origin: "https://evil.example" })).status === 403);
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
const modern = (method, name) => ({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...(name && { "Mcp-Name": name }) });
r = await mcp(A, "server/discover", { _meta: meta }, modern("server/discover"));
check("server/discover (2026-07-28)", r.data.result?.supportedVersions.includes("2026-07-28") && r.data.result.resultType === "complete", j(r.data));
r = await mcp(A, "tools/list", { _meta: meta }, modern("tools/list"));
const names = r.data.result?.tools.map((x) => x.name) ?? [];
check("no video-making tools, file upload kept for posts", !names.includes("get_next_job") && !names.includes("submit_draft") && names.includes("start_upload"), JSON.stringify(names));
check("tools listed, with cache hints and safety notes", names.includes("create_post") && names.includes("list_channels") && r.data.result.ttlMs > 0 && r.data.result.tools.find((x) => x.name === "delete_post").annotations.destructiveHint === true, j(names));
r = await mcp(A, "tools/call", { name: "get_account", arguments: {}, _meta: meta }, modern("tools/call", "list_posts"));
check("header and body that disagree are refused", r.status === 400 && r.data.error.code === -32020, j(r.data));
r = await mcp(A, "nothing/here", { _meta: meta }, modern("nothing/here"));
check("unknown method: 404 -32601", r.status === 404 && r.data.error.code === -32601);

/* ---------- Free plan: read, drafts and ideas ---------- */
let x = await tool(A, "get_account");
check("get_account says the plan and what may be done", x.data?.plan === "free" && x.data.can_schedule_and_publish === false && x.data.role === "owner", x.text);
x = await tool(A, "list_video_styles", { search: "documentary" });
check("video styles: the catalog is searchable", x.data?.total > 0 && x.data.styles.every((s) => s.id && s.name && s.categories.length), x.text);
x = await tool(A, "get_video_style", { style_id: x.data.styles[0].id });
check("video styles: one style says how to make it", x.data?.how?.length > 20 && x.data.official_page && x.data.how_to_work.length === 5, x.text);
x = await tool(A, "get_video_style", { style_id: "nope" });
check("video styles: unknown id refused", x.text.includes("No style"), x.text);
await ann.call("/api/channels/connect", "POST", { provider: "practice" }).then(async (c) => {
  const u = new URL(c.data.url);
  const f = new URLSearchParams({ decision: "allow", redirect_uri: u.searchParams.get("redirect_uri"), state: u.searchParams.get("state"), code_challenge: u.searchParams.get("code_challenge") });
  f.append("account", "pr_fern"); f.append("account", "pr_north");
  const b = await ann.call("/practice/authorize", "POST", f, { "Content-Type": "application/x-www-form-urlencoded" });
  const cb = new URL(b.headers.get("location"));
  await ann.call(cb.pathname + cb.search);
});
x = await tool(A, "list_channels");
const chans = x.data?.channels ?? [];
check("list_channels gives ids, times and limits, no tokens", chans.length === 2 && chans[0].formats[0].max_characters === 500 && !/token/i.test(x.text), x.text);
const [c1, c2] = chans.map((c) => c.id);
x = await tool(A, "save_idea", { text: `Idea from the AI ${RUN}` });
check("save_idea", !!x.data?.idea_id, x.error);
x = await tool(A, "create_post", { channel_ids: [c1], text: "A draft" });
const draft = x.data?.created?.[0];
check("free: a draft is fine", draft?.status === "draft", x.error);
x = await tool(A, "create_post", { channel_ids: [c1], text: "Later", when: "queue" });
check("free: scheduling is refused with the reason", /Free plan/.test(x.error ?? ""), x.text);
x = await tool(A, "edit_post", { post_id: draft.id, when: "now" });
check("free: publishing a draft is refused too", /Free plan/.test(x.error ?? ""), x.text);
x = await tool(A, "edit_post", { post_id: draft.id, text: "A better draft" });
check("free: editing a draft works", x.data?.post.text === "A better draft", x.error);

/* ---------- paid plan: the whole loop ---------- */
await ann.call("/api/workspace/plan", "POST", { plan: "team" });
x = await tool(A, "create_post", { channel_ids: [c1, c2], text: "Fresh bread on Saturday", when: "schedule", publish_at: "2027-03-02T09:30" });
check("schedules one post per channel, in the person's time zone", x.data?.created.length === 2 && x.data.created[0].publish_at === "2027-03-02T09:30+01:00", x.text);
const [s1, s2] = x.data.created;
x = await tool(A, "create_post", { channel_ids: [c1], text: "x".repeat(600), when: "queue" });
check("the network's rules apply", /text too long/.test(x.error ?? ""), x.text);
x = await tool(A, "create_post", { channel_ids: [c1], text: "Past", publish_at: "2020-01-01T10:00" });
check("a past time is refused", /already passed/.test(x.error ?? ""), x.text);
x = await tool(A, "create_post", { channel_ids: ["nope"], text: "Hello" });
check("an unknown channel is refused", /Not found/.test(x.error ?? ""), x.text);
x = await tool(A, "create_post", { text: "No channel" });
check("missing fields are named", /channel_ids/.test(x.error ?? ""), x.text);
x = await tool(A, "edit_post", { post_id: s1.id, text: "Fresh bread on Sunday" });
check("editing the text keeps the time", x.data?.post.text === "Fresh bread on Sunday" && x.data.post.publish_at === s1.publish_at && x.data.post.status === "scheduled", x.text);
x = await tool(A, "edit_post", { post_id: s1.id, publish_at: "2027-03-03T18:00:00Z" });
check("moving a post", x.data?.post.publish_at === "2027-03-03T19:00+01:00", x.text);
x = await tool(A, "list_posts", { status: "scheduled" });
check("list_posts filters and sorts", x.data?.total === 2 && x.data.posts[0].id === s2.id, x.text);
x = await tool(A, "list_posts", { search: "sunday" });
check("list_posts searches", x.data?.total === 1, x.text);
x = await tool(A, "delete_post", { post_id: s2.id });
check("delete_post", x.data?.deleted === s2.id && (await tool(A, "list_posts", { status: "scheduled" })).data.total === 1, x.text);
for (const name of ["list_media", "get_results", "list_comments"]) { x = await tool(A, name); check(`${name} answers`, !!x.data, x.text); }

/* ---------- read only, roles and channel access ---------- */
const reader = await connect(ann, { write: false, cid: (await register({ client_name: "Reader", redirect_uris: [REDIRECT] })).data.client_id });
r = await mcp(reader.access_token, "tools/list", {});
check("read only: no writing tools offered", reader.scope === "read" && r.data.result.tools.every((t) => t.annotations.readOnlyHint), j(r.data));
r = await mcp(reader.access_token, "tools/call", { name: "create_post", arguments: { channel_ids: [c1], text: "no" } });
check("read only: writing refused even when asked", !!r.data.error, j(r.data));

const cat = await person("cat");
const invite = (await ann.call("/api/team/invites", "POST", { email: cat.email, role: "contributor" })).data.link;
await cat.call(`/api/invites/${invite.split("/").pop()}/accept`, "POST", {});
const catId = (await ann.call("/api/team")).data.members.find((m) => m.email === cat.email).id;
await ann.call(`/api/team/${catId}`, "PATCH", { channels: [c1] });
const C = (await connect(cat, { workspace: WS })).access_token;
x = await tool(C, "list_channels");
check("a teammate's AI sees only their channels", x.data?.channels.length === 1 && x.data.channels[0].id === c1, x.text);
x = await tool(C, "create_post", { channel_ids: [c2], text: "not mine" });
check("and can't post elsewhere", /Not found/.test(x.error ?? ""), x.text);
x = await tool(C, "create_post", { channel_ids: [c1], text: "Please approve", when: "schedule", publish_at: "2027-04-01T10:00" });
check("a contributor's AI only proposes: approval needed", x.data?.created[0].status === "waiting_for_approval", x.text);
x = await tool(C, "delete_post", { post_id: s1.id });
check("and can't delete others' posts", /role/.test(x.error ?? ""), x.text);
r = await ann.call("/api/ai");
check("the owner sees every connection of the workspace", r.data.url === `${BASE}/mcp` && r.data.connections.length === 3 && r.data.connections.some((g) => !g.mine) && !/hash|token/i.test(j(r.data)), j(r.data));
check("a teammate only sees their own", (await cat.call("/api/ai")).data.connections.length === 1);
await ann.call(`/api/team/${catId}`, "DELETE");
check("removing someone cuts their AI at once", (await mcp(C, "tools/list", {})).status === 401);

/* ---------- refresh and revoke ---------- */
t = await post("/oauth/token", { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: CID });
check("refresh gives new tokens", t.data.access_token && t.data.refresh_token !== first.refresh_token, j(t.data));
check("the old access token stops", (await mcp(A, "tools/list", {})).status === 401);
A = t.data.access_token;
check("the new one works", (await mcp(A, "tools/list", {})).status === 200);
const mine = (await ann.call("/api/ai")).data.connections.find((g) => g.name === "Claude");
check("a stranger can't revoke it", (await bob.call(`/api/ai/${mine.id}`, "DELETE")).status === 404);
check("Revoke", (await ann.call(`/api/ai/${mine.id}`, "DELETE")).data.ok === true);
check("revoked: the token is dead", (await mcp(A, "tools/list", {})).status === 401);
check("revoked: refreshing is dead", (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: t.data.refresh_token, client_id: CID })).data.error === "invalid_grant");

/* ---------- an app that publishes its own description (CIMD), on a computer (any port) ---------- */
const meta_ = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(j({ client_id: "http://127.0.0.1:8793/client.json", client_name: "Claude Code", redirect_uris: ["http://localhost/callback"] }));
});
await new Promise((ok) => meta_.listen(8793, "127.0.0.1", ok));
const code2 = await connect(ann, { cid: "http://127.0.0.1:8793/client.json", redirect: "http://localhost:5123/callback" });
check("metadata-file client on a local port", !!code2.access_token && code2.back.port === "5123", j(code2));
r = await fetch(`${BASE}/oauth/authorize${query("https://localhost/x.json", REDIRECT, pkce().challenge)}`, { redirect: "manual" });
check("never fetches a local or private address", r.status === 400);
meta_.close();
r = await fetch(`${BASE}/oauth/revoke`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: code2.refresh_token }) });
check("an app can sign itself out", r.status === 200 && (await mcp(code2.access_token, "tools/list", {})).status === 401);

/* ---------- YouTube: never reachable by an AI (Google API rules III.I.15, III.I.2, III.C.3) ---------- */
{
  const demo = (await ann.call("/api/demo", "POST", {})).data.id;
  await ann.call("/api/workspaces/switch", "POST", { id: demo });
  await ann.call("/api/workspace/plan", "POST", { plan: "team" });
  const all = (await ann.call("/api/channels")).data.channels;
  const yt = all.find((c) => c.provider === "youtube");
  const other = all.find((c) => c.provider !== "youtube" && c.status === "ok");
  const ytPosts = (await ann.call("/api/posts")).data.posts.filter((p) => p.channel_id === yt.id);
  const ytComment = (await ann.call("/api/comments")).data.comments.find((k) => k.channel_id === yt.id);
  check("YouTube test setup: the person sees a YouTube channel, posts and a comment on the website", !!yt && ytPosts.length > 0 && !!ytComment && !!other, j({ yt: !!yt, posts: ytPosts.length, comment: !!ytComment }));
  // A YouTube draft, so there is something unpublished to try to edit and delete.
  const ytDraft = (await ann.call("/api/posts", "POST", { action: "draft", channels: [yt.id], text: "Our YouTube draft", options: { title: "Draft" } })).data.ids[0];
  const Y = (await connect(ann, { workspace: demo })).access_token;
  const NO = /YouTube can't be used through AI connectors/;
  x = await tool(Y, "list_channels");
  check("YouTube: list_channels never shows it", x.data?.channels.length > 0 && !x.data.channels.some((c) => c.id === yt.id || /youtube/i.test(c.network)), x.text);
  x = await tool(Y, "list_posts", { limit: 100 });
  check("YouTube: list_posts never shows its posts", x.data?.total > 0 && !x.data.posts.some((p) => p.channel_id === yt.id || /youtube/i.test(p.channel ?? "")), x.text);
  x = await tool(Y, "list_posts", { channel_id: yt.id });
  check("YouTube: asking list_posts for it gives nothing", x.data?.total === 0, x.text);
  x = await tool(Y, "get_results", { limit: 100 });
  check("YouTube: get_results never gives its numbers", x.data?.total > 0 && !x.data.posts.some((p) => p.channel_id === yt.id), x.text);
  x = await tool(Y, "get_results", { channel_id: yt.id });
  check("YouTube: asking get_results for it gives nothing", x.data?.total === 0, x.text);
  x = await tool(Y, "list_comments", { limit: 100 });
  check("YouTube: list_comments never shows its comments", x.data?.comments.length > 0 && !x.data.comments.some((k) => k.id === ytComment.id || /youtube/i.test(k.channel ?? "")), x.text);
  for (const when of ["draft", "now", "queue"]) {
    x = await tool(Y, "create_post", { channel_ids: [yt.id], text: "From the AI", when });
    check(`YouTube: create_post refused (${when})`, NO.test(x.error ?? ""), x.text);
  }
  x = await tool(Y, "create_post", { channel_ids: [other.id, yt.id], text: "Both" });
  check("YouTube: mixed with another channel, the whole post is refused", NO.test(x.error ?? ""), x.text);
  check("YouTube: nothing was made by those tries", (await ann.call("/api/posts")).data.posts.filter((p) => p.channel_id === yt.id).length === ytPosts.length + 1);
  x = await tool(Y, "edit_post", { post_id: ytDraft, text: "Changed by the AI" });
  check("YouTube: edit_post refused", NO.test(x.error ?? ""), x.text);
  x = await tool(Y, "delete_post", { post_id: ytDraft });
  check("YouTube: delete_post refused", NO.test(x.error ?? ""), x.text);
  x = await tool(Y, "edit_post", { post_id: ytPosts[0].id, text: "Changed" });
  check("YouTube: a published YouTube post is refused too", NO.test(x.error ?? ""), x.text);
  x = await tool(Y, "reply_to_comment", { comment_id: ytComment.id, text: "Thanks!" });
  check("YouTube: reply_to_comment refused", NO.test(x.error ?? ""), x.text);
  const after = (await ann.call("/api/posts")).data.posts.find((p) => p.id === ytDraft);
  const comment = (await ann.call("/api/comments")).data.comments.find((k) => k.id === ytComment.id);
  check("YouTube: the draft and the comment are untouched", after?.text === "Our YouTube draft" && comment.reply === ytComment.reply, j({ after, comment }));
  r = await mcp(Y, "tools/list", {});
  check("YouTube: the tools and instructions say YouTube isn't available through AI", r.data.result.tools.find((t) => t.name === "list_channels").description.includes("YouTube") && !j(r.data.result.tools).includes("YouTube only") && (await mcp(Y, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } })).data.result.instructions.includes("YouTube is never available"));
  x = await tool(Y, "create_post", { channel_ids: [other.id], text: "Other networks still work" });
  check("YouTube: other networks still work for the AI", x.data?.created?.[0]?.status === "draft", x.text);
  check("YouTube: the person still uses YouTube on the website", (await ann.call(`/api/posts/${ytDraft}`, "PUT", { action: "draft", text: "Written by me", media: [], options: { title: "Draft" } })).status === 200);
}

/* ---------- clean up ---------- */
for (const who of [ann, bob, cat]) await who.call("/api/me/delete", "POST", { password: "pastry-owl-42", confirm: "DELETE" });
check("deleting the account cuts every AI", (await mcp(reader.access_token, "tools/list", {})).status === 401);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
