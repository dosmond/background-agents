import {
  MAX_SESSION_FOLDERS_PER_USER,
  type SessionFolder,
  type SessionFoldersResponse,
} from "@open-inspect/shared/types/session-folders";
import type { SqlDatabase } from "./sql-database";

interface SessionFolderRow {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
}

interface SessionFolderAssignmentRow {
  session_id: string;
  folder_id: string;
}

/** Why a folder write was refused. */
export type SessionFolderWriteRefusal = "not_found" | "duplicate_name" | "limit_reached";

export type SessionFolderWriteResult =
  { ok: true; folder: SessionFolder } | { ok: false; reason: SessionFolderWriteRefusal };

function toFolder(row: SessionFolderRow): SessionFolder {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Names compare case-insensitively, so "Bugs" and "bugs" cannot both exist for one user. */
const SAME_NAME_SQL = `EXISTS (
  SELECT 1 FROM session_folders existing
  WHERE existing.user_id = ? AND lower(existing.name) = lower(?) AND existing.id != ?
)`;

/**
 * Personal sidebar folders. Every read and write is keyed by the owning user,
 * so one user's folders and filings are never visible to, or writable by, another.
 */
export class SessionFolderStore {
  constructor(private readonly db: SqlDatabase) {}

  /**
   * The user's folders, by name, and their filings of sessions that pass
   * `visibility` (a predicate on the `sessions` alias), so a filing never
   * reveals a session the user can no longer read.
   */
  async list(
    userId: string,
    visibility: { sql: string; params: unknown[] }
  ): Promise<SessionFoldersResponse> {
    const [folders, assignments] = await this.db.batch([
      this.db
        .prepare(
          `SELECT id, name, created_at, updated_at FROM session_folders
           WHERE user_id = ?
           ORDER BY lower(name) ASC, created_at ASC`
        )
        .bind(userId),
      this.db
        .prepare(
          `SELECT assignment.session_id, assignment.folder_id
           FROM session_folder_assignments assignment
           JOIN sessions ON sessions.id = assignment.session_id
           WHERE assignment.user_id = ?${visibility.sql ? ` AND ${visibility.sql}` : ""}`
        )
        .bind(userId, ...visibility.params),
    ]);
    return {
      folders: (folders.results as SessionFolderRow[]).map(toFolder),
      assignments: (assignments.results as SessionFolderAssignmentRow[]).map((row) => ({
        sessionId: row.session_id,
        folderId: row.folder_id,
      })),
    };
  }

  async get(userId: string, folderId: string): Promise<SessionFolder | null> {
    const row = await this.db
      .prepare(
        `SELECT id, name, created_at, updated_at FROM session_folders
         WHERE user_id = ? AND id = ?`
      )
      .bind(userId, folderId)
      .first<SessionFolderRow>();
    return row ? toFolder(row) : null;
  }

  /** Creates a folder unless the name is taken or the user is at the folder limit. */
  async create(input: {
    userId: string;
    folderId: string;
    name: string;
    now: number;
  }): Promise<SessionFolderWriteResult> {
    const { userId, folderId, name, now } = input;
    // One guarded statement, so concurrent creates cannot exceed the limit or duplicate a name.
    const result = await this.db
      .prepare(
        `INSERT INTO session_folders (id, user_id, name, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?
         WHERE NOT ${SAME_NAME_SQL}
           AND (SELECT COUNT(*) FROM session_folders WHERE user_id = ?) < ?`
      )
      .bind(
        folderId,
        userId,
        name,
        now,
        now,
        userId,
        name,
        folderId,
        userId,
        MAX_SESSION_FOLDERS_PER_USER
      )
      .run();
    if (result.meta.changes > 0) {
      return { ok: true, folder: { id: folderId, name, createdAt: now, updatedAt: now } };
    }
    return {
      ok: false,
      reason: (await this.hasFolderNamed(userId, name, folderId))
        ? "duplicate_name"
        : "limit_reached",
    };
  }

  async rename(input: {
    userId: string;
    folderId: string;
    name: string;
    now: number;
  }): Promise<SessionFolderWriteResult> {
    const { userId, folderId, name, now } = input;
    const result = await this.db
      .prepare(
        `UPDATE session_folders SET name = ?, updated_at = ?
         WHERE user_id = ? AND id = ? AND NOT ${SAME_NAME_SQL}`
      )
      .bind(name, now, userId, folderId, userId, name, folderId)
      .run();
    if (result.meta.changes === 0) {
      const exists = (await this.get(userId, folderId)) !== null;
      return { ok: false, reason: exists ? "duplicate_name" : "not_found" };
    }
    const folder = await this.get(userId, folderId);
    return folder ? { ok: true, folder } : { ok: false, reason: "not_found" };
  }

  /**
   * Deletes a folder. Its sessions return to the sidebar's default groups; the
   * returned count says how many filings were removed, or `null` if no such folder.
   */
  async delete(userId: string, folderId: string): Promise<{ unfiledCount: number } | null> {
    const [unfiled, deleted] = await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM session_folder_assignments
           WHERE user_id = ? AND folder_id = ?
             AND EXISTS (SELECT 1 FROM session_folders WHERE id = ? AND user_id = ?)`
        )
        .bind(userId, folderId, folderId, userId),
      this.db
        .prepare("DELETE FROM session_folders WHERE user_id = ? AND id = ?")
        .bind(userId, folderId),
    ]);
    if (deleted.meta.changes === 0) return null;
    return { unfiledCount: unfiled.meta.changes };
  }

  /**
   * Files a session into one of the user's folders, replacing any earlier
   * filing. Returns false when the folder is not the user's.
   */
  async assign(input: {
    userId: string;
    sessionId: string;
    folderId: string;
    now: number;
  }): Promise<boolean> {
    const { userId, sessionId, folderId, now } = input;
    const result = await this.db
      .prepare(
        `INSERT INTO session_folder_assignments (user_id, session_id, folder_id, updated_at)
         SELECT ?, ?, id, ? FROM session_folders WHERE id = ? AND user_id = ?
         ON CONFLICT (user_id, session_id) DO UPDATE SET
           folder_id = excluded.folder_id,
           updated_at = excluded.updated_at`
      )
      .bind(userId, sessionId, now, folderId, userId)
      .run();
    return result.meta.changes > 0;
  }

  /** Returns the session to the sidebar's default groups for this user. */
  async unassign(userId: string, sessionId: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM session_folder_assignments WHERE user_id = ? AND session_id = ?")
      .bind(userId, sessionId)
      .run();
  }

  private async hasFolderNamed(userId: string, name: string, exceptId: string): Promise<boolean> {
    const row = await this.db
      .prepare(`SELECT ${SAME_NAME_SQL} AS taken`)
      .bind(userId, name, exceptId)
      .first<{ taken: number }>();
    return row?.taken === 1;
  }
}
