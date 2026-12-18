-- Plan changes that wait for the end of the paid month, and what is over a smaller plan.
ALTER TABLE workspaces ADD COLUMN next_plan TEXT;
ALTER TABLE workspaces ADD COLUMN period_end INTEGER;
ALTER TABLE channels ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
