-- Comments read from the networks: the network's own id (so a comment is stored once) and when a post was last looked at.
ALTER TABLE comments ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX idx_comments_net ON comments(post_id, external_id);
ALTER TABLE posts ADD COLUMN comments_at INTEGER;
