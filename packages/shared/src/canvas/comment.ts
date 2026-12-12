import type { CanvasCommentAnchor } from "./schema";
import { GET_CANVAS_TOOL_NAME } from "./tools";

function spot(anchor: CanvasCommentAnchor): string {
  const { area, selector } = anchor;
  if (!area) return selector ? `, the element at ${selector}` : "";
  const place = `x ${area.x}, y ${area.y}`;
  if (selector) return `, the element at ${selector}, ${place}, ${area.w} by ${area.h} px`;
  return area.w > 0 || area.h > 0
    ? `, the area at ${place}, ${area.w} by ${area.h} px`
    : `, the point at ${place}`;
}

/**
 * The session message a canvas comment is sent to the agent as: the person's words, then one line
 * saying which board, version and spot they are about. That line holds only ids, numbers and a
 * selector of tag names. Board names and element text are whatever the board's page says, so none
 * of them goes in.
 */
export function formatCanvasComment(comment: {
  body: string;
  boardId: string;
  boardVersion: number;
  anchor: CanvasCommentAnchor;
}): string {
  return [
    comment.body.trim(),
    "",
    `[Canvas comment on board ${comment.boardId} (version ${comment.boardVersion})${spot(comment.anchor)}. Read the board with ${GET_CANVAS_TOOL_NAME} before changing it.]`,
  ].join("\n");
}
