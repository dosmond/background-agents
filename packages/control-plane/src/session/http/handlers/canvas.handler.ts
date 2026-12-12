import { formatCanvasComment } from "@open-inspect/shared/canvas/comment";
import {
  createCanvasBoardRequestSchema,
  updateCanvasBoardRequestSchema,
} from "@open-inspect/shared/canvas/schema";
import type { z } from "zod";
import type { Logger } from "../../../logger";
import { CANVAS_BOARD_ID_PARAM, canvasCommentInternalRequestSchema } from "../../canvas-contract";
import {
  CanvasBoardLimitError,
  CanvasBoardNotFoundError,
  CanvasBoardVersionUnknownError,
  CanvasNothingToUndoError,
} from "../../canvas-errors";
import type { CanvasService } from "../../canvas-service";
import type { EnqueuePromptRequest } from "../../enqueue-prompt-contract";
import type { MessageService } from "../../services/message.service";
import { promptErrorResponse } from "./messages.handler";

function invalid(failure: z.ZodError): Response {
  const issue = failure.issues[0];
  const path = issue?.path.map(String).join(".");
  const message = issue ? (path ? `${path}: ${issue.message}` : issue.message) : "Invalid body";
  return Response.json({ error: message }, { status: 400 });
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/**
 * HTTP boundary for the session's design canvas: reads requests, delegates to the canvas
 * service, and maps its errors to statuses. A comment is sent to the agent through the path a
 * prompt takes and answers a refusal exactly as a prompt does.
 */
export class CanvasHandler {
  constructor(
    private readonly canvas: CanvasService,
    private readonly messages: Pick<MessageService, "enqueuePrompt" | "messageAuthorId">
  ) {}

  /** Every board without its HTML, and the comments on current versions. */
  state(): Response {
    return Response.json(this.canvas.state());
  }

  /** One board with its HTML. */
  board(url: URL): Response {
    return this.respond(() => Response.json(this.canvas.board(this.boardId(url))));
  }

  async createBoard(request: Request): Promise<Response> {
    const body = createCanvasBoardRequestSchema.safeParse(await readJson(request));
    if (!body.success) return invalid(body.error);
    return this.respond(() => Response.json(this.canvas.createBoard(body.data), { status: 201 }));
  }

  async updateBoard(request: Request, url: URL): Promise<Response> {
    const body = updateCanvasBoardRequestSchema.safeParse(await readJson(request));
    if (!body.success) return invalid(body.error);
    return this.respond(() => Response.json(this.canvas.updateBoard(this.boardId(url), body.data)));
  }

  removeBoard(url: URL): Response {
    return this.respond(() => {
      this.canvas.removeBoard(this.boardId(url));
      return new Response(null, { status: 204 });
    });
  }

  undoBoard(url: URL): Response {
    return this.respond(() => Response.json(this.canvas.undoBoard(this.boardId(url))));
  }

  /**
   * Send a comment to the agent as the session's next message, then store it with that
   * message's id. Every refusal is thrown before the message exists, so a refused comment
   * stores nothing.
   */
  async comment(request: Request, log: Logger): Promise<Response> {
    const body = canvasCommentInternalRequestSchema.safeParse(await readJson(request));
    if (!body.success) return invalid(body.error);
    const { comment, author } = body.data;
    try {
      this.canvas.commentTarget(comment.boardId, comment.boardVersion);
      const prompt = {
        content: formatCanvasComment(comment),
        ...author,
        source: "web",
        model: comment.model,
        reasoningEffort: comment.reasoningEffort,
      } satisfies EnqueuePromptRequest;
      const { messageId } = await this.messages.enqueuePrompt(prompt);
      const authorId = this.messages.messageAuthorId(messageId);
      if (!authorId) throw new Error(`Canvas comment message ${messageId} has no author`);
      return Response.json(
        {
          comment: this.canvas.recordComment({
            boardId: comment.boardId,
            boardVersion: comment.boardVersion,
            anchor: comment.anchor,
            body: comment.body,
            authorId,
            messageId,
          }),
        },
        { status: 201 }
      );
    } catch (error) {
      const refusal = this.errorResponse(error) ?? promptErrorResponse(error);
      if (refusal) return refusal;
      log.error("canvas.comment error", {
        error: error instanceof Error ? error : String(error),
      });
      throw error;
    }
  }

  private boardId(url: URL): string {
    const boardId = url.searchParams.get(CANVAS_BOARD_ID_PARAM);
    // The router always names a board; a request without one names none on this canvas.
    if (!boardId) throw new CanvasBoardNotFoundError();
    return boardId;
  }

  private respond(action: () => Response): Response {
    try {
      return action();
    } catch (error) {
      const response = this.errorResponse(error);
      if (response) return response;
      throw error;
    }
  }

  /** The response for a canvas error, or null for anything else. */
  private errorResponse(error: unknown): Response | null {
    if (error instanceof CanvasBoardNotFoundError) {
      return Response.json(
        { error: error.message, code: "CANVAS_BOARD_NOT_FOUND" },
        { status: 404 }
      );
    }
    if (error instanceof CanvasBoardLimitError) {
      return Response.json({ error: error.message, code: "CANVAS_BOARD_LIMIT" }, { status: 409 });
    }
    if (error instanceof CanvasNothingToUndoError) {
      return Response.json(
        { error: error.message, code: "CANVAS_NOTHING_TO_UNDO" },
        { status: 409 }
      );
    }
    if (error instanceof CanvasBoardVersionUnknownError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    return null;
  }
}
