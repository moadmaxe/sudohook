-- Mastodon: every server wants its own app registration (done once per server, kept here), and the login step
-- must remember which server the person chose.
ALTER TABLE oauth_states ADD COLUMN extra TEXT;
CREATE TABLE mastodon_apps (
  host TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL,              -- encrypted
  created_at INTEGER NOT NULL,
  PRIMARY KEY (host, redirect_uri)
);
