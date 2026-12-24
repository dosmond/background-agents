/**
 * Closing a session whose owned children are still running strands them: they keep working for
 * a parent that will never read their results. Archive and cancel refuse that with a 409 unless
 * the caller confirms. A confirmed cancel cancels the running children first; an archive takes all
 * the owned children with it, running or not.
 */
import {
  archiveSessionRequestSchema,
  OWNED_CHILDREN_NOT_ARCHIVED_CODE,
  OWNED_CHILDREN_RUNNING_CODE,
  type ArchiveSessionRequest,
  type OwnedChildrenRunningResponse,
} from "@open-inspect/shared/types/session-api";
import { evaluateSessionAdmission } from "../authorization/session-admission";
import { SessionIndexStore } from "../db/session-index";
import { createLogger } from "../logger";
import { archiveSessionBatch } from "../session/batch-archive";
import { SessionInternalPaths } from "../session/contracts";
import type { Env } from "../types";
import { error, json } from "./shared";
import type { SessionRouteContext } from "./session-route";

const logger = createLogger("router:session-close-guard");

const DESCENDANT_ARCHIVE_PASSES = 2;
/** Every pass together stays inside the web proxy's deadline for the whole request. */
const DESCENDANT_ARCHIVE_PASS_TIMEOUT_MS = 5_000;

/** The 409 a close gets while owned children run; `force: true` confirms it. */
export function ownedChildrenRunningResponse(
  action: "archive" | "cancel",
  running: ReadonlyArray<{ id: string; title: string | null }>
): Response {
  const body: OwnedChildrenRunningResponse = {
    error:
      `${running.length} child session(s) this session owns are still running. ` +
      `Retry with "force": true to ${action} anyway; ` +
      (action === "archive"
        ? "they are stopped and archived too."
        : "the running children are cancelled first."),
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

/**
 * Archive every owned descendant of a session that has just been archived, ending any work they
 * still have. Children handed to the person stay as they are, as do ones the caller could not
 * archive directly. Returns the ids that could not be archived.
 *
 * Runs after the parent is archived, so no result a closing child reports can start another turn
 * there. A second pass retries failures and catches a grandchild spawned during the first.
 */
export async function archiveOwnedDescendants(
  ctx: SessionRouteContext,
  env: Env,
  parentId: string
): Promise<string[]> {
  const store = new SessionIndexStore(ctx.db);
  const settled = new Set<string>();
  let failedIds: string[] = [];
  for (let pass = 0; pass < DESCENDANT_ARCHIVE_PASSES; pass += 1) {
    const open = (await store.listOpenOwnedDescendantIds(parentId)).filter(
      (id) => !settled.has(id)
    );
    const targets: string[] = [];
    for (const id of open) {
      const admission = await evaluateSessionAdmission(ctx, env, id, "lifecycle", null);
      if (admission.kind === "not_found" || admission.kind === "action_denied") settled.add(id);
      else targets.push(id);
    }
    if (targets.length === 0) return [];
    const results = await archiveSessionBatch(targets, ctx.sessionRuntime, logger, {
      force: true,
      timeoutMs: DESCENDANT_ARCHIVE_PASS_TIMEOUT_MS,
    });
    failedIds = results.flatMap(({ sessionId, outcome }) =>
      outcome === "failed" ? [sessionId] : []
    );
    for (const { sessionId, outcome } of results) {
      if (outcome !== "failed") settled.add(sessionId);
    }
    logger.info("session.archive_owned_children", {
      event: "session.archive_owned_children",
      session_id: parentId,
      pass,
      results,
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
  }
  return failedIds;
}

/**
 * POST /sessions/:id/archive. The session's owned children are archived with it; while any of
 * them is still running, that takes `force`.
 */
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
    // Archiving does not grant power over sessions the caller could not stop directly.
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
  }

  // The session first: one that refuses (it is mid-turn itself) must not lose its children.
  const archived = await ctx.sessionRuntime.fetch(params.id, SessionInternalPaths.archive, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!archived.ok) return archived;

  const failedChildIds = await archiveOwnedDescendants(ctx, env, params.id);
  if (failedChildIds.length > 0) {
    return json(
      {
        error:
          `The session was archived, but ${failedChildIds.length} of its child sessions could ` +
          `not be: ${failedChildIds.join(", ")}. Archive again to retry them.`,
        code: OWNED_CHILDREN_NOT_ARCHIVED_CODE,
        failedChildIds,
      },
      502
    );
  }
  return archived;
}
