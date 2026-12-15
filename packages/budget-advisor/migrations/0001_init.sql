-- Ledger schema. Money is integer cents; negative means money out of the owner's net position.
-- Dates are ISO YYYY-MM-DD; timestamps are ISO UTC.

-- One row per Plaid Item. Rows are never deleted, so the row count is the number of Plaid
-- slots used.
CREATE TABLE institutions (
  id TEXT PRIMARY KEY,
  plaid_item_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  access_token_encrypted TEXT,
  transactions_cursor TEXT,
  status TEXT NOT NULL DEFAULT 'ok'
    CHECK (status IN ('ok', 'needs_repair', 'error', 'disconnected')),
  last_synced_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES institutions (id),
  plaid_account_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  official_name TEXT,
  type TEXT NOT NULL CHECK (type IN ('depository', 'credit', 'loan', 'investment', 'other')),
  subtype TEXT,
  mask TEXT,
  current_balance_cents INTEGER,
  available_balance_cents INTEGER,
  is_hidden INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0, 1))
);

CREATE INDEX accounts_institution ON accounts (institution_id);

CREATE TABLE balance_snapshots (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  as_of_date TEXT NOT NULL,
  balance_cents INTEGER NOT NULL,
  PRIMARY KEY (account_id, as_of_date)
);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  parent_id TEXT REFERENCES categories (id),
  stance TEXT NOT NULL DEFAULT 'flexible' CHECK (stance IN ('protected', 'flexible', 'minimise')),
  is_income INTEGER NOT NULL DEFAULT 0 CHECK (is_income IN (0, 1))
);

-- Maps a Plaid personal finance category to one of the owner's categories. The key is either a
-- detailed Plaid category or a primary one; a detailed match wins over a primary match.
CREATE TABLE plaid_category_map (
  plaid_category TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories (id)
);

CREATE TABLE category_rules (
  id TEXT PRIMARY KEY,
  merchant_key TEXT NOT NULL UNIQUE,
  category_id TEXT NOT NULL REFERENCES categories (id),
  created_at TEXT NOT NULL
);

CREATE TABLE transactions (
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
    CHECK (category_source IN ('manual', 'rule', 'plaid', 'none')),
  -- Shared by both sides of a transfer between the owner's accounts. `pair:` groups are made
  -- automatically; `manual:` groups are a single row the owner marked by hand.
  transfer_group_id TEXT,
  -- Set when the owner says a row is not a transfer, so it is never paired automatically.
  never_pair INTEGER NOT NULL DEFAULT 0 CHECK (never_pair IN (0, 1)),
  notes TEXT
);

CREATE INDEX transactions_account_date ON transactions (account_id, posted_date);
CREATE INDEX transactions_date ON transactions (posted_date);
CREATE INDEX transactions_category ON transactions (category_id);
CREATE INDEX transactions_merchant_key ON transactions (merchant_key);
CREATE INDEX transactions_transfer_group ON transactions (transfer_group_id);
CREATE INDEX transactions_amount_date ON transactions (amount_cents, posted_date);

CREATE TABLE securities (
  id TEXT PRIMARY KEY,
  plaid_security_id TEXT NOT NULL UNIQUE,
  name TEXT,
  ticker TEXT,
  type TEXT
);

CREATE TABLE holdings (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  security_id TEXT NOT NULL REFERENCES securities (id),
  as_of_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  price_cents INTEGER,
  value_cents INTEGER NOT NULL,
  cost_basis_cents INTEGER,
  PRIMARY KEY (account_id, security_id, as_of_date)
);

CREATE TABLE investment_transactions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  plaid_investment_transaction_id TEXT NOT NULL UNIQUE,
  security_id TEXT REFERENCES securities (id),
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  subtype TEXT,
  quantity REAL NOT NULL DEFAULT 0,
  amount_cents INTEGER NOT NULL,
  fees_cents INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  transfer_group_id TEXT
);

CREATE INDEX investment_transactions_account_date ON investment_transactions (account_id, date);
CREATE INDEX investment_transactions_amount_date ON investment_transactions (amount_cents, date);

CREATE TABLE liabilities (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('credit', 'mortgage', 'student')),
  apr_bps INTEGER,
  minimum_payment_cents INTEGER,
  next_due_date TEXT,
  last_statement_balance_cents INTEGER,
  updated_at TEXT NOT NULL
);

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES institutions (id),
  triggered_by TEXT NOT NULL CHECK (triggered_by IN ('initial', 'webhook', 'cron', 'manual')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT CHECK (outcome IN ('ok', 'needs_repair', 'error')),
  added INTEGER NOT NULL DEFAULT 0,
  modified INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT
);

CREATE INDEX sync_runs_institution_started ON sync_runs (institution_id, started_at);
