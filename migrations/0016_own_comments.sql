-- Our own comments are shown in the inbox too, marked so they never wait for an answer.
ALTER TABLE comments ADD COLUMN mine INTEGER NOT NULL DEFAULT 0;
