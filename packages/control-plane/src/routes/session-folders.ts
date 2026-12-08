import { Hono } from "hono";
import {
  sessionFolderAssignmentWriteSchema,
  sessionFolderWriteSchema,
} from "@open-inspect/shared/types/session-folders";
import { SessionFolderStore, type SessionFolderWriteResult } from "../db/session-folders";
import { visibleSessionsPredicate } from "../db/session-visibility";
import { TeamMembershipStore } from "../db/team-memberships";
import { teamsEnforcementMode, viewerFromContext } from "../authorization/session-admission";
import { createLogger } from "../logger";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import type { Env } from "../types";
import { parseBody } from "./body";
import {
  ACTIVE_SELF,
  activeSelf,
  error,
  json,
  requireSession,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  type UserRouteContext,
} from "./shared";

const log = createLogger("session-folders");
const PRIVATE_NO_STORE = "private, no-store";

function privateJson(body: unknown, status?: number): Response {
  const response = json(body, status);
  response.headers.set("Cache-Control", PRIVATE_NO_STORE);
  return response;
}

function folderWriteResponse(result: SessionFolderWriteResult, status = 200): Response {
  if (result.ok) return privateJson({ folder: result.folder }, status);
  switch (result.reason) {
    case "not_found":
      return error("Folder not found", 404);
    case "duplicate_name":
      return error("A folder with this name already exists", 409);
    case "limit_reached":
      return error("Folder limit reached", 409);
  }
}

async function handleListSessionFolders(
  _request: Request,
  env: Env,
  _params: object,
  ctx: UserRouteContext
): Promise<Response> {
  const viewer = viewerFromContext(
    ctx,
    (ctx.sessionMemberships ??= await new TeamMembershipStore(ctx.db).listForUser(
      ctx.principal.userId
    ))
  );
  const visibility = visibleSessionsPredicate("sessions", viewer, {
    mode: teamsEnforcementMode(ctx, env),
  });
  const body = await new SessionFolderStore(ctx.db).list(ctx.principal.userId, visibility);
  return privateJson(body);
}

async function handleCreateSessionFolder(
  request: Request,
  _env: Env,
  _params: object,
  ctx: UserRouteContext
): Promise<Response> {
  const body = await parseBody(request, sessionFolderWriteSchema);
  if (body instanceof Response) return body;

  const result = await new SessionFolderStore(ctx.db).create({
    userId: ctx.principal.userId,
    folderId: crypto.randomUUID(),
    name: body.name,
    now: Date.now(),
  });
  log.info("session_folder.created", {
    event: "session_folder.created",
    outcome: result.ok ? "created" : result.reason,
    folder_id: result.ok ? result.folder.id : null,
    request_id: ctx.request_id,
    trace_id: ctx.trace_id,
  });
  return folderWriteResponse(result, 201);
}

async function handleRenameSessionFolder(
  request: Request,
  _env: Env,
  params: { folderId: string },
  ctx: UserRouteContext
): Promise<Response> {
  const body = await parseBody(request, sessionFolderWriteSchema);
  if (body instanceof Response) return body;

  const result = await new SessionFolderStore(ctx.db).rename({
    userId: ctx.principal.userId,
    folderId: params.folderId,
    name: body.name,
    now: Date.now(),
  });
  log.info("session_folder.renamed", {
    event: "session_folder.renamed",
    outcome: result.ok ? "renamed" : result.reason,
    folder_id: params.folderId,
    request_id: ctx.request_id,
    trace_id: ctx.trace_id,
  });
  return folderWriteResponse(result);
}

async function handleDeleteSessionFolder(
  _request: Request,
  _env: Env,
  params: { folderId: string },
  ctx: UserRouteContext
): Promise<Response> {
  const result = await new SessionFolderStore(ctx.db).delete(ctx.principal.userId, params.folderId);
  if (!result) return error("Folder not found", 404);

  log.info("session_folder.deleted", {
    event: "session_folder.deleted",
    folder_id: params.folderId,
    unfiled_count: result.unfiledCount,
    request_id: ctx.request_id,
    trace_id: ctx.trace_id,
  });
  return privateJson({ folderId: params.folderId, unfiledCount: result.unfiledCount });
}

async function handleSetSessionFolder(
  request: Request,
  _env: Env,
  params: { id: string },
  ctx: UserRouteContext
): Promise<Response> {
  const body = await parseBody(request, sessionFolderAssignmentWriteSchema);
  if (body instanceof Response) return body;

  const store = new SessionFolderStore(ctx.db);
  const userId = ctx.principal.userId;
  if (body.folderId === null) {
    await store.unassign(userId, params.id);
  } else if (
    !(await store.assign({
      userId,
      sessionId: params.id,
      folderId: body.folderId,
      now: Date.now(),
    }))
  ) {
    return error("Folder not found", 404);
  }

  log.info("session_folder_assignment.updated", {
    event: "session_folder_assignment.updated",
    session_id: params.id,
    folder_id: body.folderId,
    request_id: ctx.request_id,
    trace_id: ctx.trace_id,
  });
  return privateJson({ sessionId: params.id, folderId: body.folderId });
}

/** Personal sidebar folders: each user's own, so every route acts only on the caller's rows. */
export const sessionFolderRoutes = new Hono<ControlPlaneHonoEnv>();

sessionFolderRoutes.get(
  "/session-folders",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    authorization: ACTIVE_SELF,
    cacheControl: PRIVATE_NO_STORE,
  }),
  (c) => dispatch(c, handleListSessionFolders)
);
sessionFolderRoutes.post(
  "/session-folders",
  admit({ ...SCM_AGNOSTIC_HUMAN_USER_ROUTE, authorization: activeSelf({ auditAllowed: true }) }),
  (c) => dispatch(c, handleCreateSessionFolder)
);
sessionFolderRoutes.patch(
  "/session-folders/:folderId",
  admit({ ...SCM_AGNOSTIC_HUMAN_USER_ROUTE, authorization: activeSelf({ auditAllowed: true }) }),
  (c) => dispatch(c, handleRenameSessionFolder)
);
sessionFolderRoutes.delete(
  "/session-folders/:folderId",
  admit({ ...SCM_AGNOSTIC_HUMAN_USER_ROUTE, authorization: activeSelf({ auditAllowed: true }) }),
  (c) => dispatch(c, handleDeleteSessionFolder)
);
// Filing a session requires reading it, so a user cannot probe or file sessions they cannot see.
sessionFolderRoutes.put(
  "/sessions/:id/folder",
  admit({ ...SCM_AGNOSTIC_HUMAN_USER_ROUTE, authorization: requireSession("read") }),
  (c) => dispatch(c, handleSetSessionFolder)
);
