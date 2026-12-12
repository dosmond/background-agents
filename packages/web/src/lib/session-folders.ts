import type {
  SessionFolder,
  SessionFolderAssignment,
} from "@open-inspect/shared/types/session-folders";
import type { SessionInboxSession } from "@open-inspect/shared/types/session-inbox";

export interface SessionFolderGroup<T extends SessionInboxSession = SessionInboxSession> {
  folder: SessionFolder;
  sessions: T[];
}

export interface FolderedSidebarSessions<T extends SessionInboxSession = SessionInboxSession> {
  folderGroups: SessionFolderGroup<T>[];
  /** In-progress sessions not filed in a folder. */
  inProgress: T[];
  /** Recent sessions not filed in a folder. */
  finished: T[];
  /** GitHub PR review sessions not filed in a folder. */
  reviews: T[];
  /** The folder each filed session sits in, for the row's "Move to folder" menu. */
  folderIdBySessionId: ReadonlyMap<string, string>;
}

function sessionTimestamp(session: SessionInboxSession): number {
  return session.updatedAt || session.createdAt;
}

/**
 * Arranges the loaded sidebar sessions into the viewer's folders.
 *
 * Filed sessions leave the "In progress", "Recent" and "Reviews" groups for their folder,
 * most recently updated first. "Needs attention" is left as is, so filing a
 * session never hides that it is waiting on the viewer. Filings that point at a
 * folder the viewer no longer has are ignored.
 */
export function arrangeSessionsInFolders<T extends SessionInboxSession>(input: {
  folders: readonly SessionFolder[];
  assignments: readonly SessionFolderAssignment[];
  needsAttention: readonly T[];
  inProgress: readonly T[];
  finished: readonly T[];
  reviews?: readonly T[];
}): FolderedSidebarSessions<T> {
  const reviews = input.reviews ?? [];
  const folderIds = new Set(input.folders.map((folder) => folder.id));
  const folderIdBySessionId = new Map<string, string>();
  for (const assignment of input.assignments) {
    if (folderIds.has(assignment.folderId)) {
      folderIdBySessionId.set(assignment.sessionId, assignment.folderId);
    }
  }

  const sessionsByFolderId = new Map<string, T[]>();
  const placed = new Set<string>();
  for (const session of [
    ...input.needsAttention,
    ...input.inProgress,
    ...input.finished,
    ...reviews,
  ]) {
    const folderId = folderIdBySessionId.get(session.id);
    if (!folderId || placed.has(session.id)) continue;
    placed.add(session.id);
    const sessions = sessionsByFolderId.get(folderId) ?? [];
    sessions.push(session);
    sessionsByFolderId.set(folderId, sessions);
  }

  return {
    folderGroups: input.folders.map((folder) => ({
      folder,
      sessions: (sessionsByFolderId.get(folder.id) ?? []).sort(
        (first, second) => sessionTimestamp(second) - sessionTimestamp(first)
      ),
    })),
    inProgress: input.inProgress.filter((session) => !folderIdBySessionId.has(session.id)),
    finished: input.finished.filter((session) => !folderIdBySessionId.has(session.id)),
    reviews: reviews.filter((session) => !folderIdBySessionId.has(session.id)),
    folderIdBySessionId,
  };
}
