import { isSessionPromptable } from "@open-inspect/shared/types/session-activity";
import type { SessionStatus } from "@open-inspect/shared/types/sessions";
import type { SqlDatabase } from "../../db/sql-database";

/** A computer counts as online for this long after it last checked in. */
export const LOCAL_HOST_ONLINE_WINDOW_MS = 30_000;
/**
 * How stale `last_seen_at` may get before a check-in rewrites it. The computer checks in every few
 * seconds; refreshing on each one spent most of D1's free daily write allowance. Kept well inside
 * LOCAL_HOST_ONLINE_WINDOW_MS so a computer that keeps checking in never looks offline.
 */
export const LOCAL_HOST_SEEN_REFRESH_MS = 15_000;
/** How long a request waits for the computer to collect it; matches the bootstrap token's life. */
export const LOCAL_COMMAND_TTL_MS = 15 * 60_000;
/** Longest host name stored; the desktop app sends the computer's name. */
const HOST_NAME_MAX_LENGTH = 120;
const RUNNER_VERSION_MAX_LENGTH = 64;
/** Most sessions one closed-sessions request may ask about; under D1's bound-parameter limit. */
export const CLOSED_SESSIONS_MAX_IDS = 90;

export type LocalSandboxCommand =
  | {
      kind: "launch";
      id: string;
      sessionId: string;
      sandboxId: string;
      bootstrapUrl: string;
      bootstrapToken: string;
    }
  | { kind: "stop"; id: string; sessionId: string; sandboxId: string };

interface CommandRow {
  id: string;
  session_id: string;
  sandbox_id: string;
  kind: string;
  bootstrap_url: string | null;
  bootstrap_token: string | null;
  created_at: number;
}

/**
 * The owner's computer and the requests waiting for it. Every read and write is keyed by the
 * owner's user id, so one person's computer never sees another person's sessions.
 */
export class LocalSandboxHostStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => number = Date.now
  ) {}

  /** Whether the owner's computer checked in within LOCAL_HOST_ONLINE_WINDOW_MS. */
  async isOnline(userId: string): Promise<boolean> {
    const row = await this.db
      .prepare(`SELECT last_seen_at FROM local_sandbox_hosts WHERE user_id = ?`)
      .bind(userId)
      .first<{ last_seen_at: number }>();
    return row !== null && this.now() - row.last_seen_at <= LOCAL_HOST_ONLINE_WINDOW_MS;
  }

  async enqueue(userId: string, command: LocalSandboxCommand): Promise<void> {
    const now = this.now();
    await this.db
      .prepare(
        `INSERT INTO local_sandbox_commands
           (id, user_id, session_id, sandbox_id, kind, bootstrap_url, bootstrap_token, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        command.id,
        userId,
        command.sessionId,
        command.sandboxId,
        command.kind,
        command.kind === "launch" ? command.bootstrapUrl : null,
        command.kind === "launch" ? command.bootstrapToken : null,
        now + LOCAL_COMMAND_TTL_MS,
        now
      )
      .run();
  }

  /**
   * Record the computer's check-in and hand it every live request, oldest first. Collected and
   * expired requests are deleted in the same transaction, so each is delivered at most once.
   */
  async checkIn(
    userId: string,
    host: { name: string; runnerVersion: string }
  ): Promise<LocalSandboxCommand[]> {
    const now = this.now();
    const [, , collected] = await this.db.batch<CommandRow>([
      this.db
        .prepare(
          `INSERT INTO local_sandbox_hosts (user_id, name, runner_version, last_seen_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (user_id) DO UPDATE SET
             name = excluded.name,
             runner_version = excluded.runner_version,
             last_seen_at = excluded.last_seen_at
           WHERE local_sandbox_hosts.last_seen_at <= ?
              OR local_sandbox_hosts.name IS NOT excluded.name
              OR local_sandbox_hosts.runner_version IS NOT excluded.runner_version`
        )
        .bind(
          userId,
          host.name.slice(0, HOST_NAME_MAX_LENGTH),
          host.runnerVersion.slice(0, RUNNER_VERSION_MAX_LENGTH),
          now,
          now - LOCAL_HOST_SEEN_REFRESH_MS
        ),
      this.db
        .prepare(`DELETE FROM local_sandbox_commands WHERE user_id = ? AND expires_at <= ?`)
        .bind(userId, now),
      this.db
        .prepare(
          `DELETE FROM local_sandbox_commands WHERE user_id = ?
           RETURNING id, session_id, sandbox_id, kind, bootstrap_url, bootstrap_token, created_at`
        )
        .bind(userId),
    ]);
    // RETURNING promises no order; a stop must follow the launch it stops.
    return [...(collected?.results ?? [])]
      .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
      .map(toCommand)
      .filter((command): command is LocalSandboxCommand => command !== null);
  }

  /**
   * Of the sessions the computer keeps folders for, the owner's that are closed (archived or
   * cancelled), whose folders it may now remove. A session that is missing or another person's is
   * never reported: the computer keeps what it cannot account for.
   */
  async closedSessions(userId: string, sessionIds: string[]): Promise<string[]> {
    const ids = [...new Set(sessionIds)].slice(0, CLOSED_SESSIONS_MAX_IDS);
    if (ids.length === 0) return [];
    const rows = await this.db
      .prepare(
        `SELECT id, status FROM sessions
         WHERE user_id = ? AND id IN (${ids.map(() => "?").join(", ")})`
      )
      .bind(userId, ...ids)
      .all<{ id: string; status: SessionStatus }>();
    return (
      (rows.results ?? [])
        // Strictly false: a status this build doesn't know is not taken as closed.
        .filter((row) => isSessionPromptable(row.status) === false)
        .map((row) => row.id)
    );
  }
}

function toCommand(row: CommandRow): LocalSandboxCommand | null {
  if (row.kind === "launch" && row.bootstrap_url && row.bootstrap_token) {
    return {
      kind: "launch",
      id: row.id,
      sessionId: row.session_id,
      sandboxId: row.sandbox_id,
      bootstrapUrl: row.bootstrap_url,
      bootstrapToken: row.bootstrap_token,
    };
  }
  if (row.kind === "stop") {
    return { kind: "stop", id: row.id, sessionId: row.session_id, sandboxId: row.sandbox_id };
  }
  return null;
}
