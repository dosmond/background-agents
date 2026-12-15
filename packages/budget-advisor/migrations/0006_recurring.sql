-- Recurring payments: what Budget's detection found in the ledger, what Claude and the owner made
-- of it, and the alerts it raised. Detection is plain code that runs after syncs and daily.

CREATE TABLE recurring_series (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'bill', 'loan', 'other')),
  -- candidate: found, not yet reviewed; unsure: Claude could not tell, the owner decides;
  -- active: recurring; not_recurring: a false match; cancelled: the owner ended it.
  status TEXT NOT NULL CHECK (status IN ('candidate', 'unsure', 'active', 'not_recurring', 'cancelled')),
  decided_by TEXT NOT NULL CHECK (decided_by IN ('detection', 'claude', 'owner')),
  cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
  amount_kind TEXT NOT NULL CHECK (amount_kind IN ('fixed', 'variable')),
  -- Positive: money out. The median of the last three charges.
  typical_amount_cents INTEGER NOT NULL,
  monthly_amount_cents INTEGER NOT NULL,
  first_charge_date TEXT NOT NULL,
  last_charge_date TEXT NOT NULL,
  next_expected_date TEXT NOT NULL,
  -- Consecutive expected charges that never came. At 2 the series "may have ended".
  missed_cycles INTEGER NOT NULL DEFAULT 0,
  logo_url TEXT,
  website TEXT,
  account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  -- Claude's one-line reason for its decision.
  review_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX recurring_series_status ON recurring_series (status);

-- The merchant groups (Plaid's merchant entity id, else the merchant key) a series' charges come
-- from. A series has one, or several after Claude merges two series into one.
CREATE TABLE recurring_series_keys (
  series_id TEXT NOT NULL REFERENCES recurring_series (id) ON DELETE CASCADE,
  match_key TEXT NOT NULL,
  -- Set for a key moved here by a merge: such a series takes its key's charges whatever their amount.
  merged INTEGER NOT NULL DEFAULT 0 CHECK (merged IN (0, 1)),
  PRIMARY KEY (series_id, match_key)
);

CREATE INDEX recurring_series_keys_key ON recurring_series_keys (match_key);

-- The charges detection last attributed to a series, rewritten on every detection.
CREATE TABLE recurring_series_charges (
  series_id TEXT NOT NULL REFERENCES recurring_series (id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
  PRIMARY KEY (series_id, transaction_id)
);

CREATE INDEX recurring_series_charges_transaction ON recurring_series_charges (transaction_id);

CREATE TABLE recurring_alerts (
  id TEXT PRIMARY KEY,
  series_id TEXT NOT NULL REFERENCES recurring_series (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('price_change', 'missed_charge', 'new_subscription')),
  -- JSON: the old and new amounts of a price change, the expected date of a missed charge.
  detail TEXT NOT NULL,
  -- The event's date: the charge's, or for a missed charge the day it became overdue.
  charge_date TEXT NOT NULL,
  notified_at TEXT,
  dismissed_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (series_id, kind, charge_date)
);

CREATE INDEX recurring_alerts_open ON recurring_alerts (dismissed_at, charge_date);
