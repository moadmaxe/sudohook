import "../../public/rules.js";
import { ProviderError } from "./errors";
import { bluesky } from "./networks/bluesky";
import { discord } from "./networks/discord";
import { telegram } from "./networks/telegram";
import { mastodon } from "./networks/mastodon";
import { facebook } from "./networks/facebook";
import { linkedin } from "./networks/linkedin";
import { pinterest } from "./networks/pinterest";
import { threads } from "./networks/threads";
import { tiktok } from "./networks/tiktok";
import { x } from "./networks/x";
import { instagram } from "./networks/instagram";
import { youtube } from "./networks/youtube";
import { practice } from "./practice";
import type { Env } from "./types";

declare global { var SH_RULES: any }
export const RULES = globalThis.SH_RULES as {
  NETWORKS: Record<string, { name: string; ready?: boolean; paid?: boolean; formats: Record<string, any> }>;
  SETUP: Record<string, string>;
  CAN_COMMENT: string[];
  pickCard<T extends { text: string; channels: string[]; tag_id: string | null; paused: boolean; used_at: number; created_at: number; pins?: string[] }>(cards: T[], channelId: string, tagIds: string[], max: number): T | null;
  COMMENT_MAX: Record<string, number>;
  CAN_EDIT: string[];
  reach(m: any, byViews: boolean): number;
  timesUsual(m: any, usual: number, byViews: boolean): number;
  CAN_DELETE: string[];
  CAN_EDIT_COMMENT: string[];
  formatsOf(n: string): string[];
  check(network: string, format: string, post: { text: string; title?: string; media: any[] }): { key: string; ok: boolean; level: string; vars: any }[];
  blocking(checks: any[]): any[];
};

export interface TokenSet { access: string; refresh?: string | null; expiresAt?: number | null }
/** `tokens`: set when each account has its own key (Facebook Pages); else the login's tokens are used. */
export interface RemoteAccount { id: string; name: string; handle: string; avatar: string; tokens?: TokenSet }
/** One file of a post. `url` needs a SudoHook login; `publicUrl` is a signed link that works for a day without one
 *  (Instagram downloads the file itself); `open()` reads the file to send it (Bluesky, YouTube). */
export interface OutMedia {
  id: string; url: string; publicUrl: string; mime: string; size?: number;
  width?: number; height?: number; duration?: number; alt?: string;
  open(): Promise<{ body: ReadableStream; size: number }>;
}
export interface PublishInput {
  tokens: TokenSet; accountId: string; text: string; options: Record<string, any>; media: OutMedia[];
  /** What the network was still working on at the last try (a video being processed), if anything. */
  pending?: any;
}
/** Published, or "still processing on the network's side: ask again in a minute" (pending is kept and given back). */
export type PublishResult = { id: string; url?: string } | { pending: any; note?: string };

export type CommentInput = { tokens: { access: string }; accountId: string; postId: string; text: string; options: Record<string, any> };

export { ProviderError };

/**
 * One social network, built on its official API. Two ways in:
 * - "oauth": the person logs in on the network's own page (authorization code + PKCE where the network supports it);
 * - "password": no login page; the person gives a key the network made for apps like this one. Bluesky uses it once
 *   to open a session; a Discord webhook and a Telegram bot token are the key itself and are kept, encrypted.
 */
export interface Provider {
  id: string;
  kind?: "oauth" | "password";
  /** The login page depends on a server the person names (Mastodon). */
  needsInstance?: boolean;
  ready(env: Env): boolean;
  authorizeUrl(env: Env, o: { origin: string; state: string; redirectUri: string; challenge: string; instance?: string }): string | Promise<string>;
  exchange(env: Env, o: { code: string; redirectUri: string; verifier: string; instance?: string }): Promise<{ tokens: TokenSet; accounts: RemoteAccount[] }>;
  login?(env: Env, o: { identifier: string; password: string; service?: string }): Promise<{ tokens: TokenSet; accounts: RemoteAccount[] }>;
  refresh(env: Env, refreshToken: string): Promise<TokenSet>;
  publish(env: Env, o: PublishInput): Promise<PublishResult>;
  /** Write the first comment (a reply, on some networks) under a post just published. Networks in RULES.CAN_COMMENT. */
  comment?(env: Env, o: CommentInput): Promise<void | string>; // the comment's id, where it helps to link to it
  /** Change the text (and title) of a published post. Only networks listed in RULES.CAN_EDIT have it. */
  edit?(env: Env, o: EditInput): Promise<void>;
  /** Change (or, with an empty text, remove) the first comment of a published post. Gives back the comment's id.
   *  `commentId` is missing for comments written before SudoHook kept it: then it is found by its old text. */
  editComment?(env: Env, o: { tokens: { access: string }; accountId: string; postId: string; commentId?: string; oldText: string; text: string; options: Record<string, any> }): Promise<string>;
  /** Give a published video its thumbnail (the cover chosen in SudoHook). */
  setCover?(env: Env, o: { tokens: { access: string }; externalId: string; image: ArrayBuffer; mime: string }): Promise<void | "later">; // "later": not ready for it yet
  /** The comments other people left under a post, with this account's answer where there is one. */
  readComments?(env: Env, o: { tokens: { access: string }; accountId: string; postId: string }): Promise<{ id: string; author: string; text: string; at: number; reply?: string; mine?: boolean }[]>;
  /** Answer one of those comments. */
  replyComment?(env: Env, o: { tokens: { access: string }; accountId: string; postId: string; commentId: string; text: string }): Promise<void>;
  /** Tell the network to forget the permission this channel was given (on disconnect). */
  revoke?(env: Env, token: string): Promise<void>;
  /** Delete a published post. Already gone counts as deleted. Only networks in RULES.CAN_DELETE have it. */
  remove?(env: Env, o: RemoveInput): Promise<void>;
  /** The numbers of a published post. Networks without it give none. */
  stats?(env: Env, o: RemoveInput): Promise<Numbers>;
}
export interface Numbers { views?: number; likes?: number; comments?: number; shares?: number; saves?: number; clicks?: number }
export interface RemoveInput { tokens: TokenSet; accountId: string; externalId: string }
export interface EditInput {
  privacy?: string; // YouTube: who can see the video, only when it is being changed
  tokens: TokenSet; accountId: string; externalId: string; text: string; title: string; video: boolean }

/** A network whose developer app does not exist yet: shown in the picker as "coming", refuses everything else. */
const planned = (id: string): Provider => {
  const no = () => { throw new ProviderError("temporary", `${RULES.NETWORKS[id]?.name ?? id} is not connected to SudoHook yet.`); };
  return { id, ready: () => false, authorizeUrl: no, exchange: no as any, refresh: no as any, publish: no as any };
};

const REAL: Record<string, Provider> = { practice: practice as unknown as Provider, bluesky, mastodon, instagram, youtube, facebook, linkedin, pinterest, threads, tiktok, x, discord, telegram };
export const PROVIDERS: Record<string, Provider> = Object.fromEntries(
  Object.keys(RULES.NETWORKS).map((id) => [id, REAL[id] ?? planned(id)]),
);
