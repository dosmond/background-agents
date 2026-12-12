"use client";

import type { CanvasBoardSummary } from "@open-inspect/shared/canvas/schema";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDownIcon, PlayIcon, RefreshIcon } from "@/components/ui/icons";
import { BoardFrame } from "./board-frame";
import "./canvas.css";

/** The room left around a played board, on each side. */
const STAGE_PADDING_PX = 24;

const barButton =
  "inline-flex h-7 items-center gap-1.5 rounded-md px-2 outline-hidden transition hover:bg-primary-foreground/15 focus-visible:ring-2 focus-visible:ring-primary-foreground/50";

/**
 * Play: one board full window, running, with the pointer going to the board. The bar picks a
 * start point, restarts, and goes back; the left and right arrows move between boards, and
 * Escape goes back to the canvas. Keys pressed inside the board belong to the board.
 */
export function CanvasPlay({
  sessionId,
  boards,
  boardId,
  onBoard,
  onExit,
}: {
  sessionId: string;
  /** In reading order: the arrows move through them as given. */
  boards: CanvasBoardSummary[];
  /** The board being played, or null when nothing is. */
  boardId: string | null;
  onBoard: (boardId: string) => void;
  onExit: () => void;
}) {
  const board = boardId ? boards.find((candidate) => candidate.id === boardId) : undefined;
  return (
    <Dialog open={Boolean(board)} onOpenChange={(open) => !open && onExit()}>
      <DialogContent
        aria-describedby={undefined}
        // No entrance animation: a board that loads while the window around it is moving can
        // stay unpainted until the next repaint.
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 border-0 bg-muted p-0 data-[state=closed]:animate-none data-[state=open]:animate-none sm:rounded-none"
      >
        {board && (
          <PlayStage
            // Another board starts from its own first start point.
            key={board.id}
            sessionId={sessionId}
            boards={boards}
            board={board}
            onBoard={onBoard}
            onExit={onExit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PlayStage({
  sessionId,
  boards,
  board,
  onBoard,
  onExit,
}: {
  sessionId: string;
  boards: CanvasBoardSummary[];
  board: CanvasBoardSummary;
  onBoard: (boardId: string) => void;
  onExit: () => void;
}) {
  const [startIndex, setStartIndex] = useState(0);
  // Counts restarts, so the board's page is loaded again from its start point.
  const [run, setRun] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const start = board.starts[startIndex] ?? board.starts[0];

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () =>
      setScale(
        Math.min(
          1,
          (element.clientWidth - STAGE_PADDING_PX * 2) / board.width,
          (element.clientHeight - STAGE_PADDING_PX * 2) / board.height
        )
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [board.width, board.height]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      // A key pressed in a menu belongs to the menu.
      if (event.target instanceof Element && event.target.closest("[role=menu]")) return;
      const at = boards.findIndex((candidate) => candidate.id === board.id);
      if (event.key === "ArrowRight" && at < boards.length - 1) onBoard(boards[at + 1].id);
      else if (event.key === "ArrowLeft" && at > 0) onBoard(boards[at - 1].id);
      else if (event.key.toLowerCase() === "r") setRun((count) => count + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [boards, board.id, onBoard]);

  // The board keeps keys pressed inside it, so it passes Escape up. Only the board being played
  // is listened to.
  const page = useRef<Window | null>(null);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === null || event.source !== page.current) return;
      if ((event.data as { canvasEscape?: unknown } | null)?.canvasEscape === true) onExit();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onExit]);

  return (
    <>
      <div className="flex justify-center px-3 pt-3">
        <div className="flex h-10 max-w-full items-center gap-1 rounded-lg bg-primary pr-1.5 pl-3 text-[13px] whitespace-nowrap text-primary-foreground shadow-lg">
          <PlayIcon className="size-3 shrink-0" />
          <DialogTitle className="mx-1 max-w-[30vw] min-w-0 truncate text-[13px] leading-normal font-normal tracking-normal text-primary-foreground">
            {board.name}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Playing this board. R restarts it, the left and right arrows move between boards, and
            Escape goes back to the canvas.
          </DialogDescription>
          {board.starts.length > 1 ? (
            <>
              <span aria-hidden className="mx-1 h-4 w-px bg-primary-foreground/20" />
              <DropdownMenu>
                <DropdownMenuTrigger className={barButton}>
                  Start: {start.name}
                  <ChevronDownIcon className="size-3" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center" className="w-64">
                  <DropdownMenuLabel>Start points</DropdownMenuLabel>
                  {board.starts.map((candidate, index) => (
                    <DropdownMenuItem
                      key={index}
                      onSelect={() => {
                        setStartIndex(index);
                        setRun((count) => count + 1);
                      }}
                    >
                      <PlayIcon />
                      <span className="truncate">{candidate.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : null}
          <span aria-hidden className="mx-1 h-4 w-px bg-primary-foreground/20" />
          <button
            type="button"
            onClick={() => setRun((count) => count + 1)}
            aria-keyshortcuts="R"
            aria-label="Restart"
            className={barButton}
          >
            <RefreshIcon className="size-3.5" />
            <span className="hidden sm:inline">Restart</span>
          </button>
          <button type="button" onClick={onExit} aria-keyshortcuts="Escape" className={barButton}>
            Back to canvas
            <kbd className="hidden rounded-sm bg-primary-foreground/15 px-1 text-[11px] sm:inline">
              Esc
            </kbd>
          </button>
        </div>
      </div>
      <div ref={stage} className="grid min-h-0 flex-1 place-items-center overflow-hidden">
        <div
          className="overflow-hidden rounded-md shadow-xl ring-1 ring-border"
          style={{ width: board.width * scale, height: board.height * scale }}
        >
          <div
            style={{
              width: board.width,
              height: board.height,
              transform: `scale(${scale})`,
              transformOrigin: "0 0",
            }}
          >
            <BoardFrame
              // A restart, or another start point, loads the page again.
              key={`${run}:${startIndex}`}
              sessionId={sessionId}
              board={board}
              detail="live"
              interactive
              hash={start?.hash}
              onFrame={(frame) => {
                page.current = frame;
              }}
            />
          </div>
        </div>
      </div>
      <p className="hidden pb-3 text-center text-xs text-muted-foreground sm:block">
        {boards.length > 1 ? "← → move between boards · " : ""}R restarts · Esc goes back
      </p>
    </>
  );
}
