/**
 * Closing a session whose owned children are still running strands them: they keep working for
 * a parent that will never read their results. Archive and cancel refuse that with a 409 unless
 * the caller confirms, and a confirmed close cancels the stranded children first.
 */
import {
  archiveSessionRequestSchema,
  OWNED_CHILDREN_RUNNING_CODE,
  type ArchiveSessionRequest,
  type OwnedChildrenRunningResponse,
} from "@open-inspect/shared/types/session-api";
import { evaluateSessionAdmission } from "../authorization/session-admission";
import { SessionIndexStore } from "../db/session-index";
import { createLogger } from "../logger";
import { SessionInternalPaths } from "../session/contracts";
import type { Env } from "../types";
import { error, json } from "./shared";
import type { SessionRouteContext } from "./session-route";

const logger = createLogger("router:session-close-guard");

/** The 409 a close gets while owned children run; `force: true` confirms it. */
export function ownedChildrenRunningResponse(
  action: "archive" | "cancel",
  running: ReadonlyArray<{ id: string; title: string | null }>
): Response {
  const body: OwnedChildrenRunningResponse = {
    error:
      `${running.length} child session(s) this session owns are still running. ` +
      `Retry with "force": true to ${action} anyway; the running children are cancelled first.`,
    code: OWNED_CHILDREN_RUNNING_CODE,
    runningChildren: running.map(({ id, title }) => ({ id, title })),
  };
  return json(body, 409);
}

/**
 * Cancel sessions one at a time in the order given (callers pass deepest first). A 409 means the
 * session settled on its own since it was listed, which is not a failure.
 */
export async function cancelSessionsInOrder(
  ctx: SessionRouteContext,
  sessionIds: readonly string[]
): Promise<{ cancelledIds: string[]; failedIds: string[] }> {
  const cancelledIds: string[] = [];
  const failedIds: string[] = [];
  for (const sessionId of sessionIds) {
    const response = await ctx.sessionRuntime.fetch(sessionId, SessionInternalPaths.cancel, {
      method: "POST",
    });
    if (response.ok) cancelledIds.push(sessionId);
    else if (response.status !== 409) failedIds.push(sessionId);
  }
  return { cancelledIds, failedIds };
}

async function readArchiveRequest(request: Request): Promise<ArchiveSessionRequest | Response> {
  // An empty body means "no options"; clients have always sent `{}` or nothing.
  const raw = await request.text();
  if (!raw.trim()) return {};
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return error("Invalid JSON body");
  }
  const parsed = archiveSessionRequestSchema.safeParse(parsedJson);
  return parsed.success ? parsed.data : error("force must be a boolean");
}

/** POST /sessions/:id/archive, refusing to strand running owned children unless forced. */
export async function handleArchiveSession(
  request: Request,
  env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const body = await readArchiveRequest(request);
  if (body instanceof Response) return body;

  const running = await new SessionIndexStore(ctx.db).listRunningOwnedDescendants(params.id);
  if (running.length > 0) {
    if (!body.force) return ownedChildrenRunningResponse("archive", running);
    // Archiving does not grant power over sessions the caller could not cancel directly.
    for (const { id } of running) {
      const admission = await evaluateSessionAdmission(ctx, env, id, "lifecycle", null);
      if (admission.kind === "not_found") return error("Child session not found", 404);
      if (admission.kind === "action_denied") {
        return json(
          { error: "Forbidden", code: "session_action_denied", reason_code: admission.reason },
          403
        );
      }
    }
    const { cancelledIds, failedIds } = await cancelSessionsInOrder(
      ctx,
      running.map(({ id }) => id)
    );
    logger.info("session.archive_cancelled_owned_children", {
      event: "session.archive_cancelled_owned_children",
      session_id: params.id,
      cancelled_ids: cancelledIds,
      failed_ids: failedIds,
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
    if (failedIds.length > 0) {
      return json(
        {
          error: `Running child sessions could not be cancelled: ${failedIds.join(", ")}`,
          cancelledChildIds: cancelledIds,
        },
        502
      );
    }
  }

  return ctx.sessionRuntime.fetch(params.id, SessionInternalPaths.archive, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}
