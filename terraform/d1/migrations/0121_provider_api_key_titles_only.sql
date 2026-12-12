-- An API key restricted to naming sessions: no agent (harness) can use it.
ALTER TABLE model_provider_accounts ADD COLUMN titles_only INTEGER NOT NULL DEFAULT 0
  CHECK (titles_only IN (0, 1));
