"use client";

import type { CanvasBoardSummary, CanvasComment } from "@open-inspect/shared/canvas/schema";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { XIcon } from "@/components/ui/icons";
import { useCanvasUndo, type CanvasCommentDraft } from "@/hooks/use-session-canvas";
import { CanvasPlay } from "./canvas-play";
import { CanvasView, type CanvasFocusRequest, type CanvasViewHandle } from "./canvas-view";

const headerButton =
  "rounded-sm p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The session's design canvas, beside the conversation or over it on a narrow screen: the boards
 * the agent drew, to pan and zoom, play as prototypes, undo, and comment on for the agent.
 */
export function SessionCanvasPane({
  sessionId,
  boards,
  loaded,
  failed,
  onReload,
  focusRequest,
  canChange,
  comments,
  onComment,
  commentAuthor,
  compact = false,
  onClose,
}: {
  sessionId: string;
  /** In reading order. */
  boards: CanvasBoardSummary[];
  /** False until the canvas has been read once. */
  loaded: boolean;
  /** The canvas could not be read. */
  failed: boolean;
  onReload: () => void;
  focusRequest: CanvasFocusRequest | null;
  /** Whether this person may undo a board's change. */
  canChange: boolean;
  comments: CanvasComment[];
  /** Absent when the session cannot take a message from this person. */
  onComment?: (draft: CanvasCommentDraft) => Promise<string | null>;
  commentAuthor: (comment: CanvasComment) => string;
  /** A phone: closer framing and bigger controls. */
  compact?: boolean;
  onClose: () => void;
}) {
  const view = useRef<CanvasViewHandle>(null);
  const [playingBoardId, setPlayingBoardId] = useState<string | null>(null);
  const { undo, undoingBoardId } = useCanvasUndo(sessionId);

  const play = useCallback((board: CanvasBoardSummary) => setPlayingBoardId(board.id), []);
  const stopPlaying = useCallback(() => setPlayingBoardId(null), []);
  const undoBoard = useCallback(
    async (board: CanvasBoardSummary) => {
      const failure = await undo(board.id);
      if (failure) toast.error(failure);
    },
    [undo]
  );

  return (
    <section
      aria-label="Design canvas"
      className="flex h-full min-h-0 min-w-0 flex-col border-l border-border-muted bg-background"
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border-muted pr-2 pl-4">
        <h2 className="text-sm font-medium text-foreground">Canvas</h2>
        {loaded && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {boards.length} {boards.length === 1 ? "board" : "boards"}
          </span>
        )}
        <span className="flex-1" />
        {boards.length > 0 && (
          <button
            type="button"
            onClick={() => view.current?.fit()}
            className="rounded-sm px-2 py-1 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            Fit
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Close canvas" className={headerButton}>
          <XIcon className="h-4 w-4" />
        </button>
      </header>

      {boards.length > 0 ? (
        <CanvasView
          ref={view}
          sessionId={sessionId}
          boards={boards}
          focusRequest={focusRequest}
          onPlay={play}
          onUndo={canChange ? undoBoard : undefined}
          undoingBoardId={undoingBoardId}
          comments={comments}
          onComment={onComment}
          commentAuthor={commentAuthor}
          compact={compact}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          {failed ? (
            <>
              <p className="text-sm font-medium text-foreground">Couldn&apos;t load the canvas</p>
              <button
                type="button"
                onClick={onReload}
                className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground transition hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                Retry
              </button>
            </>
          ) : loaded ? (
            <>
              <p className="text-sm font-medium text-foreground">Nothing on the canvas yet</p>
              <p className="max-w-xs text-sm text-pretty text-muted-foreground">
                Ask the agent for a mockup, and the boards it draws show up here.
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Loading the canvas…</p>
          )}
        </div>
      )}

      <CanvasPlay
        sessionId={sessionId}
        boards={boards}
        boardId={playingBoardId}
        onBoard={setPlayingBoardId}
        onExit={stopPlaying}
      />
    </section>
  );
}
