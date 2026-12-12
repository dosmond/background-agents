"use client";

import type { CanvasBoardSummary, CanvasComment } from "@open-inspect/shared/canvas/schema";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  CommentIcon,
  HandIcon,
  MinusIcon,
  PlayIcon,
  PlusIcon,
  PointerIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { boardRect, detailFor, type BoardDetail } from "./board-detail";
import { BoardFrame } from "./board-frame";
import {
  Anchored,
  CommentComposer,
  commentAnchor,
  useBoardProbe,
  type CommentGesture,
  type CommentPlacement,
} from "./canvas-comment";
import { CanvasPin, PinnedComment, pinsFor, type CanvasPinSpot } from "./canvas-pins";
import { bounds, useCamera, type Box, type Rect } from "./use-camera";
import type { CanvasCommentDraft } from "@/hooks/use-session-canvas";
import "./canvas.css";

export type CanvasTool = "select" | "hand" | "comment";

const TOOLS: {
  id: CanvasTool;
  label: string;
  key: string;
  Icon: ComponentType<{ className?: string }>;
}[] = [
  { id: "select", label: "Select", key: "V", Icon: PointerIcon },
  { id: "hand", label: "Hand", key: "H", Icon: HandIcon },
  { id: "comment", label: "Comment", key: "C", Icon: CommentIcon },
];

/** How far a press must travel before it is a drag and not a click. */
const DRAG_START_PX = 4;
/** A wheel that reports lines, not pixels, moves this far per line. */
const WHEEL_LINE_PX = 16;
/** Wheel travel that zooms by a factor of e: larger is slower. */
const WHEEL_ZOOM_TRAVEL_PX = 240;
const ZOOM_IN_FACTOR = 1.25;
const ZOOM_OUT_FACTOR = 0.8;
/** How long a changed board's outline glows; the `cv-glow` animation runs as long. */
const GLOW_MS = 2400;
/** A board narrower than this on screen has no room for its name. */
const NAMED_BOARD_MIN_WIDTH_PX = 110;
/** A resize smaller than this leaves the camera where it is. */
const RECENTRE_MIN_RESIZE_PX = 40;

interface Drag {
  kind: "pan" | "board" | "pinch" | "area";
  pointer: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  boardId?: string;
  /** Where an area drag started, in the board's pixels. */
  origin?: Point;
}

interface Point {
  x: number;
  y: number;
}

/** What the pane around the canvas can ask of it. */
export interface CanvasViewHandle {
  /** Zoom out to show every board. */
  fit(): void;
}

/** A fresh object per request, so asking for the same board again zooms to it again. */
export interface CanvasFocusRequest {
  boardId: string;
}

/**
 * A session's boards on a dotted ground that pans and zooms by trackpad, wheel, drag, pinch and
 * keys. Boards near the middle run live, the rest are stills. Clicking a board zooms to it;
 * arrows step through boards in reading order; Escape zooms back out.
 */
export function CanvasView({
  ref,
  sessionId,
  boards,
  focusRequest,
  onPlay,
  onUndo,
  undoingBoardId,
  comments,
  onComment,
  commentAuthor,
  compact = false,
}: {
  ref?: Ref<CanvasViewHandle>;
  sessionId: string;
  /** In reading order: the arrows step through them as given. */
  boards: CanvasBoardSummary[];
  /** The board to zoom to, such as the one a card in the conversation names. */
  focusRequest: CanvasFocusRequest | null;
  onPlay: (board: CanvasBoardSummary) => void;
  /** Absent for someone who may only read the session. */
  onUndo?: (board: CanvasBoardSummary) => void;
  undoingBoardId: string | null;
  /** Comments on the versions the boards are at now, drawn as pins. */
  comments: CanvasComment[];
  /**
   * Sends a comment to the agent, resolving to what to tell the person when it was not sent.
   * Absent when the session cannot take a message from this person: there is no comment tool.
   */
  onComment?: (draft: CanvasCommentDraft) => Promise<string | null>;
  /** Who wrote a comment, as its pin names them. */
  commentAuthor: (comment: CanvasComment) => string;
  /** A phone: closer framing and bigger controls. */
  compact?: boolean;
}) {
  const { viewport, world, settled, flyTo, zoomAt, zoomBy, panBy, toCanvas } = useCamera();
  const [chosenTool, setTool] = useState<CanvasTool>("select");
  // Commenting goes away with the right to send a message, whatever tool was chosen.
  const tool: CanvasTool = chosenTool === "comment" && !onComment ? "select" : chosenTool;
  const tools = onComment ? TOOLS : TOOLS.filter((candidate) => candidate.id !== "comment");
  const commenting = tool === "comment";
  const probe = useBoardProbe(commenting);
  const [placement, setPlacement] = useState<CommentPlacement | null>(null);
  const [areaPreview, setAreaPreview] = useState<{ boardId: string; area: Rect } | null>(null);
  const [openPinId, setOpenPinId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [box, setBox] = useState<Box>({ w: 1, h: 1 });
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<{ distance: number; middle: Point } | null>(null);
  // Whether the view still shows everything, so it keeps doing so as the agent draws more.
  const following = useRef(true);

  const hoveredBoardId = probe.hoveredBoardId;
  const detail = useMemo(() => {
    const details = detailFor(boards, settled, box);
    // The board pointed at while commenting runs live, so it can say what element is there.
    if (commenting && hoveredBoardId) details.set(hoveredBoardId, "live");
    return details;
  }, [boards, settled, box, commenting, hoveredBoardId]);
  const pins = useMemo(() => pinsFor(comments, boards), [comments, boards]);
  const openPin = pins.find((spot) => spot.comment.id === openPinId);
  const placementBoard = placement
    ? boards.find((board) => board.id === placement.boardId)
    : undefined;
  const content = useMemo(() => bounds(boards.map(boardRect)), [boards]);
  const framing = compact ? 32 : 56;

  const fit = useCallback(
    (animate = true) => {
      following.current = true;
      if (content) flyTo(content, { pad: framing, maxZoom: 1, animate });
    },
    [content, flyTo, framing]
  );

  const focus = useCallback(
    (board: CanvasBoardSummary, animate = true) => {
      following.current = false;
      setSelected(board.id);
      flyTo(boardRect(board), { pad: framing, maxZoom: 1, animate });
    },
    [flyTo, framing]
  );

  useImperativeHandle(
    ref,
    () => ({
      fit: () => {
        setSelected(null);
        fit();
      },
    }),
    [fit]
  );

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setBox({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewport]);

  // The first view is the board that was asked for, else every board; on a phone the first
  // board, which a whole canvas would shrink past reading. A later request zooms to its board.
  const placed = useRef(false);
  const answered = useRef<CanvasFocusRequest | null>(null);
  useLayoutEffect(() => {
    if (box.w < 2 || !boards.length) return;
    if (focusRequest && answered.current !== focusRequest) {
      const target = boards.find((board) => board.id === focusRequest.boardId);
      if (target) {
        answered.current = focusRequest;
        focus(target, placed.current);
        placed.current = true;
        return;
      }
    }
    if (placed.current) return;
    placed.current = true;
    if (compact) focus(boards[0], false);
    else fit(false);
  }, [box.w, boards, focusRequest, focus, fit, compact]);

  // While the view shows everything, it grows to take in the boards the agent adds.
  const fitted = useRef(content);
  useEffect(() => {
    const before = fitted.current;
    fitted.current = content;
    if (!placed.current || !following.current || !content || !before) return;
    if (
      before.x !== content.x ||
      before.y !== content.y ||
      before.w !== content.w ||
      before.h !== content.h
    ) {
      fit();
    }
  }, [content, fit]);

  // When the room changes, as when the pane is resized, what was in view glides back to the middle.
  const lastBox = useRef(box);
  useEffect(() => {
    const before = lastBox.current;
    lastBox.current = box;
    if (before.w < 2) return;
    if (
      Math.abs(before.w - box.w) < RECENTRE_MIN_RESIZE_PX &&
      Math.abs(before.h - box.h) < RECENTRE_MIN_RESIZE_PX
    ) {
      return;
    }
    const board = selected ? boards.find((candidate) => candidate.id === selected) : undefined;
    if (board) flyTo(boardRect(board), { pad: framing, maxZoom: 1 });
    else if (following.current) fit();
    // Runs on other changes too, but then the room is the same and the camera stays put.
  }, [box, selected, boards, flyTo, framing, fit]);

  // Trackpads pinch as a wheel with Ctrl held; plain wheels and two-finger swipes pan.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      // A card on the canvas, such as a comment being written, scrolls itself.
      if (event.target instanceof Element && event.target.closest("[data-no-pan]")) return;
      event.preventDefault();
      following.current = false;
      const rect = element.getBoundingClientRect();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX : 1;
      if (event.ctrlKey || event.metaKey) {
        zoomAt(
          event.clientX - rect.left,
          event.clientY - rect.top,
          Math.exp((-event.deltaY * unit) / WHEEL_ZOOM_TRAVEL_PX)
        );
      } else {
        panBy(-event.deltaX * unit, -event.deltaY * unit);
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [viewport, zoomAt, panBy]);

  const boardAt = (event: { target: EventTarget }): CanvasBoardSummary | undefined => {
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-board]")?.dataset.board;
    return id ? boards.find((board) => board.id === id) : undefined;
  };

  /** A point of the window in `board`'s own pixels. */
  const boardPoint = (board: CanvasBoardSummary, clientX: number, clientY: number): Point => {
    const at = toCanvas(clientX, clientY);
    return { x: at.x - board.x, y: at.y - board.y };
  };

  const pinchState = () => {
    const [a, b] = [...pointers.current.values()];
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!inCanvas(event) || (event.target as HTMLElement).closest("[data-no-pan]")) return;
    viewport.current?.focus({ preventScroll: true });
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const base = {
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    if (pointers.current.size === 2) {
      pinch.current = pinchState();
      drag.current = { kind: "pinch", ...base, moved: true };
      return;
    }
    const board = boardAt(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    // A drag across the canvas would otherwise select the board names it passes over.
    if (event.pointerType !== "touch") event.preventDefault();
    if (tool === "hand" || spaceHeld || event.button === 1 || !board) {
      drag.current = { kind: "pan", ...base, moved: false };
      return;
    }
    if (commenting) {
      const { clientX, clientY } = event;
      // Touch has no hover to find the element first, so it asks on the way down; the answer
      // arrives before the finger lifts.
      if (event.pointerType === "touch")
        probe.ask(board, () => boardPoint(board, clientX, clientY));
      drag.current = {
        kind: "area",
        ...base,
        moved: false,
        boardId: board.id,
        origin: boardPoint(board, clientX, clientY),
      };
      return;
    }
    drag.current = { kind: "board", ...base, moved: false, boardId: board.id };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(event.pointerId)) {
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    const current = drag.current;
    if (!current) {
      if (commenting && !placement) {
        const board = boardAt(event);
        const { clientX, clientY } = event;
        probe.ask(board, () => (board ? boardPoint(board, clientX, clientY) : { x: 0, y: 0 }));
      }
      return;
    }
    if (current.kind === "pinch") {
      const element = viewport.current;
      if (pointers.current.size !== 2 || !pinch.current || !element) return;
      const next = pinchState();
      const rect = element.getBoundingClientRect();
      following.current = false;
      panBy(next.middle.x - pinch.current.middle.x, next.middle.y - pinch.current.middle.y);
      zoomAt(
        next.middle.x - rect.left,
        next.middle.y - rect.top,
        next.distance / pinch.current.distance
      );
      pinch.current = next;
      return;
    }
    if (event.pointerId !== current.pointer) return;
    if (
      !current.moved &&
      Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_START_PX
    ) {
      return;
    }
    current.moved = true;
    if (current.kind === "area") {
      const board = boards.find((candidate) => candidate.id === current.boardId);
      if (!board || !current.origin) return;
      const end = boardPoint(board, event.clientX, event.clientY);
      const x2 = Math.min(Math.max(end.x, 0), board.width);
      const y2 = Math.min(Math.max(end.y, 0), board.height);
      setAreaPreview({
        boardId: board.id,
        area: {
          x: Math.min(current.origin.x, x2),
          y: Math.min(current.origin.y, y2),
          w: Math.abs(x2 - current.origin.x),
          h: Math.abs(y2 - current.origin.y),
        },
      });
      return;
    }
    // Boards stay where the agent put them, so a drag that starts on one pans like any other.
    current.kind = "pan";
    following.current = false;
    panBy(event.clientX - current.lastX, event.clientY - current.lastY);
    current.lastX = event.clientX;
    current.lastY = event.clientY;
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const current = drag.current;
    if (!current || (current.kind !== "pinch" && event.pointerId !== current.pointer)) return;
    drag.current = null;
    const board = current.boardId
      ? boards.find((candidate) => candidate.id === current.boardId)
      : undefined;
    if (current.kind === "area" && board) {
      // A drag marks an area; a click takes the element under it; Alt-click leaves a point.
      const dragged =
        current.moved && areaPreview?.boardId === board.id && areaPreview.area.w >= 1
          ? areaPreview.area
          : null;
      const element =
        !dragged && !event.altKey && probe.hovered?.boardId === board.id ? probe.hovered : null;
      const origin = current.origin ?? { x: 0, y: 0 };
      const gesture: CommentGesture =
        dragged && dragged.h >= 1
          ? { kind: "area", area: dragged }
          : element
            ? { kind: "element", hit: element }
            : { kind: "point", x: origin.x, y: origin.y };
      setAreaPreview(null);
      setOpenPinId(null);
      probe.clear();
      setPlacement({
        boardId: board.id,
        anchor: commentAnchor(gesture, board),
        label: gesture.kind === "element" ? gesture.hit.label : undefined,
      });
      return;
    }
    if (current.moved) return;
    if (current.kind === "board" && board) focus(board);
    if (current.kind === "pan") {
      setSelected(null);
      setOpenPinId(null);
    }
  };

  const commentOnBoard = (board: CanvasBoardSummary) => {
    setOpenPinId(null);
    setPlacement({ boardId: board.id, anchor: {} });
  };

  const sendComment = async (body: string): Promise<string | null> => {
    if (!onComment || !placement || !placementBoard) return "The comment was not sent.";
    const problem = await onComment({
      boardId: placement.boardId,
      boardVersion: placementBoard.version,
      anchor: placement.anchor,
      body,
    });
    if (!problem) setPlacement(null);
    return problem;
  };

  const step = (direction: 1 | -1) => {
    if (!boards.length) return;
    const at = boards.findIndex((board) => board.id === selected);
    const next =
      at < 0
        ? direction > 0
          ? 0
          : boards.length - 1
        : (at + direction + boards.length) % boards.length;
    focus(boards[next]);
  };

  const zoom = (factor: number) => {
    following.current = false;
    zoomBy(factor);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!inCanvas(event) || (event.target as HTMLElement).closest("textarea, input, button"))
      return;
    const key = event.key;
    if (key === " ") {
      event.preventDefault();
      setSpaceHeld(true);
      return;
    }
    if (key === "ArrowRight" || key === "ArrowDown") {
      event.preventDefault();
      step(1);
      return;
    }
    if (key === "ArrowLeft" || key === "ArrowUp") {
      event.preventDefault();
      step(-1);
      return;
    }
    if (key === "Escape") {
      if (placement || openPinId) {
        event.preventDefault();
        setPlacement(null);
        setOpenPinId(null);
        return;
      }
      if (!selected) return;
      event.preventDefault();
      setSelected(null);
      fit();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && key === "0") {
      event.preventDefault();
      fit();
      return;
    }
    if (key === "=" || key === "+") {
      event.preventDefault();
      zoom(ZOOM_IN_FACTOR);
      return;
    }
    if (key === "-") {
      event.preventDefault();
      zoom(ZOOM_OUT_FACTOR);
      return;
    }
    if (key === "Enter" && selected) {
      const board = boards.find((candidate) => candidate.id === selected);
      if (board) {
        event.preventDefault();
        onPlay(board);
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const picked = tools.find((candidate) => candidate.key.toLowerCase() === key.toLowerCase());
    if (picked) {
      event.preventDefault();
      setTool(picked.id);
    }
  };

  const selectedIndex = boards.findIndex((board) => board.id === selected);
  const selectedBoard = selectedIndex >= 0 ? boards[selectedIndex] : undefined;
  const panning = spaceHeld || tool === "hand";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={viewport}
        tabIndex={0}
        role="application"
        aria-roledescription="canvas"
        aria-label={`Design canvas. Arrow keys move between boards, Enter plays a board, Escape zooms out, plus and minus zoom${onComment ? ", C comments" : ""}.`}
        className={cn(
          "cv-ground relative min-h-0 flex-1 overflow-hidden outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          panning
            ? "cursor-grab active:cursor-grabbing"
            : commenting
              ? "cursor-crosshair"
              : "cursor-default"
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => event.key === " " && setSpaceHeld(false)}
        onBlur={() => setSpaceHeld(false)}
        // Focusing something inside would scroll the canvas itself; only the camera moves it.
        onScroll={(event) => {
          event.currentTarget.scrollTop = 0;
          event.currentTarget.scrollLeft = 0;
        }}
      >
        <div ref={world} className="cv-world">
          {boards.map((board) => (
            <BoardItem
              key={board.id}
              sessionId={sessionId}
              board={board}
              detail={detail.get(board.id) ?? "still"}
              selected={selected === board.id}
              zoom={settled.z}
              onPlay={() => onPlay(board)}
              onUndo={onUndo && board.hasPrevious ? () => onUndo(board) : undefined}
              onComment={onComment ? () => commentOnBoard(board) : undefined}
              onFrame={(page) => probe.register(board.id, page)}
              undoing={undoingBoardId === board.id}
            />
          ))}
          {commenting && !areaPreview && !placement && probe.hovered && (
            <HoverOutline
              board={boards.find((board) => board.id === probe.hovered?.boardId)}
              rect={probe.hovered.rect}
              label={probe.hovered.label}
            />
          )}
          {areaPreview && (
            <SpotOutline
              board={boards.find((board) => board.id === areaPreview.boardId)}
              rect={areaPreview.area}
            />
          )}
          {placement?.anchor.area && placement.anchor.area.w > 0 && (
            <SpotOutline board={placementBoard} rect={placement.anchor.area} />
          )}
          {pins.map((spot) => (
            <CanvasPin
              key={spot.comment.id}
              spot={spot}
              author={commentAuthor(spot.comment)}
              open={spot.comment.id === openPinId}
              onOpen={() => {
                setPlacement(null);
                setOpenPinId(spot.comment.id === openPinId ? null : spot.comment.id);
              }}
            />
          ))}
          {!compact && placement && placementBoard && (
            <Anchored
              viewport={viewport}
              at={settled}
              {...placementSpot(placement, placementBoard)}
            >
              <CommentComposer
                boardName={placementBoard.name}
                placement={placement}
                onSend={sendComment}
                onCancel={() => setPlacement(null)}
              />
            </Anchored>
          )}
          {!compact && openPin && (
            <Anchored viewport={viewport} at={settled} x={openPin.x} y={openPin.y}>
              <PinnedComment
                spot={openPin}
                author={commentAuthor(openPin.comment)}
                onClose={() => setOpenPinId(null)}
              />
            </Anchored>
          )}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {selectedBoard
          ? `${selectedBoard.name}, version ${selectedBoard.version}, board ${selectedIndex + 1} of ${boards.length}`
          : ""}
      </p>
      <ToolBar
        tools={tools}
        tool={tool}
        onTool={setTool}
        compact={compact}
        zoom={settled.z}
        onZoom={zoom}
        onFit={() => {
          setSelected(null);
          fit();
        }}
      />
      {compact && (
        <PhoneCard
          placement={placement}
          placementBoard={placementBoard}
          openPin={openPin}
          commentAuthor={commentAuthor}
          onSend={sendComment}
          onClose={() => {
            setPlacement(null);
            setOpenPinId(null);
          }}
        />
      )}
    </div>
  );
}

/** Where a comment's card goes: beside the top right of its spot, or of the whole board. */
function placementSpot(placement: CommentPlacement, board: CanvasBoardSummary): Point {
  const area = placement.anchor.area;
  return {
    x: board.x + (area ? area.x + area.w : board.width),
    y: board.y + (area ? area.y : 0),
  };
}

/** The element under the pointer while commenting, outlined and named. */
function HoverOutline({
  board,
  rect,
  label,
}: {
  board: CanvasBoardSummary | undefined;
  rect: Rect;
  label: string;
}) {
  if (!board) return null;
  return (
    <div
      aria-hidden
      className="cv-spot pointer-events-none absolute z-10"
      style={{ left: board.x + rect.x, top: board.y + rect.y, width: rect.w, height: rect.h }}
    >
      <span className="cv-fixed absolute bottom-full left-0 mb-0.5 max-w-[260px] truncate rounded-sm bg-accent px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-accent-foreground">
        {label}
      </span>
    </div>
  );
}

/** An area of a board being marked, or the spot of the comment being written. */
function SpotOutline({ board, rect }: { board: CanvasBoardSummary | undefined; rect: Rect }) {
  if (!board) return null;
  return (
    <div
      aria-hidden
      className="cv-spot cv-spot-fill pointer-events-none absolute z-10"
      style={{ left: board.x + rect.x, top: board.y + rect.y, width: rect.w, height: rect.h }}
    />
  );
}

/** On a phone, a comment being written or a pinned comment opens as a sheet from the bottom. */
function PhoneCard({
  placement,
  placementBoard,
  openPin,
  commentAuthor,
  onSend,
  onClose,
}: {
  placement: CommentPlacement | null;
  placementBoard: CanvasBoardSummary | undefined;
  openPin: CanvasPinSpot | undefined;
  commentAuthor: (comment: CanvasComment) => string;
  onSend: (body: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const writing = placement && placementBoard;
  return (
    <Sheet open={Boolean(writing || openPin)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="gap-0 rounded-t-xl p-3 pb-[calc(env(safe-area-inset-bottom)+12px)] [&>[role=dialog]]:w-full [&>[role=dialog]]:border-0 [&>[role=dialog]]:shadow-none"
      >
        <SheetTitle className="sr-only">{writing ? "New comment" : "Comment"}</SheetTitle>
        {writing ? (
          <CommentComposer
            boardName={placementBoard.name}
            placement={placement}
            onSend={onSend}
            onCancel={onClose}
          />
        ) : openPin ? (
          <PinnedComment spot={openPin} author={commentAuthor(openPin.comment)} onClose={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

const stripButton =
  "pointer-events-auto flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-[11px] leading-none font-medium outline-hidden transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50";

/**
 * Whether an event happened in the canvas itself. React passes events up from content portalled
 * out of it, such as a popover, which the canvas must not treat as its own; and the canvas may sit
 * in a dialog, as on a phone, so being inside one says nothing.
 */
function inCanvas(event: { currentTarget: Element; target: EventTarget }): boolean {
  return event.target instanceof Node && event.currentTarget.contains(event.target);
}

function BoardItem({
  sessionId,
  board,
  detail,
  selected,
  zoom,
  onPlay,
  onUndo,
  onComment,
  onFrame,
  undoing,
}: {
  sessionId: string;
  board: CanvasBoardSummary;
  detail: BoardDetail;
  selected: boolean;
  zoom: number;
  onPlay: () => void;
  /** Absent when the board has nothing to go back to, or the viewer may not change it. */
  onUndo?: () => void;
  /** Comments on the whole board; absent when the viewer may not comment. */
  onComment?: () => void;
  onFrame: (page: Window | null) => void;
  undoing: boolean;
}) {
  // A name wider than its board would run into the next one, so a board this small shows none.
  const tiny = board.width * zoom < NAMED_BOARD_MIN_WIDTH_PX;
  const glowing = useGlowOnChange(board.version);
  return (
    <>
      <div className="pointer-events-none absolute" style={{ left: board.x, top: board.y }}>
        <div
          className={cn(
            "cv-fixed absolute bottom-0 left-0 flex items-center gap-1.5 overflow-hidden pb-1.5 text-xs whitespace-nowrap text-muted-foreground transition-opacity duration-150 select-none",
            tiny && !selected && "opacity-0",
            selected && "text-accent"
          )}
          // No wider than the board on screen, so it never runs into the next board's strip.
          style={{ maxWidth: Math.round(board.width * zoom) }}
        >
          <button
            type="button"
            data-no-pan
            onClick={onPlay}
            aria-label={`Play ${board.name}`}
            title="Play: click through this board"
            className={cn(stripButton, "bg-accent-muted text-accent hover:bg-accent/20")}
          >
            <PlayIcon className="size-2.5" />
            Play
          </button>
          {onUndo && (
            <button
              type="button"
              data-no-pan
              onClick={onUndo}
              disabled={undoing}
              aria-label={`Undo the last change to ${board.name}`}
              title="Undo the last change to this board"
              className={cn(stripButton, "bg-background text-foreground hover:bg-muted")}
            >
              <UndoIcon className="size-3" />
              Undo
            </button>
          )}
          {onComment && (
            <button
              type="button"
              data-no-pan
              onClick={onComment}
              aria-label={`Comment on ${board.name}`}
              title="Comment on this whole board"
              className={cn(stripButton, "bg-background text-foreground hover:bg-muted")}
            >
              <CommentIcon className="size-3" />
              Comment
            </button>
          )}
          <span className="min-w-0 truncate">{board.name}</span>
          {board.version > 1 && (
            <span className="shrink-0 tabular-nums opacity-70">v{board.version}</span>
          )}
        </div>
      </div>
      <div
        data-board={board.id}
        data-selected={selected || undefined}
        className={cn("cv-board overflow-hidden bg-background", glowing && "cv-glow")}
        style={{ left: board.x, top: board.y, width: board.width, height: board.height }}
      >
        <BoardFrame sessionId={sessionId} board={board} detail={detail} onFrame={onFrame} />
      </div>
    </>
  );
}

/** True for a moment after `version` counts up: the agent, or an undo, just changed the board. */
function useGlowOnChange(version: number): boolean {
  const [glowingVersion, setGlowingVersion] = useState<number | null>(null);
  const seen = useRef(version);
  useEffect(() => {
    if (version <= seen.current) return;
    seen.current = version;
    setGlowingVersion(version);
    const timer = setTimeout(() => setGlowingVersion(null), GLOW_MS);
    return () => clearTimeout(timer);
  }, [version]);
  return glowingVersion === version;
}

function ToolBar({
  tools,
  tool,
  onTool,
  compact,
  zoom,
  onZoom,
  onFit,
}: {
  tools: typeof TOOLS;
  tool: CanvasTool;
  onTool: (tool: CanvasTool) => void;
  compact: boolean;
  zoom: number;
  onZoom: (factor: number) => void;
  onFit: () => void;
}) {
  const percent = `${Math.round(zoom * 100)}%`;
  const button = cn(
    "grid place-items-center rounded-md text-muted-foreground outline-hidden transition hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
    compact ? "size-10" : "size-7"
  );
  return (
    <div
      data-no-pan
      className={cn(
        "pointer-events-none absolute inset-x-3 flex items-end justify-between gap-2",
        compact ? "bottom-[calc(env(safe-area-inset-bottom)+12px)]" : "bottom-3"
      )}
    >
      <div
        role="toolbar"
        aria-label="Canvas tools"
        className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-md"
      >
        {tools.map(({ id, label, key, Icon }) => (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-pressed={tool === id}
            aria-keyshortcuts={key}
            title={`${label} (${key})`}
            onClick={() => onTool(id)}
            className={cn(
              button,
              tool === id &&
                "bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground"
            )}
          >
            <Icon className="size-4" />
          </button>
        ))}
      </div>
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-xs text-muted-foreground shadow-md">
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out (-)"
          onClick={() => onZoom(ZOOM_OUT_FACTOR)}
          className={button}
        >
          <MinusIcon className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`Fit every board, now at ${percent}`}
          title="Fit every board"
          onClick={onFit}
          className={cn(button, "w-auto min-w-11 px-1 tabular-nums")}
        >
          {percent}
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in (+)"
          onClick={() => onZoom(ZOOM_IN_FACTOR)}
          className={button}
        >
          <PlusIcon className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
