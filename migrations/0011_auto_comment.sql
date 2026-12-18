-- A comment added by itself to every post of a channel, and a nudge to pin it where pinning is done by hand.
ALTER TABLE channels ADD COLUMN auto_comment TEXT NOT NULL DEFAULT '';
ALTER TABLE channels ADD COLUMN pin_remind INTEGER NOT NULL DEFAULT 1;
