-- The advisor: chats the owner starts, and the weekly briefs. Each question and its answer is a
-- turn. A turn's answer is written by the advisor runner, which reaches the ledger only through
-- the tool routes and proves itself with the turn's token while the turn is open.

CREATE TABLE advisor_chats (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('chat', 'brief')),
  title TEXT NOT NULL,
  -- A brief's week, as the date of its Monday. One brief per week.
  week_of TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((kind = 'brief') = (week_of IS NOT NULL))
);

CREATE UNIQUE INDEX advisor_chats_week ON advisor_chats (week_of) WHERE week_of IS NOT NULL;
CREATE INDEX advisor_chats_updated ON advisor_chats (updated_at);

CREATE TABLE advisor_turns (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES advisor_chats (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  question TEXT NOT NULL,
  -- The owner's date when they asked, YYYY-MM-DD: what "this month" and "today" mean to the advisor.
  today TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'done', 'failed')),
  -- The answer as Markdown; a line `{{block:N}}` places display block N.
  answer TEXT,
  -- JSON array of up to three follow-up questions the advisor suggests.
  follow_ups TEXT NOT NULL DEFAULT '[]',
  error_code TEXT,
  -- SHA-256 of the runner's token, kept only while the turn is open.
  token_hash TEXT,
  deadline_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE (chat_id, position)
);

-- What the advisor looked at, in order: one row per ledger query it ran.
CREATE TABLE advisor_steps (
  turn_id TEXT NOT NULL REFERENCES advisor_turns (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  summary TEXT NOT NULL,
  transaction_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (turn_id, position)
);

-- Charts, tables and transaction lists the advisor showed, computed from the ledger.
CREATE TABLE advisor_blocks (
  turn_id TEXT NOT NULL REFERENCES advisor_turns (id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (turn_id, number)
);
