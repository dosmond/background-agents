-- What Plaid tells us about a transaction's merchant, beyond its name: its logo and website, its
-- id (the same across differently worded statement lines), and how sure Plaid is of the category.
ALTER TABLE transactions ADD COLUMN logo_url TEXT;
ALTER TABLE transactions ADD COLUMN website TEXT;
ALTER TABLE transactions ADD COLUMN merchant_entity_id TEXT;
ALTER TABLE transactions ADD COLUMN plaid_category_confidence TEXT;

CREATE INDEX transactions_merchant_entity ON transactions (merchant_entity_id);

-- Set when an institution's next sync must start from the beginning of its history instead of its
-- saved cursor, so that rows synced before a new column existed get it filled. Cleared when that
-- sync saves its cursor.
ALTER TABLE institutions ADD COLUMN refetch_requested INTEGER NOT NULL DEFAULT 0
  CHECK (refetch_requested IN (0, 1));

UPDATE institutions SET refetch_requested = 1 WHERE status != 'disconnected';
