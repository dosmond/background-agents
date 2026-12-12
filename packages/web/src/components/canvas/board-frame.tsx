"use client";

import { boardDocument } from "@open-inspect/shared/canvas/frame";
import type { CanvasBoardSummary } from "@open-inspect/shared/canvas/schema";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { useCanvasBoardHtml } from "@/hooks/use-session-canvas";
import { colorSchemeOf } from "@/lib/color-themes";
import { cn } from "@/lib/utils";
import type { BoardDetail } from "./board-detail";

type Pair = [string | null, string | null];
type Slot = 0 | 1;

/**
 * A board's page at its own size. Board HTML is untrusted, so it is only ever shown as the
 * document `boardDocument` builds, in a frame with no access to this page.
 *
 * A new version loads behind the one on screen and fades in once it has loaded, so a change
 * never blinks. A board whose page has not arrived shows its outline shimmering; one that could
 * not be loaded says so and offers another try.
 */
export function BoardFrame({
  sessionId,
  board,
  detail,
  interactive = false,
  hash,
  className,
  onFrame,
}: {
  sessionId: string;
  board: Pick<CanvasBoardSummary, "id" | "name" | "width" | "height" | "version">;
  detail: BoardDetail;
  /** Takes clicks and keys, as in Play. Otherwise the canvas handles the pointer. */
  interactive?: boolean;
  /** Where a played board starts, as its start point's hash. */
  hash?: string;
  className?: string;
  /**
   * The board's own page once it has loaded, for asking it what is under a point. Null when the
   * board runs no scripts.
   */
  onFrame?: (page: Window | null) => void;
}) {
  const { resolvedTheme } = useTheme();
  const scheme = colorSchemeOf(resolvedTheme) ?? "light";
  const drawn = detail !== "outline";
  const { html, failed, retry } = useCanvasBoardHtml(sessionId, board.id, board.version, drawn);
  const still = detail !== "live";

  const [docs, setDocs] = useState<Pair>([null, null]);
  const [front, setFront] = useState<Slot>(0);
  // The same facts as the state above, readable from the effect and the load handler without
  // waiting for a render.
  const shown = useRef<{ docs: Pair; front: Slot; loading: Slot | null }>({
    docs: [null, null],
    front: 0,
    loading: null,
  });

  useEffect(() => {
    if (!drawn || html === null) return;
    const doc = boardDocument(html, { scheme, still, hash, title: board.name });
    const s = shown.current;
    const back: Slot = s.front === 0 ? 1 : 0;
    if (s.docs[s.front] === doc) return;
    // The frame behind already holds this document: an undo, or a theme switched back.
    if (s.docs[back] === doc && s.loading !== back) {
      s.front = back;
      setFront(back);
      return;
    }
    const at = s.docs[s.front] === null ? s.front : back;
    s.loading = at === s.front ? null : at;
    s.docs = at === 0 ? [doc, s.docs[1]] : [s.docs[0], doc];
    setDocs(s.docs);
  }, [html, board.name, scheme, still, hash, drawn]);

  const frames = useRef<(HTMLIFrameElement | null)[]>([null, null]);
  const loaded = (slot: Slot) => {
    const s = shown.current;
    if (s.loading === slot) {
      s.loading = null;
      s.front = slot;
      setFront(slot);
    }
    // The board's page is the wrapper's one frame.
    if (s.front === slot) {
      onFrame?.(still ? null : (frames.current[slot]?.contentWindow?.frames[0] ?? null));
    }
  };

  const size = { width: board.width, height: board.height };
  if (!drawn) {
    return <div aria-hidden className={cn("relative bg-background", className)} style={size} />;
  }
  const hasPage = docs[0] !== null || docs[1] !== null;

  return (
    <div className={cn("relative overflow-hidden bg-background", className)} style={size}>
      {docs.map((doc, index) =>
        doc === null ? null : (
          <iframe
            key={index}
            ref={(element) => {
              frames.current[index] = element;
            }}
            title={board.name}
            srcDoc={doc}
            sandbox={still ? "" : "allow-scripts"}
            referrerPolicy="no-referrer"
            allow=""
            inert={!interactive || index !== front}
            tabIndex={interactive && index === front ? 0 : -1}
            onLoad={() => loaded(index as Slot)}
            className={cn(
              "cv-fade absolute inset-0 block size-full border-0",
              index !== front && "opacity-0"
            )}
            style={{
              colorScheme: scheme,
              pointerEvents: interactive && index === front ? "auto" : "none",
            }}
          />
        )
      )}
      {!hasPage && !failed && <LoadingOutline />}
      {failed && <BoardProblem overlay={hasPage} onRetry={retry} />}
    </div>
  );
}

function LoadingOutline() {
  return (
    <div aria-hidden className="flex size-full flex-col gap-[3%] p-[4%]">
      <div className="cv-shimmer h-[4%] w-1/2 rounded-md" />
      <div className="cv-shimmer h-[3%] w-3/4 rounded-md" />
      <div className="cv-shimmer mt-[2%] h-1/2 w-3/5 rounded-xl" />
    </div>
  );
}

/** Shown at one size on screen whatever the zoom, so it can be read on a board zoomed far out. */
function BoardProblem({ overlay, onRetry }: { overlay: boolean; onRetry: () => void }) {
  return (
    <div
      role="status"
      data-no-pan
      className={cn(
        "cv-screen-text pointer-events-auto absolute flex items-center justify-center gap-[0.75em] bg-background text-muted-foreground",
        overlay ? "inset-x-0 bottom-0 border-t border-border py-[0.75em]" : "inset-0 flex-col"
      )}
    >
      <span>Couldn&apos;t load this board</span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-md border border-border px-[0.75em] py-[0.25em] text-foreground transition hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        Retry
      </button>
    </div>
  );
}
