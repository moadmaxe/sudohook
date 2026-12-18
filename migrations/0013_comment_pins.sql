-- A comment can be the pinned default of a channel: it then goes under every post there.
ALTER TABLE comment_cards ADD COLUMN pins TEXT NOT NULL DEFAULT '[]';
