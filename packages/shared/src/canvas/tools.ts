/** The sandbox runtime's canvas tools (`harness/tools.py`), as their calls appear in a session's events. */
export const SAVE_CANVAS_BOARD_TOOL_NAME = "save-canvas-board";
export const GET_CANVAS_TOOL_NAME = "get-canvas";
export const REMOVE_CANVAS_BOARD_TOOL_NAME = "remove-canvas-board";

export interface SavedCanvasBoard {
  boardId: string;
  version: number;
  name: string;
}

const SAVED_BOARD_LINE = /^Saved board (\S+) \(version (\d+)\): (.+)$/;

/**
 * The board a `save-canvas-board` call saved, read from the first line of its result
 * (`Saved board <id> (version <n>): <name>`), or `null` when the call failed or has not finished.
 */
export function parseSavedCanvasBoard(output: string | null | undefined): SavedCanvasBoard | null {
  const match = SAVED_BOARD_LINE.exec((output ?? "").split("\n", 1)[0]?.trim() ?? "");
  if (!match) return null;
  return { boardId: match[1], version: Number(match[2]), name: match[3].trim() };
}
