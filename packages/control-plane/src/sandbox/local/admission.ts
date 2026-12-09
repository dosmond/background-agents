import type { HarnessId } from "@open-inspect/shared/harnesses";
import type { SpawnSource } from "@open-inspect/shared/types/sessions";

/** Harnesses a local runner can start: their CLIs install per user, without the image's paths. */
const LOCAL_HARNESSES: ReadonlySet<HarnessId> = new Set(["claude", "opencode"]);

export interface LocalSandboxRequest {
  spawnSource: SpawnSource | undefined;
  /** The canonical owner; a local sandbox runs on this person's computer. */
  ownerUserId: string | null;
  harness: HarnessId | undefined;
  /**
   * Whether the creator holds `sessions.sandbox_access`. A local sandbox hands its environment,
   * secrets included, to the owner's computer, which that permission already exposes through a
   * cloud sandbox's terminal; so it is the gate for the owner. Its agent also runs as the owner's
   * account outside any sandbox, so no one else may prompt it: see
   * `LocalSessionPromptRefusedError` in session/message-queue.ts.
   */
  canAccessSandboxes: boolean;
}

export interface LocalSandboxRefusal {
  status: 400 | 403;
  message: string;
}

/**
 * Why a session may not run on its owner's computer, or null when it may. Only a person's own
 * interactive session qualifies: bots, automations and child sessions have no one at the computer
 * to watch them, and an unresolved owner has no computer to run on.
 */
export function localSandboxRefusal(request: LocalSandboxRequest): LocalSandboxRefusal | null {
  if (!request.canAccessSandboxes) {
    return {
      status: 403,
      message: "Running a session on your computer requires sandbox access",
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
