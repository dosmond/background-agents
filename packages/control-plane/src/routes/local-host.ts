/**
 * The desktop app's check-in for running sessions on its owner's computer (sandbox/local).
 *
 * The control plane cannot open a connection to the computer, so the app calls this every few
 * seconds with a personal access token: the call marks the computer online and hands it the launch
 * and stop requests queued for its owner. A request is delivered at most once. Everything is keyed
 * by the caller's own user id, so a computer only ever receives its owner's sessions.
 */

import { Hono } from "hono";
import { z } from "zod";
import {
  CLOSED_SESSIONS_MAX_IDS,
  LocalSandboxHostStore,
  type LocalSandboxCommand,
} from "../sandbox/local/host-store";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import type { Env } from "../types";
import { parseBody } from "./body";
import {
  json,
  requirePermission,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  type UserRouteContext,
} from "./shared";

const checkInSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  runnerVersion: z.string().trim().min(1).max(64),
});

async function handleCheckIn(
  request: Request,
  _env: Env,
  _params: object,
  // A signed-in person or their access token; either way the computer belongs to principal.userId.
  ctx: Pick<UserRouteContext, "db"> & { principal: { userId: string } }
): Promise<Response> {
  const parsed = await parseBody(request, checkInSchema);
  if (parsed instanceof Response) return parsed;
  const commands = await new LocalSandboxHostStore(ctx.db).checkIn(ctx.principal.userId, parsed);
  const origin = new URL(request.url).origin;
  return json({ commands: commands.map((command) => onCallerOrigin(command, origin)) });
}

const closedSessionsSchema = z.strictObject({
  sessionIds: z.array(z.string().min(1).max(128)).max(CLOSED_SESSIONS_MAX_IDS),
});

/**
 * Which of the sessions the computer keeps folders for are closed, so it can remove their
 * checkouts: archiving a session that is not running sends the computer nothing.
 */
async function handleClosedSessions(
  request: Request,
  _env: Env,
  _params: object,
  ctx: Pick<UserRouteContext, "db"> & { principal: { userId: string } }
): Promise<Response> {
  const parsed = await parseBody(request, closedSessionsSchema);
  if (parsed instanceof Response) return parsed;
  const closed = await new LocalSandboxHostStore(ctx.db).closedSessions(
    ctx.principal.userId,
    parsed.sessionIds
  );
  return json({ closed });
}

/**
 * Point a launch's bootstrap URL at the address the computer reached us on. The control plane
 * answers on more than one (workers.dev and a custom domain), and the computer only redeems a
 * bootstrap token at the control plane it talks to, so a URL built on the other one is refused.
 */
export function onCallerOrigin(command: LocalSandboxCommand, origin: string): LocalSandboxCommand {
  if (command.kind !== "launch") return command;
  try {
    const url = new URL(command.bootstrapUrl);
    return { ...command, bootstrapUrl: `${origin}${url.pathname}` };
  } catch {
    return command;
  }
}

/** Whether the caller's computer is ready to run a session, for offering that choice. */
async function handleStatus(
  _request: Request,
  _env: Env,
  _params: object,
  ctx: Pick<UserRouteContext, "db"> & { principal: { userId: string } }
): Promise<Response> {
  return json({ online: await new LocalSandboxHostStore(ctx.db).isOnline(ctx.principal.userId) });
}

export const localHostRoutes = new Hono<ControlPlaneHonoEnv>();

localHostRoutes.get(
  "/local-host/status",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    authorization: requirePermission("sessions.create", { service: "deny" }),
    personalAccessTokens: "accept",
    cacheControl: "private, no-store",
  }),
  (c) => dispatch(c, handleStatus)
);

localHostRoutes.post(
  "/local-host/check-in",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    // Receiving a launch hands the computer the session's environment, which sandbox access
    // already exposes through a cloud sandbox's terminal. The computer polls this every few
    // seconds, so an allowed check-in is not audited (a denial still is); each launch it collects
    // was audited when the session that queued it was created.
    authorization: requirePermission("sessions.sandbox_access", {
      service: "deny",
      auditAllowed: false,
    }),
    personalAccessTokens: "accept",
    cacheControl: "private, no-store",
  }),
  (c) => dispatch(c, handleCheckIn)
);

localHostRoutes.post(
  "/local-host/closed-sessions",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    // The computer's own token, as for check-in; it asks periodically, so an allowed call is not
    // audited. It learns only which of its owner's sessions are closed.
    authorization: requirePermission("sessions.sandbox_access", {
      service: "deny",
      auditAllowed: false,
    }),
    personalAccessTokens: "accept",
    cacheControl: "private, no-store",
  }),
  (c) => dispatch(c, handleClosedSessions)
);
