/**
 * Whose access a sandbox acts with when it reaches another session: the person whose prompt its
 * session is running. A sandbox token names only its own session, so anything beyond that
 * session is checked against that person's current permissions and memberships.
 */
import { checkSessionAccess, type SessionAction, type SessionViewer } from "@open-inspect/shared";
import { AuthorizationError, AuthorizationService } from "../authorization/service";
import type { SessionEntry } from "../db/session-index";
import { SessionCollaboratorStore } from "../db/session-collaborators";
import { TeamMembershipStore } from "../db/team-memberships";
import { activePromptAuthorSchema, type ActivePromptAuthor } from "../session/active-prompt-author";
import { SessionInternalPaths } from "../session/contracts";
import type { SessionRouteContext } from "./session-route";

/** The active prompt's author in `sessionId`, or null when nothing is running there. */
export async function readActivePromptAuthor(
  ctx: SessionRouteContext,
  sessionId: string
): Promise<ActivePromptAuthor | null> {
  const response = await ctx.sessionRuntime.fetch(
    sessionId,
    SessionInternalPaths.activePromptAuthor
  );
  if (!response.ok) return null;
  const parsed = activePromptAuthorSchema.safeParse(await response.json());
  return parsed.success ? parsed.data : null;
}

/** The workspace user `userId` as a session viewer, or null when they have no authorization. */
export async function userViewer(
  ctx: SessionRouteContext,
  userId: string
): Promise<SessionViewer | null> {
  let authorization;
  try {
    authorization = await new AuthorizationService(ctx.db).getEffectiveAuthorization(userId);
  } catch (cause) {
    if (cause instanceof AuthorizationError) return null;
    throw cause;
  }
  return {
    kind: "user",
    userId,
    roleKey: authorization.role.key,
    permissions: authorization.permissions,
    suspended: authorization.suspendedAt !== null,
    memberships: await new TeamMembershipStore(ctx.db).listForUser(userId),
  };
}

/** Whether `viewer` may take `action` on the indexed session `target`. */
export async function viewerMayAccessSession(
  ctx: SessionRouteContext,
  viewer: SessionViewer,
  target: SessionEntry,
  action: SessionAction
): Promise<boolean> {
  if (viewer.kind !== "user") return false;
  const collaboratorIds = await new SessionCollaboratorStore(ctx.db).listUserIds(target.id);
  if (
    target.visibility === "private" &&
    target.userId !== viewer.userId &&
    !collaboratorIds.includes(viewer.userId)
  )
    return false;
  return checkSessionAccess(
    viewer,
    {
      id: target.id,
      ownerUserId: target.userId ?? null,
      ownerTeamId: target.ownerTeamId,
      visibility: target.visibility,
      collaboratorIds,
    },
    action
  ).allowed;
}
