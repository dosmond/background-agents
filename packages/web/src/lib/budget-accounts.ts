import type {
  AccountType,
  ApiAccount,
  ApiInstitution,
  InstitutionStatus,
} from "@open-inspect/budget-advisor/api-types";
import { formatRelative } from "@/lib/budget-format";

/** What one account of each type is called. */
export const ACCOUNT_TYPE_NAMES: Record<AccountType, string> = {
  depository: "Cash",
  investment: "Investment",
  other: "Other",
  credit: "Credit card",
  loan: "Loan",
};

/** Credit and loan balances are money owed. */
export function isOwed(account: ApiAccount): boolean {
  return account.type === "credit" || account.type === "loan";
}

/** The balance as the owner sees it: what is owed is negative. Null before the first sync. */
export function signedBalanceCents(account: ApiAccount): number | null {
  if (account.currentBalanceCents === null) return null;
  return isOwed(account) ? -account.currentBalanceCents : account.currentBalanceCents;
}

export interface AccountTotals {
  ownCents: number;
  oweCents: number;
  netWorthCents: number;
  /** Accounts counted: those in totals with a balance. */
  count: number;
}

/** What the accounts in totals add up to. */
export function accountTotals(institutions: readonly ApiInstitution[]): AccountTotals {
  let ownCents = 0;
  let oweCents = 0;
  let count = 0;
  for (const account of institutions.flatMap((institution) => institution.accounts)) {
    const balance = signedBalanceCents(account);
    if (account.isHidden || balance === null) continue;
    count += 1;
    if (isOwed(account)) oweCents -= balance;
    else ownCents += balance;
  }
  return { ownCents, oweCents, netWorthCents: ownCents - oweCents, count };
}

export interface StatusBadge {
  label: string;
  tone: "warning" | "destructive" | "muted";
}

const STATUS_BADGES: Record<Exclude<InstitutionStatus, "ok">, StatusBadge> = {
  needs_repair: { label: "Sign-in needed", tone: "warning" },
  error: { label: "Sync failing", tone: "destructive" },
  disconnected: { label: "Disconnected", tone: "muted" },
};

/** The badge beside an institution's name; none while it is working. */
export function statusBadge(institution: ApiInstitution): StatusBadge | null {
  if (institution.status === "ok") {
    return institution.isStale ? { label: "Not syncing", tone: "warning" } : null;
  }
  return STATUS_BADGES[institution.status];
}

/** The line under an institution's name: when it last synced, and what that means. */
export function syncLine(institution: ApiInstitution, now: Date): string {
  if (institution.status === "disconnected") {
    return "No longer syncing. Its history stays in Budget.";
  }
  const last = institution.lastSyncedAt
    ? `Last synced ${formatRelative(institution.lastSyncedAt, now)}.`
    : "First sync in progress.";
  switch (institution.status) {
    case "needs_repair":
      return `${last} New transactions will not arrive until you sign in again.`;
    case "error":
      return `${last} The latest sync failed${
        institution.lastRun?.errorCode ? ` (${institution.lastRun.errorCode})` : ""
      }; Budget will try again.`;
    default:
      return last;
  }
}

/** Lower comes first: what needs the owner, then what works, then what is gone. */
const STATUS_ORDER: Record<InstitutionStatus, number> = {
  needs_repair: 0,
  error: 1,
  ok: 2,
  disconnected: 3,
};

/** Institutions in the order the page lists them, keeping the server's order within each status. */
export function institutionsInOrder(institutions: readonly ApiInstitution[]): ApiInstitution[] {
  return [...institutions].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
}
