import type { HarnessId } from "@open-inspect/shared/harnesses";
import type { PermissionId } from "@open-inspect/shared/rbac";
import type { SpawnSource } from "@open-inspect/shared/types/sessions";

/** Harnesses a local runner can start: their CLIs install per user, without the image's paths. */
const LOCAL_HARNESSES: ReadonlySet<HarnessId> = new Set(["claude", "opencode"]);

/**
 * Any one of these lets a person start a session on their own computer. `sessions.local_start`
 * does only that, so it is what the phone and command-line sign-ins hold. `sessions.sandbox_access`
 * also lets its holder check in as the computer and receive sessions' environments.
 */
const LOCAL_START_PERMISSIONS: readonly PermissionId[] = [
  "sessions.local_start",
  "sessions.sandbox_access",
];

export const LOCAL_START_NOT_ALLOWED_CODE = "local_start_not_allowed";

export interface LocalSandboxRequest {
  spawnSource: SpawnSource | undefined;
  /** The canonical owner; a local sandbox runs on this person's computer. */
  ownerUserId: string | null;
  harness: HarnessId | undefined;
  /**
   * The creator's effective permissions; see LOCAL_START_PERMISSIONS. A local sandbox's agent runs
   * as the owner's account outside any sandbox, so no one else may prompt it: see
   * `LocalSessionPromptRefusedError` in session/message-queue.ts.
   */
  permissions: readonly PermissionId[];
}

export interface LocalSandboxRefusal {
  status: 400 | 403;
  message: string;
  code?: typeof LOCAL_START_NOT_ALLOWED_CODE;
}

/**
 * Why a session may not be started on its owner's computer, or null when it may. Only a person's
 * own interactive session qualifies: bots and automations have no one at the computer to watch
 * them, and an unresolved owner has no computer to run on. A child session is not started this
 * way; see `localChildRefusal`.
 */
export function localSandboxRefusal(request: LocalSandboxRequest): LocalSandboxRefusal | null {
  if (!LOCAL_START_PERMISSIONS.some((permission) => request.permissions.includes(permission))) {
    return {
      status: 403,
      message: "You do not have permission to start sessions on your computer",
      code: LOCAL_START_NOT_ALLOWED_CODE,
    };
  }
  if (request.spawnSource !== undefined && request.spawnSource !== "user") {
    return { status: 400, message: "Only sessions you start yourself can run on your computer" };
  }
  if (!request.ownerUserId) {
    return { status: 400, message: "A session on your computer needs a signed-in owner" };
  }
  if (request.harness !== undefined && !LOCAL_HARNESSES.has(request.harness)) {
    return {
      status: 400,
      message: `The ${request.harness} agent cannot run on your computer yet`,
    };
  }
  return null;
}

/**
 * Why a session on its owner's computer may not spawn a child there, or null when it may. The
 * child runs where its parent does, under the start the owner was already admitted for, so only
 * the parent's own agent may ask, and only for the same owner: anyone else would be choosing what
 * runs on that person's computer.
 */
export function localChildRefusal(request: {
  /** Whether the caller is the parent session's own sandbox. */
  fromParentSandbox: boolean;
  parentOwnerUserId: string | null;
  childOwnerUserId: string | null;
}): string | null {
  if (!request.fromParentSandbox) {
    return "Only the session's own agent can start child sessions on its owner's computer";
  }
  if (!request.parentOwnerUserId || request.childOwnerUserId !== request.parentOwnerUserId) {
    return "Only the owner of a session on their computer can start child sessions from it";
  }
  return null;
}
