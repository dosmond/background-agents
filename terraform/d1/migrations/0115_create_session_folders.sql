-- Personal sidebar folders. Each user organizes the sessions they can see into their own
-- folders; a session sits in at most one of a user's folders, and other users never see them.
CREATE TABLE session_folders (
  id         TEXT PRIMARY KEY NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_session_folders_user ON session_folders(user_id, name);

-- Deleting a folder (or the session) removes the assignment, which returns the session to
-- the sidebar's default groups.
CREATE TABLE session_folder_assignments (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  folder_id  TEXT NOT NULL REFERENCES session_folders(id) ON DELETE CASCADE,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, session_id)
);

CREATE INDEX idx_session_folder_assignments_folder ON session_folder_assignments(folder_id);
CREATE INDEX idx_session_folder_assignments_session ON session_folder_assignments(session_id);
