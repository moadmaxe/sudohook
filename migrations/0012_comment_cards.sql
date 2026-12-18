-- Comment cards: several automatic first comments, each with its author, its channels and (optionally) a tag.
CREATE TABLE comment_cards (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, author_id TEXT, text TEXT NOT NULL, channels TEXT NOT NULL DEFAULT '[]', tag_id TEXT,
  paused INTEGER NOT NULL DEFAULT 0, used_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX comment_cards_ws ON comment_cards (workspace_id);
-- The single auto comment of before becomes a card.
INSERT INTO comment_cards (id, workspace_id, author_id, text, channels, created_at)
SELECT lower(hex(randomblob(12))), c.workspace_id, (SELECT user_id FROM members m WHERE m.workspace_id=c.workspace_id AND m.role='owner' LIMIT 1), c.auto_comment, json_group_array(c.id), CAST(strftime('%s','now') AS INTEGER)*1000
FROM channels c WHERE c.auto_comment<>'' GROUP BY c.workspace_id, c.auto_comment;
UPDATE channels SET auto_comment='';
