-- The owner's control room (the ADMIN_HOST address): its action log, site settings, plan history and suspended accounts.
CREATE TABLE admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  who TEXT NOT NULL,          -- the email Cloudflare Access proved
  action TEXT NOT NULL,       -- plan, suspend, restore, signout, delete_user, pause_ws, resume_ws, banner, network
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
-- Every plan change from now on (Stripe, end of a paid month, the control room), for churn and upgrades.
CREATE TABLE plan_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  plan_from TEXT NOT NULL,
  plan_to TEXT NOT NULL,
  source TEXT NOT NULL,       -- stripe, period_end, admin, test
  at INTEGER NOT NULL
);
CREATE INDEX plan_events_at ON plan_events (at);
ALTER TABLE users ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0;
CREATE INDEX users_created ON users (created_at);
CREATE INDEX posts_status ON posts (status, publish_at);
