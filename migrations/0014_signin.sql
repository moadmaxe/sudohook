-- Sign in with a social account, and emails confirmed by a 6-digit code.
ALTER TABLE users ADD COLUMN email_ok INTEGER NOT NULL DEFAULT 0;   -- 1 = the person proved the address is theirs
CREATE TABLE identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,                    -- the person's id on that network
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX identities_user ON identities(user_id);
-- One sign-in in progress (an hour at most). id = SHA-256 of a cookie, so only the browser that started it can end it.
CREATE TABLE sign_ins (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  state TEXT NOT NULL,
  verifier TEXT NOT NULL,
  instance TEXT,
  invite TEXT,
  lang TEXT NOT NULL,
  timezone TEXT NOT NULL,
  subject TEXT,
  name TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  email TEXT,
  email_proven INTEGER NOT NULL DEFAULT 0,
  code TEXT,                                -- SHA-256 of the emailed code
  code_at INTEGER,
  tries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
