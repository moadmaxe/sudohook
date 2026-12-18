-- SudoHook Studio: an order of videos, one card per video, its versions and notes; the AI's upload tickets; ElevenLabs.
CREATE TABLE studio_orders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  idea TEXT NOT NULL,
  format TEXT NOT NULL,                  -- vertical, square, wide
  count INTEGER NOT NULL,
  start_date TEXT NOT NULL,              -- YYYY-MM-DD
  end_date TEXT NOT NULL,
  channels TEXT NOT NULL,                -- JSON list of channel ids
  language TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  answers TEXT NOT NULL DEFAULT '{}',    -- the short questions
  voice_id TEXT,
  voice_name TEXT,
  auto INTEGER NOT NULL DEFAULT 0,       -- 1 = new drafts go to the calendar without approval (off unless switched on)
  status TEXT NOT NULL DEFAULT 'open',   -- open, cancelled, deleted
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_studio_orders_ws ON studio_orders(workspace_id, created_at);
CREATE TABLE studio_videos (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  state TEXT NOT NULL,                   -- todo, working, draft, changes, approved, scheduled, removed ("published" is read from the posts)
  planned_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  claim_grant TEXT,                      -- the connected AI making it
  claim_name TEXT,
  claim_at INTEGER,
  prev_state TEXT,                       -- where it goes back if the AI gives up
  post_ids TEXT NOT NULL DEFAULT '[]',
  problem TEXT NOT NULL DEFAULT '',      -- why automatic scheduling or the AI stopped
  voice_chars INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_studio_videos_order ON studio_videos(order_id, n);
CREATE INDEX idx_studio_videos_ws ON studio_videos(workspace_id, state, created_at);
CREATE TABLE studio_versions (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  media_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',      -- what changed, in the AI's words
  ai_name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(video_id, n)
);
CREATE INDEX idx_studio_versions_media ON studio_versions(media_id);
CREATE TABLE studio_notes (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  version_n INTEGER NOT NULL,            -- the version the person was looking at
  at_seconds REAL,                       -- NULL = about the whole video
  text TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  seen_at INTEGER,                       -- the AI read it: only then can a new version count as answering it
  done_version INTEGER
);
CREATE INDEX idx_studio_notes_video ON studio_notes(video_id, created_at);
-- One file the AI is sending: a short-lived address, checked against the hash of its secret.
CREATE TABLE studio_uploads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  name TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  pieces INTEGER NOT NULL,
  got TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER NOT NULL
);
CREATE TABLE studio_audio (              -- voice files waiting to be fetched by the AI, kept a day
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE eleven_keys (               -- one per workspace; the key is encrypted and never sent back
  workspace_id TEXT PRIMARY KEY,
  key_enc TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  win_at INTEGER NOT NULL DEFAULT 0,
  win_n INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE eleven_samples (            -- a voice must be heard, then confirmed, before an order uses it
  workspace_id TEXT NOT NULL,
  voice_id TEXT NOT NULL,
  language TEXT NOT NULL,
  voice_name TEXT NOT NULL,
  heard_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  PRIMARY KEY (workspace_id, voice_id, language)
);
