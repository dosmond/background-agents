-- Budget's agents: the categoriser (Claude categorises what Plaid could not) and, later, the
-- recurring review. Each agent run is one call of the advisor's runner with its own token.

-- `category_source` gains 'agent', which SQLite cannot add to an existing CHECK, so the table is
-- rebuilt once: same columns plus `category_reason` (the agent's one-line reason) and
-- `agent_reviewed` (the categoriser has looked at the row, whatever it decided).
PRAGMA defer_foreign_keys = true;

CREATE TABLE transactions_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  plaid_transaction_id TEXT NOT NULL UNIQUE,
  posted_date TEXT NOT NULL,
  authorized_date TEXT,
  amount_cents INTEGER NOT NULL,
  merchant_name TEXT,
  description TEXT NOT NULL,
  merchant_key TEXT NOT NULL,
  is_pending INTEGER NOT NULL DEFAULT 0 CHECK (is_pending IN (0, 1)),
  plaid_category TEXT,
  plaid_category_primary TEXT,
  category_id TEXT NOT NULL DEFAULT 'uncategorised' REFERENCES categories (id),
  category_source TEXT NOT NULL DEFAULT 'none'
    CHECK (category_source IN ('manual', 'rule', 'agent', 'plaid', 'none')),
  -- Shared by both sides of a transfer between the owner's accounts. `pair:` groups are made
  -- automatically; `manual:` groups are a single row the owner marked by hand.
  transfer_group_id TEXT,
  -- Set when the owner says a row is not a transfer, so it is never paired automatically.
  never_pair INTEGER NOT NULL DEFAULT 0 CHECK (never_pair IN (0, 1)),
  notes TEXT,
  logo_url TEXT,
  website TEXT,
  merchant_entity_id TEXT,
  plaid_category_confidence TEXT,
  -- Why the categoriser chose the category; set only while `category_source` is 'agent'.
  category_reason TEXT,
  agent_reviewed INTEGER NOT NULL DEFAULT 0 CHECK (agent_reviewed IN (0, 1))
);

INSERT INTO transactions_new (id, account_id, plaid_transaction_id, posted_date, authorized_date,
  amount_cents, merchant_name, description, merchant_key, is_pending, plaid_category,
  plaid_category_primary, category_id, category_source, transfer_group_id, never_pair, notes,
  logo_url, website, merchant_entity_id, plaid_category_confidence)
SELECT id, account_id, plaid_transaction_id, posted_date, authorized_date, amount_cents,
  merchant_name, description, merchant_key, is_pending, plaid_category, plaid_category_primary,
  category_id, category_source, transfer_group_id, never_pair, notes, logo_url, website,
  merchant_entity_id, plaid_category_confidence
FROM transactions;

DROP TABLE transactions;
ALTER TABLE transactions_new RENAME TO transactions;

CREATE INDEX transactions_account_date ON transactions (account_id, posted_date);
CREATE INDEX transactions_date ON transactions (posted_date);
CREATE INDEX transactions_category ON transactions (category_id);
CREATE INDEX transactions_merchant_key ON transactions (merchant_key);
CREATE INDEX transactions_transfer_group ON transactions (transfer_group_id);
CREATE INDEX transactions_amount_date ON transactions (amount_cents, posted_date);
CREATE INDEX transactions_merchant_entity ON transactions (merchant_entity_id);
CREATE INDEX transactions_categoriser ON transactions (agent_reviewed, category_source);

-- One call of the runner. The token works only while the run is open and before its deadline.
CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('categorise', 'recurring_review')),
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'done', 'failed')),
  token_hash TEXT,
  deadline_at TEXT NOT NULL,
  -- The runner's closing message, for the log.
  summary TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX agent_runs_kind_status ON agent_runs (kind, status);

-- What a run may act on, fixed when it starts: the transactions a categorise run was given.
CREATE TABLE agent_run_items (
  run_id TEXT NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  PRIMARY KEY (run_id, item_id)
);

-- "Always put this merchant in that category?" Offered when the owner's and the categoriser's
-- choices for a merchant agree; accepting saves an ordinary rule.
CREATE TABLE rule_suggestions (
  id TEXT PRIMARY KEY,
  merchant_key TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories (id),
  transaction_count INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'dismissed')),
  created_at TEXT NOT NULL,
  UNIQUE (merchant_key, category_id)
);
