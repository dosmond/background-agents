import type { LinkKind } from "@open-inspect/budget-advisor/api-types";

/** A Plaid Link session in progress: a new connection, or the repair of an existing one. */
export interface PendingLink {
  linkToken: string;
  target: { kind: LinkKind } | { institutionId: string };
}

const STORAGE_KEY = "budget.pending-link";

// Kept in sessionStorage because a bank's OAuth sign-in navigates away from the app and back, and
// Link must resume with the same token. It is cleared when the session ends either way.
export function savePendingLink(pending: PendingLink): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
}

export function loadPendingLink(): PendingLink | null {
  const stored = sessionStorage.getItem(STORAGE_KEY);
  if (!stored) return null;
  try {
    const value = JSON.parse(stored) as Partial<PendingLink>;
    if (typeof value.linkToken !== "string" || typeof value.target !== "object" || !value.target) {
      return null;
    }
    return value as PendingLink;
  } catch {
    return null;
  }
}

export function clearPendingLink(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export interface LinkFinisher {
  syncInstitution: (id: string) => Promise<unknown>;
  exchangePublicToken: (body: {
    publicToken: string;
    institutionName: string | null;
  }) => Promise<unknown>;
}

/**
 * Finishes a Link session on the server. A new connection exchanges its public token. A repair has
 * nothing to exchange: it asks for a sync, and a sync that succeeds clears the repair state.
 */
export async function finishLink(
  pending: PendingLink,
  publicToken: string | null,
  institutionName: string | null,
  actions: LinkFinisher
): Promise<void> {
  if ("institutionId" in pending.target) {
    await actions.syncInstitution(pending.target.institutionId);
    return;
  }
  if (!publicToken) throw new Error("Plaid did not return a token for the new connection.");
  await actions.exchangePublicToken({ publicToken, institutionName });
}
