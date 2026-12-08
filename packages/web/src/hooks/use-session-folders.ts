import useSWR from "swr";
import {
  sessionFolderSchema,
  sessionFoldersResponseSchema,
  type SessionFolder,
  type SessionFoldersResponse,
} from "@open-inspect/shared/types/session-folders";
import { browserApiFetch, type BrowserApiPath } from "@/lib/browser-api-fetch";

export const SESSION_FOLDERS_KEY = "/api/session-folders";

const EMPTY_SESSION_FOLDERS: SessionFoldersResponse = { folders: [], assignments: [] };

async function fetchSessionFolders(): Promise<SessionFoldersResponse> {
  const response = await browserApiFetch(SESSION_FOLDERS_KEY);
  if (!response.ok) throw new Error("Failed to load session folders");
  return sessionFoldersResponseSchema.parse(await response.json());
}

async function sendJson(
  path: BrowserApiPath,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  fallbackMessage: string,
  body?: unknown
): Promise<unknown> {
  const response = await browserApiFetch(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : fallbackMessage;
    throw new Error(message);
  }
  return payload;
}

function parseFolder(payload: unknown): SessionFolder {
  const folder =
    typeof payload === "object" && payload !== null && "folder" in payload
      ? payload.folder
      : undefined;
  return sessionFolderSchema.parse(folder);
}

function byName(first: SessionFolder, second: SessionFolder): number {
  return first.name.localeCompare(second.name, undefined, { sensitivity: "base" });
}

/**
 * The viewer's personal sidebar folders and the mutations that organize them.
 * Writes update the cached list in place, then revalidate against the server.
 */
export function useSessionFolders() {
  const { data, error, isLoading, mutate } = useSWR(SESSION_FOLDERS_KEY, fetchSessionFolders);
  const current = data ?? EMPTY_SESSION_FOLDERS;

  async function createFolder(name: string): Promise<SessionFolder> {
    const folder = parseFolder(
      await sendJson(SESSION_FOLDERS_KEY, "POST", "Failed to create folder", { name })
    );
    await mutate(
      (previous = EMPTY_SESSION_FOLDERS) => ({
        ...previous,
        folders: [...previous.folders, folder].sort(byName),
      }),
      { revalidate: false }
    );
    return folder;
  }

  async function renameFolder(folderId: string, name: string): Promise<void> {
    const folder = parseFolder(
      await sendJson(
        `/api/session-folders/${encodeURIComponent(folderId)}`,
        "PATCH",
        "Failed to rename folder",
        { name }
      )
    );
    await mutate(
      (previous = EMPTY_SESSION_FOLDERS) => ({
        ...previous,
        folders: previous.folders
          .map((existing) => (existing.id === folderId ? folder : existing))
          .sort(byName),
      }),
      { revalidate: false }
    );
  }

  async function deleteFolder(folderId: string): Promise<void> {
    await sendJson(
      `/api/session-folders/${encodeURIComponent(folderId)}`,
      "DELETE",
      "Failed to delete folder"
    );
    await mutate(
      (previous = EMPTY_SESSION_FOLDERS) => ({
        folders: previous.folders.filter((folder) => folder.id !== folderId),
        assignments: previous.assignments.filter((assignment) => assignment.folderId !== folderId),
      }),
      { revalidate: false }
    );
  }

  /** Files a session into a folder, or back into the default groups with `null`. */
  async function moveSession(sessionId: string, folderId: string | null): Promise<void> {
    const apply = (previous: SessionFoldersResponse = EMPTY_SESSION_FOLDERS) => ({
      ...previous,
      assignments: [
        ...previous.assignments.filter((assignment) => assignment.sessionId !== sessionId),
        ...(folderId ? [{ sessionId, folderId }] : []),
      ],
    });
    await mutate(
      sendJson(
        `/api/sessions/${encodeURIComponent(sessionId)}/folder`,
        "PUT",
        "Failed to move session",
        { folderId }
      ).then(() => undefined),
      {
        optimisticData: apply,
        populateCache: (_result, latest) => apply(latest),
        rollbackOnError: true,
        revalidate: false,
      }
    );
  }

  return {
    folders: current.folders,
    assignments: current.assignments,
    loading: isLoading,
    error,
    createFolder,
    renameFolder,
    deleteFolder,
    moveSession,
  };
}
