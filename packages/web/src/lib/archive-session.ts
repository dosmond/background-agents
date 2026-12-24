import { toast } from "sonner";
import {
  OWNED_CHILDREN_RUNNING_CODE,
  ownedChildrenRunningResponseSchema,
  type OwnedChildrenRunningResponse,
} from "@open-inspect/shared/types/session-api";
import { browserApiFetch } from "@/lib/browser-api-fetch";
import { sessionActionErrorMessage } from "./session-action-error";

const LISTED_RUNNING_CHILDREN = 5;

/** The question asked before archiving strands child sessions still working for this one. */
export function strandedChildrenConfirmation(
  runningChildren: OwnedChildrenRunningResponse["runningChildren"]
): string {
  const names = runningChildren
    .slice(0, LISTED_RUNNING_CHILDREN)
    .map(({ id, title }) => `• ${title || id}`);
  const more = runningChildren.length - names.length;
  if (more > 0) names.push(`• and ${more} more`);
  return [
    `${runningChildren.length} child session(s) working for this session are still running:`,
    ...names,
    "",
    "Archive anyway? They will be stopped and archived too.",
  ].join("\n");
}

async function runningChildrenRefusal(
  response: Response
): Promise<OwnedChildrenRunningResponse | null> {
  if (response.status !== 409) return null;
  const parsed = ownedChildrenRunningResponseSchema.safeParse(
    await response
      .clone()
      .json()
      .catch(() => null)
  );
  return parsed.success && parsed.data.code === OWNED_CHILDREN_RUNNING_CODE ? parsed.data : null;
}

function postArchive(sessionId: string, force: boolean) {
  return browserApiFetch(`/api/sessions/${sessionId}/archive`, {
    method: "POST",
    ...(force
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force }) }
      : {}),
  });
}

/**
 * Archives a session via the API. When child sessions working for it are still running, the
 * person confirms before they are stopped and archived along with it.
 *
 * Returns `true` when the request succeeds. Callers are responsible for
 * updating any client-side caches or navigation state.
 */
export async function archiveSession(
  sessionId: string,
  confirm: (message: string) => boolean = (message) => window.confirm(message)
): Promise<boolean> {
  try {
    let response = await postArchive(sessionId, false);
    const refusal = await runningChildrenRefusal(response);
    if (refusal) {
      if (!confirm(strandedChildrenConfirmation(refusal.runningChildren))) return false;
      response = await postArchive(sessionId, true);
    }
    if (!response.ok) {
      toast.error(await sessionActionErrorMessage(response, "Failed to archive session"));
      return false;
    }

    return true;
  } catch {
    toast.error("Failed to archive session");
    return false;
  }
}

/**
 * Restores an archived session via the API, reporting failure in a toast.
 *
 * Returns `true` when the request succeeds. Callers are responsible for
 * updating any client-side caches or navigation state.
 */
export async function unarchiveSession(sessionId: string): Promise<boolean> {
  try {
    const response = await browserApiFetch(`/api/sessions/${sessionId}/unarchive`, {
      method: "POST",
    });
    if (!response.ok) {
      toast.error(await sessionActionErrorMessage(response, "Failed to unarchive session"));
      return false;
    }
    return true;
  } catch {
    toast.error("Failed to unarchive session");
    return false;
  }
}
