/**
 * Design canvas domain errors. `CanvasService` throws these; `CanvasHandler` maps each class to
 * a status.
 */

export class CanvasBoardNotFoundError extends Error {
  constructor() {
    super("Board not found on this canvas");
    this.name = "CanvasBoardNotFoundError";
  }
}

export class CanvasBoardLimitError extends Error {
  constructor(maxBoards: number) {
    super(`A canvas holds at most ${maxBoards} boards. Remove a board first.`);
    this.name = "CanvasBoardLimitError";
  }
}

export class CanvasNothingToUndoError extends Error {
  constructor() {
    super("This board has no earlier version to go back to");
    this.name = "CanvasNothingToUndoError";
  }
}

/** A comment naming a version its board has not reached. */
export class CanvasBoardVersionUnknownError extends Error {
  constructor() {
    super("The board has no such version");
    this.name = "CanvasBoardVersionUnknownError";
  }
}
