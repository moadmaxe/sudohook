-- SudoHook becomes a product for many people: users, workspaces, teams, connected channels, a queue per channel.
-- The one-person tables before this were test data only (nothing was ever posted for real), so they are replaced.
DROP VIEW IF EXISTS metrics;
DROP TABLE IF EXISTS net_metrics;
DROP TABLE IF EXISTS publish_events;
DROP TABLE IF EXISTS post_targets;
DROP TABLE IF EXISTS comments;
DROP TABLE IF EXISTS media;
DROP TABLE IF EXISTS channels;
DROP TABLE IF EXISTS settings;
DROP TABLE IF EXISTS posts;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  pass TEXT NOT NULL,                       -- pbkdf2$iterations$salt$hash, never the password
  avatar TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'en',
  timezone TEXT NOT NULL DEFAULT 'Europe/Paris',
  prefs TEXT NOT NULL DEFAULT '{}',         -- theme, clock, notification choices
  current_ws TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                      -- SHA-256 of the cookie, so a stolen database opens nothing
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  agent TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE login_attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX idx_attempts ON login_attempts(key, at);

CREATE TABLE resets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  owner_id TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/Paris',
  paused INTEGER NOT NULL DEFAULT 0,
  demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE members (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,                       -- owner, admin, editor, contributor (= editor whose posts need approval)
  channels TEXT,                            -- JSON list of channel ids this person may use; NULL = all
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX idx_members_user ON members(user_id);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,               -- SHA-256 of the link's secret
  invited_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL,                   -- practice, instagram, youtube…
  account_id TEXT NOT NULL,                 -- the account's id on that network
  name TEXT NOT NULL,
  handle TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  token TEXT,                               -- encrypted (AES-GCM)
  refresh TEXT,                             -- encrypted
  token_expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'ok',        -- ok, needs_refresh
  error TEXT,
  timezone TEXT NOT NULL DEFAULT 'Europe/Paris',
  paused INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  demo INTEGER NOT NULL DEFAULT 0,          -- part of the demo workspace: publishing is simulated
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_channels_account ON channels(workspace_id, provider, account_id);

CREATE TABLE posting_times (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  days INTEGER NOT NULL,                    -- bit 0 = Monday … bit 6 = Sunday
  time TEXT NOT NULL                        -- HH:MM in the channel's time zone
);
CREATE INDEX idx_times_channel ON posting_times(channel_id);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  channel_id TEXT,                          -- NULL for an idea
  author_id TEXT,
  status TEXT NOT NULL,                     -- idea, draft, pending (waiting for approval), scheduled, sending, published, failed
  text TEXT NOT NULL DEFAULT '',
  options TEXT NOT NULL DEFAULT '{}',       -- format, title, first comment, link…
  publish_at INTEGER,                       -- UTC milliseconds
  queued INTEGER NOT NULL DEFAULT 0,        -- 1 = takes the channel's next posting time
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  error TEXT,
  external_id TEXT,
  external_url TEXT,
  published_at INTEGER,
  approved_by TEXT,
  batch_id TEXT,                            -- posts made together in one go from the composer
  demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_posts_ws ON posts(workspace_id, publish_at);
CREATE INDEX idx_posts_due ON posts(status, publish_at);
CREATE INDEX idx_posts_channel ON posts(channel_id, status);

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  post_id TEXT,                             -- NULL = in the media library
  position INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,                     -- copies share the stored file
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  name TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  duration REAL,
  alt TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'main',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_media_post ON media(post_id);
CREATE INDEX idx_media_ws ON media(workspace_id, post_id);

CREATE TABLE tags (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL);
CREATE TABLE post_tags (post_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (post_id, tag_id));
CREATE TABLE channel_groups (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, channels TEXT NOT NULL DEFAULT '[]');
-- Snippets (pieces of text for the composer) and saved replies (for comments).
CREATE TABLE snippets (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT,
  kind TEXT NOT NULL,                       -- failed, needs_refresh, approval, approved, invite_accepted
  data TEXT NOT NULL DEFAULT '{}',
  link TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX idx_notes_user ON notifications(user_id, created_at);

-- Emails waiting to go out. Until an email service is connected (Phase B) they only land here and show in Test mode.
CREATE TABLE outbox (id TEXT PRIMARY KEY, to_email TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, sent_at INTEGER);

CREATE TABLE oauth_states (
  id TEXT PRIMARY KEY,                      -- the "state" sent to the network
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  verifier TEXT NOT NULL,                   -- PKCE
  created_at INTEGER NOT NULL
);

CREATE TABLE publish_events (id INTEGER PRIMARY KEY AUTOINCREMENT, post_id TEXT NOT NULL, at INTEGER NOT NULL, event TEXT NOT NULL, detail TEXT);

-- Numbers of one published post on its network.
CREATE TABLE metrics (
  post_id TEXT PRIMARY KEY,
  views INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0, comments INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0, saves INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, post_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, reply TEXT, done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_comments_ws ON comments(workspace_id, at);

-- The practice network: a pretend social network that lives inside SudoHook, so connecting, posting,
-- failures and expired logins can all be tried on the laptop. Its tables play the part of the other side.
CREATE TABLE practice_codes (code TEXT PRIMARY KEY, accounts TEXT NOT NULL, challenge TEXT NOT NULL, redirect TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE practice_tokens (token TEXT PRIMARY KEY, accounts TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE practice_state (account_id TEXT PRIMARY KEY, fail_next INTEGER NOT NULL DEFAULT 0);
CREATE TABLE practice_feed (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, text TEXT NOT NULL, media TEXT NOT NULL DEFAULT '[]', options TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
