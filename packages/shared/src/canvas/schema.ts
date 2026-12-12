import { z } from "zod";

/**
 * A session's design canvas: boards the agent drew as self-contained HTML pages, and the comments
 * people left on them. The sandbox runtime mirrors `CANVAS_BOARD_HTML_MAX_BYTES`
 * (`harness/tools.py`) and the mobile app mirrors the types (`apps/mobile/src/lib/canvas.ts`).
 */

/** A board is one page of agent-written HTML; a bigger screen belongs in more boards. */
export const CANVAS_BOARD_HTML_MAX_BYTES = 400_000;
/** JSON escaping can double the HTML, and the envelope carries the board's other fields. */
export const CANVAS_BOARD_REQUEST_MAX_BYTES = CANVAS_BOARD_HTML_MAX_BYTES * 2 + 16 * 1024;
export const CANVAS_BOARDS_MAX_PER_SESSION = 40;
export const CANVAS_BOARD_NAME_MAX_CHARS = 120;
export const CANVAS_BOARD_SIZE_MIN_PX = 40;
export const CANVAS_BOARD_SIZE_MAX_PX = 8_000;
export const CANVAS_BOARD_DEFAULT_WIDTH_PX = 1_440;
export const CANVAS_BOARD_DEFAULT_HEIGHT_PX = 900;
export const CANVAS_BOARD_POSITION_MAX_PX = 100_000;
export const CANVAS_STARTS_MAX_PER_BOARD = 12;
export const CANVAS_START_NAME_MAX_CHARS = 80;
export const CANVAS_START_HASH_MAX_CHARS = 120;
export const CANVAS_COMMENT_MAX_CHARS = 4_000;
export const CANVAS_SELECTOR_MAX_CHARS = 300;
/** The shape of every board id, safe as one URL path segment. Anything else names no board. */
export const CANVAS_BOARD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const htmlSchema = z
  .string()
  .refine((html) => new TextEncoder().encode(html).byteLength <= CANVAS_BOARD_HTML_MAX_BYTES, {
    message: `Board HTML must be ${CANVAS_BOARD_HTML_MAX_BYTES} bytes or smaller. Split the screen into more boards.`,
  });

const boardNameSchema = z.string().trim().min(1).max(CANVAS_BOARD_NAME_MAX_CHARS);
const sizeSchema = z.number().int().min(CANVAS_BOARD_SIZE_MIN_PX).max(CANVAS_BOARD_SIZE_MAX_PX);
const positionSchema = z
  .number()
  .int()
  .min(-CANVAS_BOARD_POSITION_MAX_PX)
  .max(CANVAS_BOARD_POSITION_MAX_PX);

/**
 * A named place a clickable board's flow starts. The hash is written into a script in the board's
 * page, so it holds only characters that cannot end that script or a string.
 */
export const canvasStartSchema = z.object({
  name: z.string().trim().min(1).max(CANVAS_START_NAME_MAX_CHARS),
  hash: z
    .string()
    .max(CANVAS_START_HASH_MAX_CHARS)
    .regex(/^#?[A-Za-z0-9_\-./:=&%]*$/)
    .optional(),
});
export type CanvasStart = z.infer<typeof canvasStartSchema>;

const startsSchema = z.array(canvasStartSchema).max(CANVAS_STARTS_MAX_PER_BOARD);

/** A board without its HTML, as the canvas lists them. */
export const canvasBoardSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  /** Counts up from 1 with every change to the HTML. Comments name the version they were written on. */
  version: z.number().int().positive(),
  /** Whether Undo has an earlier page to go back to. */
  hasPrevious: z.boolean(),
  starts: z.array(canvasStartSchema),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CanvasBoardSummary = z.infer<typeof canvasBoardSummarySchema>;

export const canvasBoardSchema = canvasBoardSummarySchema.extend({ html: z.string() });
export type CanvasBoard = z.infer<typeof canvasBoardSchema>;

const areaSchema = z.object({
  x: z.number().int().min(0).max(CANVAS_BOARD_SIZE_MAX_PX),
  y: z.number().int().min(0).max(CANVAS_BOARD_SIZE_MAX_PX),
  /** Zero for a single point. */
  w: z.number().int().min(0).max(CANVAS_BOARD_SIZE_MAX_PX),
  h: z.number().int().min(0).max(CANVAS_BOARD_SIZE_MAX_PX),
});
export type CanvasArea = z.infer<typeof areaSchema>;

/**
 * Where on a board a comment sits; empty for the whole board. The selector is sent on to the
 * agent, and the board's own page reports it, so only the shape the probe builds is accepted:
 * tag names and positions, nothing a board could write a sentence in.
 */
export const canvasCommentAnchorSchema = z.object({
  area: areaSchema.optional(),
  selector: z
    .string()
    .max(CANVAS_SELECTOR_MAX_CHARS)
    .regex(/^[a-z][a-z0-9-]*:nth-of-type\(\d{1,4}\)( > [a-z][a-z0-9-]*:nth-of-type\(\d{1,4}\))*$/)
    .optional(),
});
export type CanvasCommentAnchor = z.infer<typeof canvasCommentAnchorSchema>;

const commentBodySchema = z.string().trim().min(1).max(CANVAS_COMMENT_MAX_CHARS);

export const canvasCommentSchema = z.object({
  id: z.string().min(1),
  boardId: z.string().min(1),
  boardVersion: z.number().int().positive(),
  anchor: canvasCommentAnchorSchema,
  body: z.string(),
  /** The participant who wrote it. */
  authorId: z.string(),
  /** The session message the comment was sent to the agent as. */
  messageId: z.string(),
  createdAt: z.number(),
});
export type CanvasComment = z.infer<typeof canvasCommentSchema>;

/** The canvas as clients load it: every board without its HTML, and the comments on current versions. */
export const canvasStateSchema = z.object({
  boards: z.array(canvasBoardSummarySchema),
  comments: z.array(canvasCommentSchema),
});
export type CanvasState = z.infer<typeof canvasStateSchema>;

export const createCanvasBoardRequestSchema = z.strictObject({
  name: boardNameSchema,
  html: htmlSchema,
  width: sizeSchema.optional(),
  height: sizeSchema.optional(),
  x: positionSchema.optional(),
  y: positionSchema.optional(),
  starts: startsSchema.optional(),
});
export type CreateCanvasBoardRequest = z.infer<typeof createCanvasBoardRequestSchema>;

export const updateCanvasBoardRequestSchema = createCanvasBoardRequestSchema
  .partial()
  .refine((change) => Object.values(change).some((value) => value !== undefined), {
    message: "Give at least one field to change.",
  });
export type UpdateCanvasBoardRequest = z.infer<typeof updateCanvasBoardRequestSchema>;

export const createCanvasCommentRequestSchema = z.strictObject({
  boardId: z.string().min(1),
  boardVersion: z.number().int().positive(),
  anchor: canvasCommentAnchorSchema,
  body: commentBodySchema,
  /** The composer's current selection, as a prompt carries. */
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
});
export type CreateCanvasCommentRequest = z.infer<typeof createCanvasCommentRequestSchema>;

/** The result of sending a comment: the stored comment, and the message it became. */
export const createCanvasCommentResponseSchema = z.object({ comment: canvasCommentSchema });

type Placed = Pick<CanvasBoardSummary, "id" | "x" | "y" | "width" | "height">;

/** Boards in reading order: rows top to bottom, then left to right. Arrow keys step in this order. */
export function readingOrder<T extends Placed>(boards: readonly T[]): T[] {
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const sorted = [...boards].sort((a, b) => a.y - b.y || a.x - b.x || byId(a, b));
  const rows: T[][] = [];
  for (const board of sorted) {
    const row = rows.at(-1);
    const top = row?.[0];
    // A board starts a new row once its top is below the middle of the row's first board.
    if (row && top && board.y < top.y + top.height / 2) row.push(board);
    else rows.push([board]);
  }
  return rows.flatMap((row) => [...row].sort((a, b) => a.x - b.x || byId(a, b)));
}

const BOARD_GAP_PX = 80;
const BOARD_ROW_GAP_PX = 120;
const BOARD_ROW_MAX_WIDTH_PX = 6_000;
/** Boards whose top is within this of the highest board's count as the top row. */
const TOP_ROW_TOLERANCE_PX = 200;

/** A spot for a board saved without one: right of the top row, or a new row below everything once that row is full. */
export function nextBoardSpot(
  boards: readonly Omit<Placed, "id">[],
  width: number
): { x: number; y: number } {
  if (boards.length === 0) return { x: 0, y: 0 };
  const top = Math.min(...boards.map((board) => board.y));
  const right = Math.max(
    ...boards
      .filter((board) => board.y < top + TOP_ROW_TOLERANCE_PX)
      .map((board) => board.x + board.width)
  );
  if (right + BOARD_GAP_PX + width > BOARD_ROW_MAX_WIDTH_PX) {
    const bottom = Math.max(...boards.map((board) => board.y + board.height));
    return { x: 0, y: bottom + BOARD_ROW_GAP_PX };
  }
  return { x: right + BOARD_GAP_PX, y: top };
}
