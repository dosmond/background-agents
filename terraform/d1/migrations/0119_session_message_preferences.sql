-- Whether a person's agents may message sessions other than their own parent and children:
-- 'automatic' delivers such messages into the recipient's prompt queue, 'off' refuses them. A
-- person without a row gets 'automatic', the default in
-- @open-inspect/shared/types/session-messages. Rows are written only when someone changes the
-- setting, never per message.
CREATE TABLE session_message_preferences (
  user_id    TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode       TEXT NOT NULL CHECK (mode IN ('automatic', 'off')),
  updated_at INTEGER NOT NULL
);
