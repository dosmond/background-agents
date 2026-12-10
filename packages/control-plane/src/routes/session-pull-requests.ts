import { Hono } from "hono";
import { admit } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import { SessionInternalPaths } from "../session/contracts";
import type { Env } from "../types";
import { GITHUB_USER_OR_SERVICE_ROUTE, requireSession } from "./shared";
import { type SessionRouteContext, dispatchSession } from "./session-route";

/**
 * Manual PR sync (design §5.3): forwards to the session DO's internal
 * refresh route, which kicks a background read-through and answers 202
 * immediately. Deliberately no session-index touch — PR changes must never
 * reorder the session list.
 */
export async function handleRefreshPullRequests(
  _request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const sessionId = params.id;

  return ctx.sessionRuntime.fetch(sessionId, SessionInternalPaths.pullRequestsRefresh, {
    method: "POST",
  });
}

/** Live title, size, mergeability and CI checks for each of the session's pull requests. */
export async function handlePullRequestsStatus(
  _request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  return ctx.sessionRuntime.fetch(params.id, SessionInternalPaths.pullRequestsStatus);
}

/**
 * Merge one of the session's pull requests. The DO merges with the asking
 * person's own GitHub token when they have one, so it needs to know who asked.
 */
export async function handleMergePullRequest(
  request: Request,
  _env: Env,
  params: { id: string; artifactId: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { expectedHeadSha?: unknown } | null;
  if (!body || typeof body.expectedHeadSha !== "string") {
    return Response.json({ error: "expectedHeadSha is required" }, { status: 400 });
  }
  return ctx.sessionRuntime.fetch(params.id, SessionInternalPaths.pullRequestMerge, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      artifactId: params.artifactId,
      expectedHeadSha: body.expectedHeadSha,
      userId: ctx.authorization?.userId ?? null,
    }),
  });
}

export const sessionPullRequestRoutes = new Hono<ControlPlaneHonoEnv>();

sessionPullRequestRoutes.get(
  "/sessions/:id/pull-requests/status",
  admit({
    ...GITHUB_USER_OR_SERVICE_ROUTE,
    authorization: requireSession("read"),
  }),
  (c) => dispatchSession(c, handlePullRequestsStatus)
);

sessionPullRequestRoutes.post(
  "/sessions/:id/pull-requests/:artifactId/merge",
  admit({
    ...GITHUB_USER_OR_SERVICE_ROUTE,
    authorization: requireSession("lifecycle"),
  }),
  (c) => dispatchSession(c, handleMergePullRequest)
);

sessionPullRequestRoutes.post(
  "/sessions/:id/pull-requests/refresh",
  admit({
    ...GITHUB_USER_OR_SERVICE_ROUTE,
    authorization: requireSession("lifecycle"),
  }),
  (c) => dispatchSession(c, handleRefreshPullRequests)
);
