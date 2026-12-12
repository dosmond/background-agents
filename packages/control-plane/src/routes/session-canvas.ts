import { Hono } from "hono";
import {
  CANVAS_BOARD_REQUEST_MAX_BYTES,
  createCanvasBoardRequestSchema,
  createCanvasCommentRequestSchema,
  updateCanvasBoardRequestSchema,
} from "@open-inspect/shared/canvas/schema";
import { applyIdentityEnforcement } from "../routing/identity-enforcement";
import { admit } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import {
  CANVAS_BOARD_ID_PARAM,
  type CanvasCommentInternalRequest,
} from "../session/canvas-contract";
import { SessionInternalPaths, type SessionInternalPath } from "../session/contracts";
import type { Env } from "../types";
import { bodyIssue, readBoundedJson } from "./body";
import { resolvePromptAuthor, touchSessionUpdatedAt } from "./session-prompt";
import { type SessionRouteContext, dispatchSession } from "./session-route";
import {
  error,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  SCM_AGNOSTIC_SANDBOX_FALLBACK_ROUTE,
  SCM_AGNOSTIC_USER_OR_SERVICE_ROUTE,
  requireSession,
} from "./shared";

/** A comment's text is bounded by its schema; this bounds the bytes read before parsing it. */
export const CANVAS_COMMENT_REQUEST_MAX_BYTES = 64 * 1024;

/** The shape of every board id; anything else names no board, whatever canvas it is asked of. */
const CANVAS_BOARD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

type BoardParams = { id: string; boardId: string };

function boardSearch(params: BoardParams): string | null {
  return CANVAS_BOARD_ID_PATTERN.test(params.boardId)
    ? `?${CANVAS_BOARD_ID_PARAM}=${encodeURIComponent(params.boardId)}`
    : null;
}

function boardNotFound(): Response {
  return error("Board not found on this canvas", 404);
}

/** The session's answer, uncached: a canvas changes whenever the agent draws. */
function relay(response: Response): Response {
  return new Response(response.body, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("Content-Type") ?? "application/json",
      "Cache-Control": "private, no-store",
    },
  });
}

function runtimePost(
  ctx: SessionRouteContext,
  sessionId: string,
  path: SessionInternalPath,
  body?: unknown,
  search?: string
): Promise<Response> {
  return ctx.sessionRuntime.fetch(
    sessionId,
    path,
    body === undefined
      ? { method: "POST" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
    search
  );
}

export async function handleCanvasState(
  _request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  return relay(await ctx.sessionRuntime.fetch(params.id, SessionInternalPaths.canvasState));
}

export async function handleCanvasBoard(
  _request: Request,
  _env: Env,
  params: BoardParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const search = boardSearch(params);
  if (!search) return boardNotFound();
  return relay(
    await ctx.sessionRuntime.fetch(params.id, SessionInternalPaths.canvasBoard, undefined, search)
  );
}

export async function handleCanvasBoardCreate(
  request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const raw = await readBoundedJson(request, CANVAS_BOARD_REQUEST_MAX_BYTES, "Canvas boards");
  if (raw instanceof Response) return raw;
  const body = createCanvasBoardRequestSchema.safeParse(raw);
  if (!body.success) return error(bodyIssue(body.error), 400);
  return relay(
    await runtimePost(ctx, params.id, SessionInternalPaths.canvasBoardCreate, body.data)
  );
}

export async function handleCanvasBoardUpdate(
  request: Request,
  _env: Env,
  params: BoardParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const search = boardSearch(params);
  if (!search) return boardNotFound();
  const raw = await readBoundedJson(request, CANVAS_BOARD_REQUEST_MAX_BYTES, "Canvas boards");
  if (raw instanceof Response) return raw;
  const body = updateCanvasBoardRequestSchema.safeParse(raw);
  if (!body.success) return error(bodyIssue(body.error), 400);
  return relay(
    await runtimePost(ctx, params.id, SessionInternalPaths.canvasBoardUpdate, body.data, search)
  );
}

export async function handleCanvasBoardRemove(
  _request: Request,
  _env: Env,
  params: BoardParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const search = boardSearch(params);
  if (!search) return boardNotFound();
  const response = await runtimePost(
    ctx,
    params.id,
    SessionInternalPaths.canvasBoardRemove,
    undefined,
    search
  );
  return response.status === 204 ? new Response(null, { status: 204 }) : relay(response);
}

export async function handleCanvasBoardUndo(
  _request: Request,
  _env: Env,
  params: BoardParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const search = boardSearch(params);
  if (!search) return boardNotFound();
  return relay(
    await runtimePost(ctx, params.id, SessionInternalPaths.canvasBoardUndo, undefined, search)
  );
}

/**
 * A comment is the session's next message from the person who wrote it, so its author is
 * resolved exactly as a prompt's is, and the session index records the activity as it does for
 * a prompt.
 */
export async function handleCanvasComment(
  request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const raw = await readBoundedJson(request, CANVAS_COMMENT_REQUEST_MAX_BYTES, "Canvas comments");
  if (raw instanceof Response) return raw;

  const enforcement = applyIdentityEnforcement(ctx, "prompt", raw);
  if (enforcement.rejection) return enforcement.rejection;

  const comment = createCanvasCommentRequestSchema.safeParse(raw);
  if (!comment.success) return error(bodyIssue(comment.error), 400);

  const response = await runtimePost(ctx, params.id, SessionInternalPaths.canvasComment, {
    comment: comment.data,
    author: await resolvePromptAuthor(request, ctx, enforcement.enforced),
  } satisfies CanvasCommentInternalRequest);

  touchSessionUpdatedAt(ctx, params.id);
  return relay(response);
}

/**
 * Design canvas routes. The agent's sandbox draws (create, change, remove) with its session
 * token; people read, undo and comment. Reads accept personal access tokens for the mobile app.
 */
export const sessionCanvasRoutes = new Hono<ControlPlaneHonoEnv>();

const CANVAS_READ = admit({
  ...SCM_AGNOSTIC_USER_OR_SERVICE_ROUTE,
  authorization: requireSession("read"),
  personalAccessTokens: "accept",
});
const CANVAS_DRAW = admit({
  ...SCM_AGNOSTIC_SANDBOX_FALLBACK_ROUTE,
  authorization: requireSession("collaborate"),
});
const CANVAS_REVIEW = admit({
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  authorization: requireSession("collaborate"),
});

sessionCanvasRoutes.get("/sessions/:id/canvas", CANVAS_READ, (c) =>
  dispatchSession(c, handleCanvasState)
);
sessionCanvasRoutes.post("/sessions/:id/canvas/boards", CANVAS_DRAW, (c) =>
  dispatchSession(c, handleCanvasBoardCreate)
);
sessionCanvasRoutes.get("/sessions/:id/canvas/boards/:boardId", CANVAS_READ, (c) =>
  dispatchSession(c, handleCanvasBoard)
);
sessionCanvasRoutes.put("/sessions/:id/canvas/boards/:boardId", CANVAS_DRAW, (c) =>
  dispatchSession(c, handleCanvasBoardUpdate)
);
sessionCanvasRoutes.delete("/sessions/:id/canvas/boards/:boardId", CANVAS_DRAW, (c) =>
  dispatchSession(c, handleCanvasBoardRemove)
);
sessionCanvasRoutes.post("/sessions/:id/canvas/boards/:boardId/undo", CANVAS_REVIEW, (c) =>
  dispatchSession(c, handleCanvasBoardUndo)
);
sessionCanvasRoutes.post("/sessions/:id/canvas/comments", CANVAS_REVIEW, (c) =>
  dispatchSession(c, handleCanvasComment)
);
