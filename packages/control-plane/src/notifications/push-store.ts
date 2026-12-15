import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  notificationPreferencesSchema,
  resolveNotificationPreferences,
  type NotificationPreferences,
  type PushDeviceRegistration,
} from "@open-inspect/shared/types/push-notifications";
import type { SqlDatabase } from "../db/sql-database";

/**
 * How often a device that registers again refreshes its row. The app registers on every launch, and
 * D1 bills each written row, so a repeat registration within this window (same token, same owner)
 * writes nothing.
 */
export const PUSH_DEVICE_REFRESH_INTERVAL_MS = 24 * 60 * 60_000;

/** Who to notify about a session: its owner, their preferences, and their registered devices. */
export interface PushRecipient {
  userId: string;
  preferences: NotificationPreferences;
  tokens: string[];
}

/**
 * Push devices and notification preferences. Each person reads and writes only their own rows: every
 * statement is keyed by the caller's user id, except the recipient lookup, which resolves a
 * session's owner itself.
 */
export class PushNotificationStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Register `device` for `userId`. A token registered under another account moves to this one, so
   * a phone signed in to a new account stops receiving the old one's notifications.
   */
  async registerDevice(userId: string, device: PushDeviceRegistration): Promise<void> {
    const now = this.now();
    await this.db
      .prepare(
        `INSERT INTO push_devices (token, user_id, platform, created_at, last_registered_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (token) DO UPDATE SET
           user_id = excluded.user_id,
           platform = excluded.platform,
           last_registered_at = excluded.last_registered_at
         WHERE push_devices.user_id IS NOT excluded.user_id
            OR push_devices.platform IS NOT excluded.platform
            OR push_devices.last_registered_at <= ?`
      )
      .bind(device.token, userId, device.platform, now, now, now - PUSH_DEVICE_REFRESH_INTERVAL_MS)
      .run();
  }

  /** Remove `token` if it belongs to `userId`; another person's device is left alone. */
  async unregisterDevice(userId: string, token: string): Promise<boolean> {
    const result = await this.db
      .prepare(`DELETE FROM push_devices WHERE token = ? AND user_id = ?`)
      .bind(token, userId)
      .run();
    return result.meta.changes > 0;
  }

  /** Forget tokens the push service reported as no longer registered on their device. */
  async deleteTokens(tokens: readonly string[]): Promise<void> {
    if (tokens.length === 0) return;
    await this.db
      .prepare(`DELETE FROM push_devices WHERE token IN (${tokens.map(() => "?").join(", ")})`)
      .bind(...tokens)
      .run();
  }

  async getPreferences(userId: string): Promise<NotificationPreferences> {
    const row = await this.db
      .prepare(`SELECT preferences FROM notification_preferences WHERE user_id = ?`)
      .bind(userId)
      .first<{ preferences: string }>();
    return row ? parseStoredPreferences(row.preferences) : DEFAULT_NOTIFICATION_PREFERENCES;
  }

  async setPreferences(
    userId: string,
    preferences: NotificationPreferences
  ): Promise<NotificationPreferences> {
    const validated = notificationPreferencesSchema.parse(preferences);
    await this.db
      .prepare(
        `INSERT INTO notification_preferences (user_id, preferences, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET
           preferences = excluded.preferences,
           updated_at = excluded.updated_at`
      )
      .bind(userId, JSON.stringify(validated), this.now())
      .run();
    return validated;
  }

  /**
   * The owner of `sessionId` with their preferences and devices, in one read. Null when the session
   * is unknown, has no owner, or the owner has no registered device: there is nobody to notify.
   */
  async recipientForSession(sessionId: string): Promise<PushRecipient | null> {
    const { results } = await this.db
      .prepare(
        `SELECT s.user_id AS user_id, d.token AS token, p.preferences AS preferences
         FROM sessions s
         JOIN push_devices d ON d.user_id = s.user_id
         LEFT JOIN notification_preferences p ON p.user_id = s.user_id
         WHERE s.id = ?
         ORDER BY d.created_at, d.token`
      )
      .bind(sessionId)
      .all<{ user_id: string; token: string; preferences: string | null }>();
    const first = results[0];
    if (!first) return null;
    return {
      userId: first.user_id,
      preferences:
        first.preferences === null
          ? DEFAULT_NOTIFICATION_PREFERENCES
          : parseStoredPreferences(first.preferences),
      tokens: results.map((row) => row.token),
    };
  }

  /**
   * Every active Owner with a registered device, with their preferences and devices: who Budget
   * notifies, since its ledger is the Owner's. Usually one person.
   */
  async ownerRecipients(): Promise<PushRecipient[]> {
    const { results } = await this.db
      .prepare(
        `SELECT u.id AS user_id, d.token AS token, p.preferences AS preferences
         FROM users u
         JOIN user_role_assignments ura ON ura.user_id = u.id
         JOIN roles r ON r.id = ura.role_id
         JOIN push_devices d ON d.user_id = u.id
         LEFT JOIN notification_preferences p ON p.user_id = u.id
         WHERE r.key = 'owner' AND u.suspended_at IS NULL
         ORDER BY u.id, d.created_at, d.token`
      )
      .all<{ user_id: string; token: string; preferences: string | null }>();
    const byUser = new Map<string, PushRecipient>();
    for (const row of results) {
      const recipient = byUser.get(row.user_id);
      if (recipient) {
        recipient.tokens.push(row.token);
        continue;
      }
      byUser.set(row.user_id, {
        userId: row.user_id,
        preferences:
          row.preferences === null
            ? DEFAULT_NOTIFICATION_PREFERENCES
            : parseStoredPreferences(row.preferences),
        tokens: [row.token],
      });
    }
    return [...byUser.values()];
  }
}

function parseStoredPreferences(raw: string): NotificationPreferences {
  try {
    return resolveNotificationPreferences(JSON.parse(raw));
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}
