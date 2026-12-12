"use client";

import { useCallback, useMemo, useState } from "react";
import useSWR, { mutate } from "swr";
import {
  canvasBoardSchema,
  canvasStateSchema,
  readingOrder,
  type CanvasBoardSummary,
  type CanvasComment,
} from "@open-inspect/shared/canvas/schema";
import { browserApiFetch, type BrowserApiPath } from "@/lib/browser-api-fetch";
import { sessionActionErrorMessage } from "@/lib/session-action-error";

export function sessionCanvasKey(sessionId: string): BrowserApiPath {
  return `/api/sessions/${sessionId}/canvas`;
}

const NO_BOARDS: CanvasBoardSummary[] = [];
const NO_COMMENTS: CanvasComment[] = [];

/** The message in a canvas route's error body, or `fallback` when it carries none. */
export async function canvasErrorMessage(response: Response, fallback: string): Promise<string> {
  if (response.status === 403) return sessionActionErrorMessage(response, fallback);
  const body: unknown = await response.json().catch(() => null);
  return body && typeof body === "object" && "error" in body && typeof body.error === "string"
    ? body.error
    : fallback;
}

/**
 * The session's canvas: its boards in reading order, without their HTML, and the comments on the
 * versions the boards are at now. The session socket revalidates it whenever the canvas changes.
 */
export function useSessionCanvas(sessionId: string): {
  boards: CanvasBoardSummary[];
  comments: CanvasComment[];
  /** False until the canvas has been read once. */
  loaded: boolean;
  error: Error | null;
  reload: () => void;
} {
  const key = sessionCanvasKey(sessionId);
  const { data, error } = useSWR<unknown>(key);
  const parsed = useMemo(
    () => (data === undefined ? null : canvasStateSchema.safeParse(data)),
    [data]
  );
  const boards = useMemo(
    () => (parsed?.success ? readingOrder(parsed.data.boards) : NO_BOARDS),
    [parsed]
  );
  const contractError = parsed && !parsed.success ? new Error("Invalid canvas response") : null;
  const reload = useCallback(() => void mutate(key), [key]);
  return {
    boards,
    comments: parsed?.success ? parsed.data.comments : NO_COMMENTS,
    loaded: Boolean(parsed?.success),
    error: error instanceof Error ? error : contractError,
    reload,
  };
}

async function fetchBoardHtml(key: BrowserApiPath): Promise<string> {
  const response = await browserApiFetch(key);
  if (!response.ok) throw new Error(`Board request failed (${response.status})`);
  return canvasBoardSchema.parse(await response.json()).html;
}

/**
 * One version of a board's HTML, or null while it loads. A version never changes, so it is read
 * once and kept; a board the agent changes arrives under its next version. Pass `enabled: false`
 * for a board that is not drawn, such as one far off screen.
 *
 * The HTML is untrusted: only `boardDocument` may render it.
 */
export function useCanvasBoardHtml(
  sessionId: string,
  boardId: string,
  version: number,
  enabled = true
): { html: string | null; failed: boolean; retry: () => void } {
  const key: BrowserApiPath | null = enabled
    ? `/api/sessions/${sessionId}/canvas/boards/${boardId}?v=${version}`
    : null;
  const {
    data,
    error,
    mutate: refetch,
  } = useSWR<string, Error>(key, fetchBoardHtml, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    shouldRetryOnError: false,
  });
  const retry = useCallback(() => void refetch(), [refetch]);
  return { html: data ?? null, failed: Boolean(error) && data === undefined, retry };
}

/** Undo a board's last change. Returns what to tell the person when it could not be done. */
export function useCanvasUndo(sessionId: string): {
  undo: (boardId: string) => Promise<string | null>;
  undoingBoardId: string | null;
} {
  const [undoingBoardId, setUndoingBoardId] = useState<string | null>(null);
  const undo = useCallback(
    async (boardId: string) => {
      setUndoingBoardId(boardId);
      try {
        const response = await browserApiFetch(
          `/api/sessions/${sessionId}/canvas/boards/${boardId}/undo`,
          { method: "POST" }
        );
        if (!response.ok) return await canvasErrorMessage(response, "The change was not undone.");
        await mutate(sessionCanvasKey(sessionId));
        return null;
      } catch {
        return "The change was not undone.";
      } finally {
        setUndoingBoardId(null);
      }
    },
    [sessionId]
  );
  return { undo, undoingBoardId };
}
