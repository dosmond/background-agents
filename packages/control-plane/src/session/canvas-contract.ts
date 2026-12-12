import { createCanvasCommentRequestSchema } from "@open-inspect/shared/canvas/schema";
import { z } from "zod";
import { promptAuthorSchema } from "./enqueue-prompt-contract";

/**
 * `POST /internal/canvas-comment`: the comment a person sent, and who the router resolved them
 * to be. The session sends it to the agent as a prompt from that author, then stores it.
 */
export const canvasCommentInternalRequestSchema = z.object({
  comment: createCanvasCommentRequestSchema,
  author: promptAuthorSchema,
});
export type CanvasCommentInternalRequest = z.infer<typeof canvasCommentInternalRequestSchema>;

/** The query parameter naming a board on the internal canvas routes, whose paths are static. */
export const CANVAS_BOARD_ID_PARAM = "boardId";
