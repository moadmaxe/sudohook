ALTER TABLE posts ADD COLUMN repost_of TEXT;                      -- the first post this one is a copy of
ALTER TABLE posts ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;     -- 1 = created by automatic reposting
ALTER TABLE comments ADD COLUMN done INTEGER NOT NULL DEFAULT 0;

CREATE TABLE channels (
  network TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);
-- (no accounts are added here: channels are connected by each workspace)
