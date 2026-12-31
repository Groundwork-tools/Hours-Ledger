-- One row per syncable record: an entry, a category, a verdict, and so on.
-- `data` is the same flat record the merge engine in app.js works with, tombstones
-- included ({"deleted":true,...}): a delete is a row that says so, never a missing row.
-- `rev` is unique and only grows, so "what changed since I last looked" is rev > N.
CREATE TABLE records (
  type TEXT NOT NULL,
  id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  data TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (type, id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX records_rev ON records (rev);

-- The highest rev handed out so far. One row.
CREATE TABLE counter (one INTEGER PRIMARY KEY CHECK (one = 1), rev INTEGER NOT NULL);
INSERT INTO counter (one, rev) VALUES (1, 0);

-- Signed-in devices. Only a hash of the cookie is stored.
CREATE TABLE logins (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Wrong passwords, for the lockout.
CREATE TABLE login_failures (at INTEGER NOT NULL, ip TEXT NOT NULL);
CREATE INDEX login_failures_at ON login_failures (at);
