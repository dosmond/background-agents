"use client";

import {
  CANVAS_COMMENT_MAX_CHARS,
  canvasCommentAnchorSchema,
  type CanvasBoardSummary,
  type CanvasCommentAnchor,
} from "@open-inspect/shared/canvas/schema";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import { CommentIcon } from "@/components/ui/icons";
import { Textarea } from "@/components/ui/textarea";
import type { Rect } from "./use-camera";

/** What a live board answered about the element under a point, in the board's own pixels. */
export interface ProbeHit {
  rect: Rect;
  label: string;
  selector: string;
}

export interface HoveredElement extends ProbeHit {
  boardId: string;
}

/** The probe's labels are cut to this length; a longer one is cut here too. */
const PROBE_LABEL_MAX_CHARS = 80;
/** Space between a card and the spot it belongs to, and between a card and the canvas's edge. */
const ANCHORED_GAP_PX = 12;
const ANCHORED_MARGIN_PX = 12;

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * The element a probe reply names, `null` when the board said nothing is there, or `undefined`
 * when the message is not the answer to the question last asked: another window sent it, or it
 * answers an earlier question. The board is untrusted, so a reply that is not the probe's shape,
 * or names an element by a path the probe would not build, names nothing.
 */
export function readProbeReply(
  data: unknown,
  source: unknown,
  asked: { id: number; page: Window | null }
): ProbeHit | null | undefined {
  if (!asked.page || source !== asked.page) return undefined;
  const reply = (data as { canvasProbeReply?: unknown } | null)?.canvasProbeReply;
  if (!reply || typeof reply !== "object") return undefined;
  const { id, hit } = reply as { id?: unknown; hit?: unknown };
  if (id !== asked.id) return undefined;
  if (!hit || typeof hit !== "object") return null;
  const { rect, label, selector } = hit as {
    rect?: Partial<Rect>;
    label?: unknown;
    selector?: unknown;
  };
  if (!rect || !finite(rect.x) || !finite(rect.y) || !finite(rect.w) || !finite(rect.h))
    return null;
  if (typeof label !== "string" || typeof selector !== "string") return null;
  if (!canvasCommentAnchorSchema.shape.selector.safeParse(selector).success) return null;
  return {
    rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
    label: label.slice(0, PROBE_LABEL_MAX_CHARS),
    selector,
  };
}

/**
 * Asks the live board under the pointer what element is there, at most once a frame, and keeps
 * the latest answer. Boards report their page with `register` once loaded; only the board asked
 * last is listened to, and only for its answer to the latest question.
 */
export function useBoardProbe(active: boolean) {
  const pages = useRef(new Map<string, Window | null>());
  const asked = useRef<{ id: number; boardId: string | null; frame: number | null }>({
    id: 0,
    boardId: null,
    frame: null,
  });
  // Where the pointer is now, read when the frame comes, so the question is never a frame behind.
  const pointing = useRef<{ boardId: string; point: () => { x: number; y: number } } | null>(null);
  const [hoveredBoardId, setHoveredBoardId] = useState<string | null>(null);
  const [hovered, setHovered] = useState<HoveredElement | null>(null);

  const register = useCallback((boardId: string, page: Window | null) => {
    pages.current.set(boardId, page);
  }, []);

  const clear = useCallback(() => {
    const question = asked.current;
    if (question.frame !== null) cancelAnimationFrame(question.frame);
    question.frame = null;
    question.boardId = null;
    pointing.current = null;
    // A reply already on its way answers a question no longer asked.
    question.id += 1;
    setHoveredBoardId(null);
    setHovered(null);
  }, []);

  /** Ask about `point`, in the board's pixels, on `board`; no board clears what was hovered. */
  const ask = useCallback(
    (board: Pick<CanvasBoardSummary, "id"> | undefined, point: () => { x: number; y: number }) => {
      if (!board) {
        clear();
        return;
      }
      setHoveredBoardId(board.id);
      pointing.current = { boardId: board.id, point };
      const question = asked.current;
      if (question.frame !== null) return;
      question.frame = requestAnimationFrame(() => {
        question.frame = null;
        const now = pointing.current;
        if (!now) return;
        question.id += 1;
        question.boardId = now.boardId;
        const { x, y } = now.point();
        pages.current
          .get(now.boardId)
          ?.postMessage({ canvasProbe: { id: question.id, x, y } }, "*");
      });
    },
    [clear]
  );

  useEffect(() => {
    if (!active) {
      clear();
      return;
    }
    const onMessage = (event: MessageEvent) => {
      const question = asked.current;
      const boardId = question.boardId;
      if (!boardId) return;
      const hit = readProbeReply(event.data, event.source, {
        id: question.id,
        page: pages.current.get(boardId) ?? null,
      });
      if (hit === undefined) return;
      setHovered(hit ? { boardId, ...hit } : null);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [active, clear]);

  useEffect(() => () => clear(), [clear]);

  return { hovered, hoveredBoardId, register, ask, clear };
}

/** How a comment was placed on a board. */
export type CommentGesture =
  | { kind: "element"; hit: ProbeHit }
  | { kind: "area"; area: Rect }
  | { kind: "point"; x: number; y: number }
  | { kind: "board" };

const clamp = (value: number, max: number) => Math.min(Math.max(Math.round(value), 0), max);

/** Where on the board a comment sits, in whole pixels inside the board, as the server takes it. */
export function commentAnchor(
  gesture: CommentGesture,
  board: Pick<CanvasBoardSummary, "width" | "height">
): CanvasCommentAnchor {
  const area = (rect: Rect) => {
    const x = clamp(rect.x, board.width);
    const y = clamp(rect.y, board.height);
    return {
      x,
      y,
      w: clamp(rect.x + rect.w, board.width) - x,
      h: clamp(rect.y + rect.h, board.height) - y,
    };
  };
  switch (gesture.kind) {
    case "element":
      return { area: area(gesture.hit.rect), selector: gesture.hit.selector };
    case "area":
      return { area: area(gesture.area) };
    case "point":
      return { area: area({ x: gesture.x, y: gesture.y, w: 0, h: 0 }) };
    case "board":
      return {};
  }
}

/** A comment being written: the board, where on it, and the element's label when it is on one. */
export interface CommentPlacement {
  boardId: string;
  anchor: CanvasCommentAnchor;
  label?: string;
}

/**
 * The composer for a new comment. Enter sends, Shift+Enter starts a new line, Escape cancels. A
 * comment that was not sent stays in the box with the reason beside it.
 */
export function CommentComposer({
  boardName,
  placement,
  onSend,
  onCancel,
}: {
  boardName: string;
  placement: CommentPlacement;
  /** Resolves to what to tell the person when it was not sent. */
  onSend: (body: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const spot = placement.anchor.area;
  const placeholder = placement.label
    ? "What should change about this?"
    : spot && spot.w > 0
      ? "What should change here?"
      : "What should change?";

  const send = async () => {
    if (!body.trim() || sending) return;
    setSending(true);
    setError(null);
    const problem = await onSend(body.trim());
    setSending(false);
    if (problem) setError(problem);
  };

  return (
    <div
      role="dialog"
      aria-label={`Comment on ${placement.label ?? boardName}`}
      className="w-[320px] max-w-full overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
    >
      <div className="flex min-w-0 items-center gap-1.5 px-3 pt-2.5 pb-1 text-xs text-muted-foreground">
        <CommentIcon aria-hidden className="size-3.5 shrink-0" />
        {placement.label ? (
          <>
            <span className="min-w-0 truncate font-medium text-foreground">
              &ldquo;{placement.label}&rdquo;
            </span>
            <span className="shrink-0">on</span>
            <span className="max-w-[45%] min-w-0 shrink truncate">{boardName}</span>
          </>
        ) : (
          <span className="min-w-0 truncate font-medium text-foreground">{boardName}</span>
        )}
      </div>
      <form
        className="px-2.5 pt-1 pb-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Textarea
          autoFocus
          aria-label="Comment"
          value={body}
          maxLength={CANVAS_COMMENT_MAX_CHARS}
          placeholder={placeholder}
          disabled={sending}
          rows={3}
          className="resize-none"
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {error && (
          <p role="alert" className="mt-1.5 px-0.5 text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Sent to the agent as a message</span>
          <div className="flex gap-1">
            <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" size="xs" disabled={!body.trim() || sending}>
              {sending ? "Sending…" : "Send"}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

/**
 * Something held at a point on the canvas but kept at its own size on screen, such as a comment
 * card beside its spot, nudged back inside the canvas when it would run past an edge. Goes inside
 * the element that pans and zooms; `at` is the settled camera, so it is placed again after a move.
 */
export function Anchored({
  x,
  y,
  viewport,
  at,
  children,
}: {
  x: number;
  y: number;
  viewport: RefObject<HTMLDivElement | null>;
  at: unknown;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const element = card.current;
    const box = viewport.current?.getBoundingClientRect();
    if (!element || !box) return;
    const place = () => {
      const rect = element.getBoundingClientRect();
      setShift((current) => {
        const left = rect.left - current.x;
        const top = rect.top - current.y;
        const next = {
          x: Math.max(
            box.left + ANCHORED_MARGIN_PX - left,
            Math.min(0, box.right - ANCHORED_MARGIN_PX - (left + rect.width))
          ),
          y: Math.max(
            box.top + ANCHORED_MARGIN_PX - top,
            Math.min(0, box.bottom - ANCHORED_MARGIN_PX - (top + rect.height))
          ),
        };
        return Math.abs(next.x - current.x) < 1 && Math.abs(next.y - current.y) < 1
          ? current
          : next;
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewport, at, x, y]);
  return (
    <div data-no-pan className="absolute z-20" style={{ left: x, top: y }}>
      <div
        ref={card}
        style={{
          transform: `scale(calc(1 / var(--cv-z, 1))) translate(${ANCHORED_GAP_PX + shift.x}px, ${shift.y}px)`,
          transformOrigin: "0 0",
        }}
      >
        {children}
      </div>
    </div>
  );
}
