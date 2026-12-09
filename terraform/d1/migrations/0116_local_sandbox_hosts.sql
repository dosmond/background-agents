-- Computers that run their owner's sessions: the desktop app checks in here, and a session whose
-- sandbox runs locally launches only while its owner's computer has checked in recently.
CREATE TABLE local_sandbox_hosts (
  user_id        TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  runner_version TEXT NOT NULL,
  last_seen_at   INTEGER NOT NULL
);

-- Launch and stop requests waiting for the owner's computer to collect them. A launch carries a
-- one-time bootstrap token for the session's environment; collecting a request deletes it.
CREATE TABLE local_sandbox_commands (
  id              TEXT PRIMARY KEY NOT NULL,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id      TEXT NOT NULL,
  sandbox_id      TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('launch', 'stop')),
  bootstrap_url   TEXT,
  bootstrap_token TEXT,
  expires_at      INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  CHECK ((kind = 'launch') = (bootstrap_url IS NOT NULL AND bootstrap_token IS NOT NULL))
);

CREATE INDEX idx_local_sandbox_commands_user ON local_sandbox_commands(user_id, created_at);
