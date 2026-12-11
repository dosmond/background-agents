-- Phones that receive push notifications about their owner's sessions, through Expo's push
-- service. A token belongs to one device; registering it again under another account moves it.
-- Rows are written only when a device registers or unregisters, never per notification.
CREATE TABLE push_devices (
  token              TEXT PRIMARY KEY NOT NULL,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform           TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at         INTEGER NOT NULL,
  last_registered_at INTEGER NOT NULL
);

CREATE INDEX idx_push_devices_user ON push_devices(user_id);

-- Which notifications each person wants, as JSON ({ enabled, kinds: { <kind>: boolean } }). A
-- person without a row gets the defaults in @open-inspect/shared/types/push-notifications.
CREATE TABLE notification_preferences (
  user_id     TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preferences TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
