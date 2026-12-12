"use client";

import type { CanvasBoardSummary, CanvasComment } from "@open-inspect/shared/canvas/schema";
import { CommentIcon, XIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/** A comment's pin, at its place on the canvas. */
export interface CanvasPinSpot {
  comment: CanvasComment;
  board: CanvasBoardSummary;
  x: number;
  y: number;
}

/**
 * The pins to draw: one for each comment written on the version its board is at now, at the top
 * right of the spot it is about, or of the board for a comment on the whole board. A comment on an
 * earlier version is not drawn; its words stay in the conversation.
 */
export function pinsFor(
  comments: readonly CanvasComment[],
  boards: readonly CanvasBoardSummary[]
): CanvasPinSpot[] {
  const byId = new Map(boards.map((board) => [board.id, board]));
  const spots: CanvasPinSpot[] = [];
  for (const comment of comments) {
    const board = byId.get(comment.boardId);
    if (!board || board.version !== comment.boardVersion) continue;
    const area = comment.anchor.area;
    spots.push({
      comment,
      board,
      x: board.x + (area ? area.x + area.w : board.width),
      y: board.y + (area ? area.y : 0),
    });
  }
  return spots;
}

/** A comment's pin, the same size on screen at every zoom. */
export function CanvasPin({
  spot,
  author,
  open,
  onOpen,
}: {
  spot: CanvasPinSpot;
  author: string;
  open: boolean;
  onOpen: () => void;
}) {
  return (
    <div data-no-pan className="absolute z-10" style={{ left: spot.x, top: spot.y }}>
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={open}
        aria-label={`Comment by ${author}`}
        title={`Comment by ${author}`}
        className={cn(
          "grid size-7 place-items-center rounded-full rounded-bl-none border border-border bg-popover text-foreground shadow-md outline-hidden transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
          open && "border-accent ring-2 ring-accent"
        )}
        // Counter-scaled about its bottom left corner, which sits on the spot.
        style={{
          transform: "scale(calc(1 / var(--cv-z, 1))) translateY(-100%)",
          transformOrigin: "0 0",
        }}
      >
        <CommentIcon className="size-3.5" />
      </button>
    </div>
  );
}

/** A pinned comment, opened from its pin: who wrote it and what it says. */
export function PinnedComment({
  spot,
  author,
  onClose,
}: {
  spot: CanvasPinSpot;
  author: string;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label={`Comment by ${author} on ${spot.board.name}`}
      className="w-[300px] max-w-full overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center gap-2 border-b border-border py-1.5 pr-1.5 pl-3 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium">{author}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          v{spot.comment.boardVersion}
        </span>
        <button
          type="button"
          autoFocus
          onClick={onClose}
          aria-label="Close"
          className="grid size-6 place-items-center rounded-md text-muted-foreground outline-hidden transition hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <p className="max-h-[min(320px,50vh)] overflow-y-auto px-3 py-2.5 text-sm break-words whitespace-pre-wrap">
        {spot.comment.body}
      </p>
    </div>
  );
}
