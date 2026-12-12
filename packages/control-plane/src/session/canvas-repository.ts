import {
  canvasCommentAnchorSchema,
  canvasStartSchema,
  type CanvasBoard,
  type CanvasBoardSummary,
  type CanvasComment,
  type CanvasCommentAnchor,
  type CanvasStart,
} from "@open-inspect/shared/canvas/schema";
import { z } from "zod";
import type { SqlStorage, TransactionSync } from "./sql-storage";
import { SessionStorageIntegrityError } from "./types";

const SUMMARY_COLUMNS = `id, name, x, y, width, height, version, starts, created_at, updated_at,
  CASE WHEN previous_html IS NULL THEN 0 ELSE 1 END AS has_previous`;

const boardSummaryRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  version: z.number().int().positive(),
  starts: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
  has_previous: z.union([z.literal(0), z.literal(1)]),
});

const boardRowSchema = boardSummaryRowSchema.extend({ html: z.string() });

const commentRowSchema = z.object({
  id: z.string().min(1),
  board_id: z.string().min(1),
  board_version: z.number().int().positive(),
  anchor: z.string(),
  body: z.string(),
  author_id: z.string(),
  message_id: z.string(),
  created_at: z.number(),
});

const countRowSchema = z.object({ board_count: z.number() });

const storedStartsSchema = z.array(canvasStartSchema);

/** What a new board is stored with; the repository sets its version and timestamps. */
export interface NewCanvasBoard {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  html: string;
  starts: CanvasStart[];
}

/** The fields of a board a change may set; absent fields keep their stored value. */
export type CanvasBoardChange = Partial<Omit<NewCanvasBoard, "id">>;

export interface NewCanvasComment {
  id: string;
  boardId: string;
  boardVersion: number;
  anchor: CanvasCommentAnchor;
  body: string;
  authorId: string;
  messageId: string;
}

function parseStored<Schema extends z.ZodType>(
  schema: Schema,
  json: string,
  what: string
): z.output<Schema> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new SessionStorageIntegrityError(`Malformed persisted ${what}`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new SessionStorageIntegrityError(`Malformed persisted ${what}`);
  return parsed.data;
}

function toSummary(raw: unknown): CanvasBoardSummary {
  const parsed = boardSummaryRowSchema.safeParse(raw);
  if (!parsed.success) throw new SessionStorageIntegrityError("Malformed persisted canvas board");
  const row = parsed.data;
  return {
    id: row.id,
    name: row.name,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    version: row.version,
    hasPrevious: row.has_previous === 1,
    starts: parseStored(storedStartsSchema, row.starts, "canvas board start points"),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toBoard(raw: unknown): CanvasBoard {
  const parsed = boardRowSchema.safeParse(raw);
  if (!parsed.success) throw new SessionStorageIntegrityError("Malformed persisted canvas board");
  return { ...toSummary(raw), html: parsed.data.html };
}

function toComment(raw: unknown): CanvasComment {
  const parsed = commentRowSchema.safeParse(raw);
  if (!parsed.success) throw new SessionStorageIntegrityError("Malformed persisted canvas comment");
  const row = parsed.data;
  return {
    id: row.id,
    boardId: row.board_id,
    boardVersion: row.board_version,
    anchor: parseStored(canvasCommentAnchorSchema, row.anchor, "canvas comment anchor"),
    body: row.body,
    authorId: row.author_id,
    messageId: row.message_id,
    createdAt: row.created_at,
  };
}

/** Owns the session's canvas tables: boards with one previous page each, and their comments. */
export class CanvasRepository {
  constructor(
    private readonly sql: SqlStorage,
    private readonly transactionSync: TransactionSync
  ) {}

  /** Every board without its HTML, oldest first. */
  listBoards(): CanvasBoardSummary[] {
    return this.sql
      .exec(`SELECT ${SUMMARY_COLUMNS} FROM canvas_boards ORDER BY created_at, id`)
      .toArray()
      .map(toSummary);
  }

  getBoardSummary(boardId: string): CanvasBoardSummary | null {
    const rows = this.sql
      .exec(`SELECT ${SUMMARY_COLUMNS} FROM canvas_boards WHERE id = ?`, boardId)
      .toArray();
    return rows[0] === undefined ? null : toSummary(rows[0]);
  }

  getBoard(boardId: string): CanvasBoard | null {
    const rows = this.sql
      .exec(`SELECT ${SUMMARY_COLUMNS}, html FROM canvas_boards WHERE id = ?`, boardId)
      .toArray();
    return rows[0] === undefined ? null : toBoard(rows[0]);
  }

  countBoards(): number {
    const parsed = countRowSchema.safeParse(
      this.sql.exec(`SELECT COUNT(*) AS board_count FROM canvas_boards`).one()
    );
    if (!parsed.success) throw new SessionStorageIntegrityError("Malformed canvas board count");
    return parsed.data.board_count;
  }

  /** Store a new board at version 1, with nothing to undo to. */
  insertBoard(board: NewCanvasBoard, nowMs: number): void {
    this.sql.exec(
      `INSERT INTO canvas_boards (
        id, name, x, y, width, height, html, previous_html, version, starts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?)`,
      board.id,
      board.name,
      board.x,
      board.y,
      board.width,
      board.height,
      board.html,
      JSON.stringify(board.starts),
      nowMs,
      nowMs
    );
  }

  /**
   * Apply `change` to a board. HTML that differs from the stored page counts the version up and
   * keeps the page it replaced; the same HTML, or a change without HTML, leaves both alone.
   * Returns whether the board exists.
   */
  updateBoard(boardId: string, change: CanvasBoardChange, nowMs: number): boolean {
    return this.transactionSync(() => {
      const current = this.getBoard(boardId);
      if (!current) return false;
      const newHtml = change.html !== undefined && change.html !== current.html;
      this.sql.exec(
        `UPDATE canvas_boards
         SET name = ?, x = ?, y = ?, width = ?, height = ?, starts = ?, updated_at = ?
         WHERE id = ?`,
        change.name ?? current.name,
        change.x ?? current.x,
        change.y ?? current.y,
        change.width ?? current.width,
        change.height ?? current.height,
        JSON.stringify(change.starts ?? current.starts),
        nowMs,
        boardId
      );
      if (newHtml) {
        // previous_html reads the row's html from before this statement, on every engine.
        this.sql.exec(
          `UPDATE canvas_boards SET previous_html = html, html = ?, version = version + 1
           WHERE id = ?`,
          change.html,
          boardId
        );
      }
      return true;
    });
  }

  /**
   * Swap a board's page with the one it replaced, as a new version, so a second swap brings the
   * newer page back. Returns false when the board is missing or has no previous page.
   */
  swapWithPrevious(boardId: string, nowMs: number): boolean {
    return this.transactionSync(() => {
      if (!this.getBoardSummary(boardId)?.hasPrevious) return false;
      // Both assignments read the row from before this statement, so this is a true swap.
      this.sql.exec(
        `UPDATE canvas_boards
         SET html = previous_html, previous_html = html, version = version + 1, updated_at = ?
         WHERE id = ? AND previous_html IS NOT NULL`,
        nowMs,
        boardId
      );
      return true;
    });
  }

  /** Remove a board and every comment on it. Returns whether the board existed. */
  deleteBoard(boardId: string): boolean {
    return this.transactionSync(() => {
      if (!this.getBoardSummary(boardId)) return false;
      this.sql.exec(`DELETE FROM canvas_comments WHERE board_id = ?`, boardId);
      this.sql.exec(`DELETE FROM canvas_boards WHERE id = ?`, boardId);
      return true;
    });
  }

  /** Store a comment on a board. One whose board has since been removed is not kept. */
  insertComment(comment: NewCanvasComment, nowMs: number): void {
    this.sql.exec(
      `INSERT INTO canvas_comments (
        id, board_id, board_version, anchor, body, author_id, message_id, created_at
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM canvas_boards WHERE id = ?)`,
      comment.id,
      comment.boardId,
      comment.boardVersion,
      JSON.stringify(comment.anchor),
      comment.body,
      comment.authorId,
      comment.messageId,
      nowMs,
      comment.boardId
    );
  }

  /** Comments written on the version each board is at now, oldest first. */
  listCommentsOnCurrentVersions(): CanvasComment[] {
    return this.sql
      .exec(
        `SELECT c.id, c.board_id, c.board_version, c.anchor, c.body, c.author_id, c.message_id,
                c.created_at
         FROM canvas_comments c
         JOIN canvas_boards b ON b.id = c.board_id AND b.version = c.board_version
         ORDER BY c.created_at, c.id`
      )
      .toArray()
      .map(toComment);
  }
}
