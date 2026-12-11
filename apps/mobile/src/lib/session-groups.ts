import type { SessionListItem } from "./api-types";

export type SessionGroupId = "needs-you" | "working" | "today" | "earlier";

export interface SessionGroup {
  id: SessionGroupId;
  title: string;
  data: SessionListItem[];
}

const GROUP_TITLES: Record<SessionGroupId, string> = {
  "needs-you": "Needs you",
  working: "Working",
  today: "Today",
  earlier: "Earlier",
};

/** Whether a session asks for the person's attention: it failed, or finished unread. */
export function needsAttention(session: SessionListItem): boolean {
  if (session.status === "active") return false;
  return session.status === "failed" || Boolean(session.readState?.unread);
}

/** The local start of the day `nowMs` falls on. */
function startOfDay(nowMs: number): number {
  const date = new Date(nowMs);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * The session list's sections, in order: what needs you (failed, or finished and unread), what's
 * running, then the rest split into today and earlier. Each section is newest first; empty
 * sections are left out.
 */
export function groupSessions(
  sessions: readonly SessionListItem[],
  nowMs = Date.now()
): SessionGroup[] {
  const buckets: Record<SessionGroupId, SessionListItem[]> = {
    "needs-you": [],
    working: [],
    today: [],
    earlier: [],
  };
  const today = startOfDay(nowMs);
  for (const session of sessions) {
    if (session.status === "active") buckets.working.push(session);
    else if (needsAttention(session)) buckets["needs-you"].push(session);
    else if (session.updatedAt >= today) buckets.today.push(session);
    else buckets.earlier.push(session);
  }
  const byUpdated = (a: SessionListItem, b: SessionListItem) => b.updatedAt - a.updatedAt;
  return (Object.keys(buckets) as SessionGroupId[])
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({ id, title: GROUP_TITLES[id], data: buckets[id].sort(byUpdated) }));
}

export type PullRequestState = "open" | "draft" | "merged" | "closed";

/**
 * The state of a session's pull request worth showing in one word, from the list's PR summary:
 * an open PR wins over a draft, which wins over a merged one. Null when it has none.
 */
export function pullRequestState(session: SessionListItem): PullRequestState | null {
  const summary = session.pullRequestSummary;
  if (!summary) return session.prCount ? "open" : null;
  if (summary.open) return "open";
  if (summary.draft) return "draft";
  if (summary.merged) return "merged";
  if (summary.closed) return "closed";
  return null;
}
