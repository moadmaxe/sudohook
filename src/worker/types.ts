export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;     // the files; without R2 it is made from FILES (see kvstore.ts)
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  FILES?: KVNamespace;
  /** Backblaze B2, set with `npm run storage:setup` (see b2.ts). */
  B2_ENDPOINT?: string; B2_BUCKET?: string; B2_KEY_ID?: string; B2_APP_KEY?: string;
  ASSETS: Fetcher;
  /* Instance settings (all optional, see README). */
  MAIL_FROM?: string;      // "Name <hello@your-domain>" for the emails (Resend)
  CONTACT_EMAIL?: string;  // reply-to address shown to people
  SELF_HOSTED?: string;    // "1" when run by scripts/selfhost.mjs (Docker or plain Node)
  DEFAULT_PLAN?: string;   // plan of new workspaces: free (default), essentials or team. Self-hosted: team
  WAITING_NETWORKS?: string; // networks only TESTER_EMAILS may connect (comma list, empty = all open)
  HIDDEN_NETWORKS?: string;  // networks nobody but TESTER_EMAILS sees in the picker (comma list, empty = none)
  TESTER_EMAILS?: string; // accounts that may connect networks that are not open to everyone (comma separated)
  LOCAL?: string;      // "1" only on the laptop (.dev.vars, never deployed): test mode, demo workspace, practice controls
  TOKEN_KEY?: string;  // 64 hex characters, encrypts the networks' tokens. A secret, set with `wrangler secret put`
  APP_URL?: string;    // the public https address once online (the every-minute clock uses it for links)
  RESEND_API_KEY?: string; // sends the emails (a secret)
  SIGNUP_EMAILS?: string; // online only: comma list of the emails allowed to sign up (everyone else is refused)
  /* The owner's control room (the ADMIN_HOST address, admin-auth.ts). Secrets: OWNER_EMAIL, ACCESS_AUD (the Access
     application's AUD tag), ACCESS_TEAM (the Zero Trust team name). Without all three, nobody gets in. */
  OWNER_EMAIL?: string; ACCESS_AUD?: string; ACCESS_TEAM?: string; ADMIN_HOST?: string;
  /* Real networks. The owner types these into .dev.vars (laptop) or `wrangler secret put` (online), never in a chat. */
  META_APP_ID?: string; META_APP_SECRET?: string; INSTAGRAM_CONFIG_ID?: string; FACEBOOK_CONFIG_ID?: string;
  INSTAGRAM_APP_ID?: string; INSTAGRAM_APP_SECRET?: string; INSTAGRAM_API_VERSION?: string;
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string;
  LINKEDIN_CLIENT_ID?: string; LINKEDIN_CLIENT_SECRET?: string; LINKEDIN_VERSION?: string;
  FACEBOOK_APP_ID?: string; FACEBOOK_APP_SECRET?: string; META_API_VERSION?: string;
  THREADS_APP_ID?: string; THREADS_APP_SECRET?: string;
  PINTEREST_APP_ID?: string; PINTEREST_APP_SECRET?: string;
  TIKTOK_CLIENT_KEY?: string; TIKTOK_CLIENT_SECRET?: string;
  X_CLIENT_ID?: string; X_CLIENT_SECRET?: string;
}

export type Role = "owner" | "admin" | "editor" | "contributor";

export interface User {
  id: string; email: string; name: string; avatar: string; lang: string; timezone: string;
  prefs: Record<string, any>; current_ws: string | null; created_at: number; has_password: boolean;
}
export interface Workspace { id: string; name: string; plan: string; owner_id: string; timezone: string; paused: number; demo: number; created_at: number }

export type Ctx = { Bindings: Env; Variables: { user: User; ws: Workspace; role: Role; access: string[] | null; ai?: { id: string; name: string }; aiBlocked?: string[] } };

/** What each plan allows. Payments come later (Phase C); until then everyone is on Free unless test mode switches it. */
/** The Studio: videos ordered per month, room for files in the workspace, and the largest file an AI may send. */
export const STUDIO: Record<string, { videos: number; storage: number; file: number }> = {
  free: { videos: 4, storage: 200 * 1048576, file: 100 * 1048576 },
  essentials: { videos: 40, storage: 1024 * 1048576, file: 500 * 1048576 },
  team: { videos: 150, storage: 3072 * 1048576, file: 500 * 1048576 },
};
export const studioPlan = (plan: string) => STUDIO[plan] ?? STUDIO.free;

export const PLANS: Record<string, { channels: number; members: number; scheduled: number }> = {
  free: { channels: 3, members: 2, scheduled: 10 },
  essentials: { channels: 10, members: 3, scheduled: 2000 },
  team: { channels: 25, members: 25, scheduled: 2000 },
};
