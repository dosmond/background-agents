-- The repositories a person wants offered first when they start a new session, in their order:
-- a JSON array of { repoOwner, repoName } (see @open-inspect/shared/types/repository-suggestions).
-- A person without a row has no suggestions. Rows are written only when someone saves the list.
CREATE TABLE repository_suggestion_preferences (
  user_id      TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repositories TEXT NOT NULL,
  updated_at   INTEGER NOT NULL
);
