-- Harnesses (agents) a new session may run on: a JSON array of harness ids.
-- NULL means every harness is enabled, the behavior before this setting existed.
ALTER TABLE model_preferences ADD COLUMN enabled_harnesses TEXT;
