ALTER TABLE posts ADD COLUMN example INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media ADD COLUMN role TEXT NOT NULL DEFAULT 'main';   -- main, cover, backup, subs

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE metrics (
  post_id TEXT PRIMARY KEY,
  views INTEGER NOT NULL,
  likes INTEGER NOT NULL,
  comments INTEGER NOT NULL,
  watched INTEGER NOT NULL           -- average % of the video watched
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  network TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  reply TEXT
);
