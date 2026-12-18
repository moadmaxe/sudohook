/**
 * Bluesky (AT Protocol). Free, no review. The person makes an "app password" in Bluesky (Settings > Privacy and
 * security > App passwords); SudoHook uses it once to open a session and keeps only the session's tokens (encrypted).
 * Photos go to the person's server (uploadBlob); a video goes through Bluesky's video service, which processes it
 * before the post is written.
 */
import { ProviderError } from "../errors";
import type { Env } from "../types";
import type { OutMedia, Provider, PublishInput, PublishResult, RemoteAccount, TokenSet, CommentInput } from "../providers";
import { hit, safeBase, sized, sleep, type Reply } from "./http";

const ENTRY = "https://bsky.social";
const VIDEO = "https://video.bsky.app";
const APP_PASSWORD = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i;
const PHOTO_MAX = 1_000_000;            // Bluesky's limit per photo
const VIDEO_MAX = 100 * 1024 * 1024;    // and per video
const PROCESSING_LIMIT = 30 * 60_000;   // a video still not processed after this is given up

/** The tokens carry the person's own server (their "PDS"), which is where posts are written. */
type Session = { s: string; t: string };
const pack = (s: string, t: string) => JSON.stringify({ s, t });
function unpack(v: string | null | undefined): Session {
  try { const o = JSON.parse(String(v)); if (o?.s && o?.t) return o; } catch { /* below */ }
  throw new ProviderError("auth", "The Bluesky login can't be read. Connect the account again.");
}

function jwtExpiry(t: string) {
  try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000 || null; } catch { return null; }
}

function problem(r: Reply, what: string): ProviderError {
  const code = r.body?.error ?? "", msg = r.body?.message ?? "";
  if (r.status === 401 || ["ExpiredToken", "InvalidToken", "AuthenticationRequired", "AccountTakedown", "AccountDeactivated", "AuthMissing"].includes(code))
    return new ProviderError("auth", "Bluesky no longer accepts SudoHook's login. Connect the account again.");
  if (r.status === 429 || r.status >= 500) return new ProviderError("temporary", `Bluesky is busy (${r.status}). SudoHook will try again.`);
  return new ProviderError("rejected", `Bluesky refused ${what}${msg || code ? `: ${msg || code}` : ""}.`);
}

const xrpc = (base: string, method: string, q?: Record<string, string>) => `${base}/xrpc/${method}${q ? `?${new URLSearchParams(q)}` : ""}`;
const auth = (t: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${t}`, ...extra });

function pdsOf(env: Env, didDoc: any, fallback: string) {
  const svc = (didDoc?.service ?? []).find((s: any) => s?.id === "#atproto_pds" || s?.type === "AtprotoPersonalDataServer");
  return (svc && safeBase(String(svc.serviceEndpoint), env.LOCAL === "1")) || fallback;
}

/* ---------- links, #tags and @mentions become clickable ("facets", counted in UTF-8 bytes) ---------- */
const utf8 = new TextEncoder();
const bytes = (s: string) => utf8.encode(s).length;

export async function facets(text: string, resolve: (handle: string) => Promise<string | null>) {
  const out: any[] = [];
  const at = (start: number, len: number) => ({ byteStart: bytes(text.slice(0, start)), byteEnd: bytes(text.slice(0, start + len)) });
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]'"]+$/, "");
    out.push({ index: at(m.index!, url.length), features: [{ $type: "app.bsky.richtext.facet#link", uri: url }] });
  }
  for (const m of text.matchAll(/(^|\s)#([\p{L}\p{N}_]{1,64})/gu)) {
    if (/^\d+$/.test(m[2])) continue;
    out.push({ index: at(m.index! + m[1].length, m[2].length + 1), features: [{ $type: "app.bsky.richtext.facet#tag", tag: m[2] }] });
  }
  for (const m of text.matchAll(/(^|\s)@([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+)/gi)) {
    const did = await resolve(m[2].toLowerCase()).catch(() => null);
    if (did) out.push({ index: at(m.index! + m[1].length, m[2].length + 1), features: [{ $type: "app.bsky.richtext.facet#mention", did }] });
  }
  return out.sort((a, b) => a.index.byteStart - b.index.byteStart);
}

async function uploadPhoto(s: Session, m: OutMedia) {
  const f = await m.open();
  if (f.size > PHOTO_MAX) throw new ProviderError("rejected", `Bluesky takes photos up to 1 MB (this one is ${(f.size / 1e6).toFixed(1)} MB).`);
  const r = await hit("Bluesky", xrpc(s.s, "com.atproto.repo.uploadBlob"), { method: "POST", headers: auth(s.t, { "Content-Type": m.mime }), body: sized(f.body, f.size) }, 120_000);
  if (r.status !== 200 || !r.body?.blob) throw problem(r, "the photo");
  const img: any = { alt: m.alt ?? "", image: r.body.blob };
  if (m.width && m.height) img.aspectRatio = { width: m.width, height: m.height };
  return img;
}

/** Bluesky's video service: needs a short pass from the person's server, then processes the video. */
async function startVideo(env: Env, s: Session, did: string, m: OutMedia) {
  const f = await m.open();
  if (f.size > VIDEO_MAX) throw new ProviderError("rejected", "Bluesky takes videos up to 100 MB.");
  const local = env.LOCAL === "1" && /^http:\/\/(localhost|127\.0\.0\.1)/.test(s.s);
  const service = local ? s.s : VIDEO;
  const pass = await hit("Bluesky", xrpc(s.s, "com.atproto.server.getServiceAuth", {
    aud: `did:web:${new URL(s.s).host}`, lxm: "com.atproto.repo.uploadBlob", exp: String(Math.floor(Date.now() / 1000) + 1800),
  }), { headers: auth(s.t) });
  if (pass.status !== 200 || !pass.body?.token) throw problem(pass, "the video");
  const r = await hit("Bluesky", xrpc(service, "app.bsky.video.uploadVideo", { did, name: `${m.id}.mp4` }), {
    method: "POST", headers: auth(pass.body.token, { "Content-Type": m.mime || "video/mp4" }), body: sized(f.body, f.size),
  }, 300_000);
  const job = r.body?.jobId ?? r.body?.jobStatus?.jobId;
  if (!job) throw problem(r, "the video");
  return String(job);
}

async function videoStatus(env: Env, s: Session, job: string) {
  const local = env.LOCAL === "1" && /^http:\/\/(localhost|127\.0\.0\.1)/.test(s.s);
  const r = await hit("Bluesky", xrpc(local ? s.s : VIDEO, "app.bsky.video.getJobStatus", { jobId: job }), { headers: auth(s.t) });
  if (r.status !== 200) throw problem(r, "the video");
  const st = r.body?.jobStatus ?? {};
  if (st.state === "JOB_STATE_FAILED") throw new ProviderError("rejected", `Bluesky could not process the video${st.error ? `: ${st.error}` : ""}.`);
  return st.state === "JOB_STATE_COMPLETED" && st.blob ? st.blob : null;
}

async function writePost(s: Session, did: string, text: string, embed: any, options: Record<string, any>): Promise<PublishResult> {
  const record: any = {
    $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString(),
    facets: await facets(text, async (h) => {
      const r = await hit("Bluesky", xrpc(s.s, "com.atproto.identity.resolveHandle", { handle: h }));
      return r.status === 200 ? r.body?.did ?? null : null;
    }),
  };
  if (!record.facets.length) delete record.facets;
  if (embed) record.embed = embed;
  if (typeof options.lang === "string" && /^[a-z]{2}$/.test(options.lang)) record.langs = [options.lang];
  const r = await hit("Bluesky", xrpc(s.s, "com.atproto.repo.createRecord"), {
    method: "POST", headers: auth(s.t, { "Content-Type": "application/json" }), body: JSON.stringify({ repo: did, collection: "app.bsky.feed.post", record }),
  });
  if (r.status !== 200 || !r.body?.uri) throw problem(r, "the post");
  const rkey = String(r.body.uri).split("/").pop();
  return { id: String(r.body.uri), url: `https://bsky.app/profile/${did}/post/${rkey}` };
}

export const bluesky: Provider = {
  id: "bluesky",
  kind: "password",
  ready: () => true,
  authorizeUrl() { throw new ProviderError("rejected", "Bluesky connects with an app password, not a login page."); },
  async exchange() { throw new ProviderError("rejected", "Bluesky connects with an app password, not a login page."); },

  async login(env, o): Promise<{ tokens: TokenSet; accounts: RemoteAccount[] }> {
    const identifier = o.identifier.trim().replace(/^@/, "").toLowerCase();
    if (!identifier) throw new ProviderError("rejected", "Type your Bluesky handle.", "bsky_handle");
    if (!APP_PASSWORD.test(o.password.trim())) throw new ProviderError("rejected", "Use an app password (xxxx-xxxx-xxxx-xxxx), not your main password.", "bsky_app_password");
    const server = safeBase(o.service?.trim() || ENTRY, env.LOCAL === "1");
    if (!server) throw new ProviderError("rejected", "The server address must start with https://", "bsky_server");
    const r = await hit("Bluesky", xrpc(server, "com.atproto.server.createSession"), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier, password: o.password.trim() }),
    });
    if (r.status === 401 || r.body?.error === "AuthenticationRequired") throw new ProviderError("auth", "Wrong handle or app password.", "bsky_login_wrong");
    if (r.status !== 200 || !r.body?.accessJwt) throw problem(r, "the login");
    const b = r.body;
    if (b.active === false) throw new ProviderError("rejected", "This Bluesky account is deactivated.", "bsky_inactive");
    const pds = pdsOf(env, b.didDoc, server);
    const prof = await hit("Bluesky", xrpc(pds, "app.bsky.actor.getProfile", { actor: b.did }), { headers: auth(b.accessJwt) }).catch(() => null);
    const p = prof?.status === 200 ? prof.body : {};
    const avatar = typeof p.avatar === "string" && p.avatar.startsWith("https://") ? p.avatar : "";
    return {
      tokens: { access: pack(pds, b.accessJwt), refresh: pack(pds, b.refreshJwt), expiresAt: jwtExpiry(b.accessJwt) },
      accounts: [{ id: b.did, name: String(p.displayName || b.handle).slice(0, 80), handle: b.handle, avatar }],
    };
  },

  async refresh(_env, refreshToken) {
    const s = unpack(refreshToken);
    const r = await hit("Bluesky", xrpc(s.s, "com.atproto.server.refreshSession"), { method: "POST", headers: auth(s.t) });
    if (r.status !== 200 || !r.body?.accessJwt) {
      const e = problem(r, "the login");
      throw e.kind === "rejected" ? new ProviderError("auth", "Bluesky no longer accepts SudoHook's login. Connect the account again.") : e;
    }
    return { access: pack(s.s, r.body.accessJwt), refresh: pack(s.s, r.body.refreshJwt), expiresAt: jwtExpiry(r.body.accessJwt) };
  },

  async stats(_env, o) {
    // Public numbers: no login needed. Bluesky counts no views.
    const r = await hit("Bluesky", xrpc("https://public.api.bsky.app", "app.bsky.feed.getPosts", { uris: o.externalId }));
    const p = r.body?.posts?.[0];
    if (r.status !== 200 || !p) throw problem(r, "the numbers");
    return { likes: p.likeCount, comments: p.replyCount, shares: (p.repostCount ?? 0) + (p.quoteCount ?? 0) };
  },

  async remove(_env, o) {
    const s = unpack(o.tokens.access);
    const rkey = o.externalId.split("/").pop();
    const r = await hit("Bluesky", xrpc(s.s, "com.atproto.repo.deleteRecord"), {
      method: "POST", headers: auth(s.t, { "Content-Type": "application/json" }), body: JSON.stringify({ repo: o.accountId, collection: "app.bsky.feed.post", rkey }),
    });
    if (r.status !== 200) throw problem(r, "to delete the post");
  },

  async comment(_env, o: CommentInput) {
    const s = unpack(o.tokens.access), did = o.accountId;
    const found = await hit("Bluesky", xrpc(s.s, "com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post", rkey: o.postId.split("/").pop()! }), { headers: auth(s.t) });
    if (found.status !== 200 || !found.body?.cid) throw problem(found, "the comment");
    const parent = { uri: o.postId, cid: String(found.body.cid) };
    const record: any = { $type: "app.bsky.feed.post", text: o.text, createdAt: new Date().toISOString(), reply: { root: parent, parent },
      facets: await facets(o.text, async (h) => { const r = await hit("Bluesky", xrpc(s.s, "com.atproto.identity.resolveHandle", { handle: h })); return r.status === 200 ? r.body?.did ?? null : null; }) };
    if (!record.facets.length) delete record.facets;
    const r = await hit("Bluesky", xrpc(s.s, "com.atproto.repo.createRecord"), { method: "POST", headers: auth(s.t, { "Content-Type": "application/json" }), body: JSON.stringify({ repo: did, collection: "app.bsky.feed.post", record }) });
    if (r.status !== 200 || !r.body?.uri) throw problem(r, "the comment");
  },

  async readComments(_env, o) {
    const r = await hit("Bluesky", xrpc("https://public.api.bsky.app", "app.bsky.feed.getPostThread", { uri: o.postId, depth: "2", parentHeight: "0" }));
    if (r.status !== 200) throw problem(r, "to show the replies");
    const mine = (x: any) => x?.post?.author?.did === o.accountId;
    const direct = (r.body?.thread?.replies ?? []).filter((x: any) => x?.post);
    // Direct replies, and what others answer under our own comment.
    const shown = [...direct, ...direct.filter(mine).flatMap((x: any) => (x.replies ?? []).filter((y: any) => y?.post && !mine(y)))];
    return shown.map((x: any) => ({
      id: String(x.post.uri), author: String(x.post.author.displayName || x.post.author.handle), text: String(x.post.record?.text ?? ""),
      at: Date.parse(x.post.record?.createdAt) || Date.now(), reply: mine(x) ? undefined : (x.replies ?? []).find(mine)?.post?.record?.text, mine: mine(x),
    }));
  },

  async replyComment(_env, o) {
    const s = unpack(o.tokens.access);
    const found = await hit("Bluesky", xrpc("https://public.api.bsky.app", "app.bsky.feed.getPosts", { uris: o.commentId }));
    const c = found.body?.posts?.[0];
    if (found.status !== 200 || !c?.cid) throw problem(found, "the reply");
    const parent = { uri: c.uri, cid: c.cid };
    const record = { $type: "app.bsky.feed.post", text: o.text, createdAt: new Date().toISOString(), reply: { root: c.record?.reply?.root ?? parent, parent } };
    const r = await hit("Bluesky", xrpc(s.s, "com.atproto.repo.createRecord"), { method: "POST", headers: auth(s.t, { "Content-Type": "application/json" }), body: JSON.stringify({ repo: o.accountId, collection: "app.bsky.feed.post", record }) });
    if (r.status !== 200 || !r.body?.uri) throw problem(r, "the reply");
  },

  async publish(env, o: PublishInput): Promise<PublishResult> {
    const s = unpack(o.tokens.access);
    const did = o.accountId;
    const videos = o.media.filter((m) => m.mime.startsWith("video/"));
    const photos = o.media.filter((m) => m.mime.startsWith("image/"));
    if (videos.length && photos.length) throw new ProviderError("rejected", "Bluesky can't mix photos and a video in one post.");
    if (videos.length > 1 || photos.length > 4) throw new ProviderError("rejected", "Bluesky takes up to 4 photos or 1 video per post.");
    if ([...new Intl.Segmenter().segment(o.text)].length > 300) throw new ProviderError("rejected", "Bluesky posts are limited to 300 characters.");

    if (videos.length) {
      const v = videos[0];
      // First time: send the video. Later times: ask whether Bluesky has finished processing it.
      const job: string = o.pending?.job ?? (await startVideo(env, s, did, v));
      const since: number = o.pending?.since ?? Date.now();
      let blob = null;
      for (let i = 0; i < 6 && !blob; i++) {
        blob = await videoStatus(env, s, job);
        if (!blob && i < 5) await sleep(3000);
      }
      if (!blob) {
        if (Date.now() - since > PROCESSING_LIMIT) throw new ProviderError("rejected", "Bluesky took too long to process the video.");
        return { pending: { job, since }, note: "Bluesky is processing the video" };
      }
      const embed: any = { $type: "app.bsky.embed.video", video: blob, alt: v.alt ?? "" };
      if (v.width && v.height) embed.aspectRatio = { width: v.width, height: v.height };
      return writePost(s, did, o.text, embed, o.options);
    }
    const images = [];
    for (const p of photos) images.push(await uploadPhoto(s, p));
    return writePost(s, did, o.text, images.length ? { $type: "app.bsky.embed.images", images } : null, o.options);
  },
};
