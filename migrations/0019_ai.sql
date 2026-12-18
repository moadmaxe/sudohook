-- "Connect your AI": the AI apps that signed in through SudoHook's own OAuth and may use a workspace (mcp.ts, oauth.ts).
CREATE TABLE ai_clients (
  id TEXT PRIMARY KEY,               -- given at registration, or the https address of the app's own metadata file
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,       -- JSON list
  ip TEXT,                           -- hashed, to limit registrations
  fetched_at INTEGER NOT NULL
);
CREATE TABLE ai_codes (              -- one-time codes, 5 minutes
  id TEXT PRIMARY KEY,               -- SHA-256 of the code
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  write INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  host TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE ai_grants (             -- one connected AI; only hashes of its tokens are kept
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  host TEXT NOT NULL,
  write INTEGER NOT NULL,
  access_hash TEXT NOT NULL,
  access_expires INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL,
  refresh_expires INTEGER NOT NULL,
  prev_refresh_hash TEXT,
  rotated_at INTEGER,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  win_at INTEGER NOT NULL DEFAULT 0,
  win_n INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ai_grants_access ON ai_grants(access_hash);
CREATE INDEX idx_ai_grants_refresh ON ai_grants(refresh_hash);
CREATE INDEX idx_ai_grants_user ON ai_grants(user_id);
