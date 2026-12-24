import { Hono } from "hono";
import type { AccessDenialReason } from "@open-inspect/shared";
import {
  sessionBatchArchiveRequestSchema,
  type SessionBatchArchiveResponse,
} from "@open-inspect/shared/types/session-archive";
import { createLogger } from "../logger";
import { SessionIndexStore } from "../db/session-index";
import { admit } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import { archiveSessionBatch } from "../session/batch-archive";
import { evaluateSessionAdmission, teamsEnforcementMode } from "../authorization/session-admission";
import { parseBody } from "./body";
import type { SessionRuntimeClient } from "../session/runtime-client";
import { archiveOwnedDescendants } from "./session-close-guard";
import { dispatchSession } from "./session-route";
import {
  json,
  requirePermission,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  type UserRouteContext,
} from "./shared";

/** Exhaustive so a new denial reason must choose its public batch-archive reason. */
const SKIPPED_REASON_BY_DENIAL = {
  not_member: "not_member",
  suspended: "missing_permission",
  private: "missing_permission",
  missing_permission: "missing_permission",
  not_owner_or_lead: "missing_permission",
  not_collaborator: "missing_permission",
} as const satisfies Record<
  AccessDenialReason,
  SessionBatchArchiveResponse["skipped"][number]["reason"]
>;

export const sessionBatchArchiveRoutes = new Hono<ControlPlaneHonoEnv>();

sessionBatchArchiveRoutes.post(
  "/sessions/batch-archive",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    authorization: requirePermission("sessions.bulk_archive", { service: "deny" }),
    cacheControl: "private, no-store",
  }),
  (c) =>
    dispatchSession(
      c,
      async (
        request,
        env,
        _params,
        ctx: UserRouteContext & { sessionRuntime: SessionRuntimeClient }
      ) => {
        const body = await parseBody(request, sessionBatchArchiveRequestSchema);
        if (body instanceof Response) return body;
        const log = createLogger("session-batch-archive", {
          trace_id: ctx.trace_id,
          request_id: ctx.request_id,
        });
        try {
          teamsEnforcementMode(ctx, env);
        } catch {
          return json(
            { error: "Authorization unavailable", code: "authorization_unavailable" },
            503
          );
        }
        const eligible: string[] = [];
        const skipped: SessionBatchArchiveResponse["skipped"] = [];
        for (const sessionId of body.sessionIds) {
          const admission = await evaluateSessionAdmission(ctx, env, sessionId, "lifecycle", null);
          if (admission.kind === "not_found") {
            skipped.push({ sessionId, reason: "not_found" });
            continue;
          }
          if (admission.kind === "action_denied") {
            skipped.push({ sessionId, reason: SKIPPED_REASON_BY_DENIAL[admission.reason] });
            continue;
          }
          // A bulk archive has no way to confirm stranding running owned children, so it
          // leaves those sessions for a single archive the person can confirm.
          const running = await new SessionIndexStore(ctx.db).listRunningOwnedDescendants(
            sessionId
          );
          if (running.length > 0) {
            skipped.push({ sessionId, reason: "owned_children_running" });
            continue;
          }
          eligible.push(sessionId);
        }
        const results = await archiveSessionBatch(eligible, ctx.sessionRuntime, log);
        log.info("Session batch archive completed", {
          event: "session.batch_archive",
          user_id: ctx.principal.userId,
          results,
        });
        // Their settled children go with them, after the response: a full batch of parents could
        // outlast the caller's deadline.
        const archivedIds = results.flatMap(({ sessionId, outcome }) =>
          outcome === "archived" || outcome === "already_archived" ? [sessionId] : []
        );
        if (archivedIds.length > 0) {
          ctx.executionCtx.submit(
            async () => {
              for (const id of archivedIds) await archiveOwnedDescendants(ctx, env, id);
            },
            {
              name: "session.batch_archive_children",
              context: { trace_id: ctx.trace_id, request_id: ctx.request_id },
            }
          );
        }
        return json({ results, skipped } satisfies SessionBatchArchiveResponse);
      }
    )
);
