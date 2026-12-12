import {
  CANVAS_BOARD_DEFAULT_HEIGHT_PX,
  CANVAS_BOARD_DEFAULT_WIDTH_PX,
  CANVAS_BOARDS_MAX_PER_SESSION,
  nextBoardSpot,
  type CanvasBoard,
  type CanvasBoardSummary,
  type CanvasComment,
  type CanvasState,
  type CreateCanvasBoardRequest,
  type UpdateCanvasBoardRequest,
} from "@open-inspect/shared/canvas/schema";
import {
  CanvasBoardLimitError,
  CanvasBoardNotFoundError,
  CanvasBoardVersionUnknownError,
  CanvasNothingToUndoError,
} from "./canvas-errors";
import type { CanvasRepository, NewCanvasComment } from "./canvas-repository";
import type { SessionMessenger } from "./messenger";
import type { Clock } from "./ports";

/** Random bytes in a board's id, which is written as twice as many hex characters. */
export const CANVAS_BOARD_ID_BYTES = 8;

/** Where the service gets its ids: boards are named to the agent, so theirs are short. */
export interface CanvasIdSource {
  boardId(): string;
  commentId(): string;
}

/**
 * The session's design canvas. Every write tells connected clients the canvas changed; they
 * reload it over HTTP. Methods throw the errors in ./canvas-errors, which the handler maps.
 */
export class CanvasService {
  constructor(
    private readonly repository: CanvasRepository,
    private readonly messenger: Pick<SessionMessenger, "broadcast">,
    private readonly ids: CanvasIdSource,
    private readonly clock: Pick<Clock, "nowMs">
  ) {}

  /** Every board without its HTML, and the comments on the versions they are at now. */
  state(): CanvasState {
    return {
      boards: this.repository.listBoards(),
      comments: this.repository.listCommentsOnCurrentVersions(),
    };
  }

  board(boardId: string): CanvasBoard {
    const board = this.repository.getBoard(boardId);
    if (!board) throw new CanvasBoardNotFoundError();
    return board;
  }

  /** Add a board at version 1. One saved without a position goes to the next free spot. */
  createBoard(request: CreateCanvasBoardRequest): CanvasBoardSummary {
    const boards = this.repository.listBoards();
    if (boards.length >= CANVAS_BOARDS_MAX_PER_SESSION) {
      throw new CanvasBoardLimitError(CANVAS_BOARDS_MAX_PER_SESSION);
    }
    const width = request.width ?? CANVAS_BOARD_DEFAULT_WIDTH_PX;
    const spot = nextBoardSpot(boards, width);
    const id = this.ids.boardId();
    this.repository.insertBoard(
      {
        id,
        name: request.name,
        x: request.x ?? spot.x,
        y: request.y ?? spot.y,
        width,
        height: request.height ?? CANVAS_BOARD_DEFAULT_HEIGHT_PX,
        html: request.html,
        starts: request.starts ?? [],
      },
      this.clock.nowMs()
    );
    return this.changed(id);
  }

  /** Change a board. Its version counts up only when the HTML differs. Never creates one. */
  updateBoard(boardId: string, change: UpdateCanvasBoardRequest): CanvasBoardSummary {
    if (!this.repository.updateBoard(boardId, change, this.clock.nowMs())) {
      throw new CanvasBoardNotFoundError();
    }
    return this.changed(boardId);
  }

  /** Remove a board and the comments on it. */
  removeBoard(boardId: string): void {
    if (!this.repository.deleteBoard(boardId)) throw new CanvasBoardNotFoundError();
    this.messenger.broadcast({ type: "canvas_changed" });
  }

  /** Swap a board's page with the one it replaced, as a new version. */
  undoBoard(boardId: string): CanvasBoardSummary {
    if (!this.repository.swapWithPrevious(boardId, this.clock.nowMs())) {
      throw this.repository.getBoardSummary(boardId)
        ? new CanvasNothingToUndoError()
        : new CanvasBoardNotFoundError();
    }
    return this.changed(boardId);
  }

  /**
   * The board a comment is about, before the comment is sent as a message. Refuses a board that
   * is gone and a version the board has not reached, so neither reaches the agent.
   */
  commentTarget(boardId: string, boardVersion: number): CanvasBoardSummary {
    const board = this.repository.getBoardSummary(boardId);
    if (!board) throw new CanvasBoardNotFoundError();
    if (boardVersion > board.version) throw new CanvasBoardVersionUnknownError();
    return board;
  }

  /** Store a comment that was sent to the agent as `messageId`. */
  recordComment(comment: Omit<NewCanvasComment, "id">): CanvasComment {
    const stored = { ...comment, id: this.ids.commentId() };
    const createdAt = this.clock.nowMs();
    this.repository.insertComment(stored, createdAt);
    this.messenger.broadcast({ type: "canvas_changed" });
    return { ...stored, createdAt };
  }

  private changed(boardId: string): CanvasBoardSummary {
    const board = this.repository.getBoardSummary(boardId);
    if (!board) throw new CanvasBoardNotFoundError();
    this.messenger.broadcast({ type: "canvas_changed" });
    return board;
  }
}
