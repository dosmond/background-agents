import {
  DEFAULT_SESSION_MESSAGE_MODE,
  sessionMessageModeSchema,
  type SessionMessageMode,
  type SessionMessagePreferences,
} from "@open-inspect/shared/types/session-messages";
import type { SqlDatabase } from "./sql-database";

/**
 * Per-person "Messages between sessions" setting. A person without a row has the default, so
 * nothing is written until someone changes it.
 */
export class SessionMessagePreferenceStore {
  constructor(private readonly db: SqlDatabase) {}

  async get(userId: string): Promise<SessionMessagePreferences> {
    const row = await this.db
      .prepare("SELECT mode FROM session_message_preferences WHERE user_id = ?")
      .bind(userId)
      .first<{ mode: string }>();
    return { mode: parseMode(row?.mode) };
  }

  /** Whether any of `userIds` turned messages off, read in one query. */
  async anyOff(userIds: readonly string[]): Promise<boolean> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return false;
    const row = await this.db
      .prepare(
        `SELECT 1 AS off FROM session_message_preferences
         WHERE mode = 'off' AND user_id IN (${ids.map(() => "?").join(", ")}) LIMIT 1`
      )
      .bind(...ids)
      .first<{ off: number }>();
    return row !== null;
  }

  async set(userId: string, input: SessionMessagePreferences): Promise<SessionMessagePreferences> {
    await this.db
      .prepare(
        `INSERT INTO session_message_preferences (user_id, mode, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`
      )
      .bind(userId, input.mode, Date.now())
      .run();
    return input;
  }
}

function parseMode(raw: string | undefined): SessionMessageMode {
  const parsed = sessionMessageModeSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_SESSION_MESSAGE_MODE;
}
