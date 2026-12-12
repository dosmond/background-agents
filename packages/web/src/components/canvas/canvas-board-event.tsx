"use client";

import { parseSavedCanvasBoard } from "@open-inspect/shared/canvas/tools";
import type { ToolCallItemProps } from "@/components/tool-call-item";
import { CanvasIcon } from "@/components/ui/icons";
import { useSessionCanvasLinks } from "@/lib/session-canvas";
import { formatSessionEventTime } from "@/lib/time";

/**
 * A board the agent drew or changed with `save-canvas-board`, as a card that opens the canvas on
 * it. The board is read from the call's result; while the call runs, its name comes from the
 * call's arguments.
 */
export function CanvasBoardEvent({ event, showTime = true }: ToolCallItemProps) {
  const links = useSessionCanvasLinks();
  const saved = parseSavedCanvasBoard(event.output);
  const argumentName = typeof event.args.name === "string" ? event.args.name.trim() : "";
  const name = saved?.name || argumentName || "a board";
  const drawing = !saved && !event.output && event.status !== "completed";
  const time = showTime ? formatSessionEventTime(event.timestamp) : null;

  const label = (
    <>
      <CanvasIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {drawing ? "Drawing " : "Drew "}
        <span className="font-medium text-foreground">{name}</span>
        {saved && saved.version > 1 && <span className="tabular-nums"> v{saved.version}</span>}
        {drawing && "…"}
      </span>
    </>
  );
  const shell =
    "my-1.5 flex w-full max-w-md min-w-0 items-center gap-2.5 rounded-md border border-border bg-card px-3 py-2 text-left";

  if (drawing || !links) {
    return (
      <div className={shell} aria-busy={drawing || undefined}>
        {label}
        {time && <span className="shrink-0 text-xs text-muted-foreground/60">{time}</span>}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => links.openCanvas(saved?.boardId)}
      aria-label={`Open ${name} on the canvas`}
      className={`${shell} group/canvas transition hover:border-accent hover:bg-accent-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring`}
    >
      {label}
      <span className="shrink-0 text-xs text-muted-foreground transition group-hover/canvas:text-accent">
        Open
      </span>
    </button>
  );
}
