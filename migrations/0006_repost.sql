-- Winners and reposting: rules per workspace, and which post a repost copies.
ALTER TABLE workspaces ADD COLUMN repost TEXT;
ALTER TABLE posts ADD COLUMN repost_of TEXT;
