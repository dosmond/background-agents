/** The fields of a session list item (GET /api/sessions) the desktop app reads. */
export interface SessionSummary {
  id: string;
  title: string | null;
  repoOwner: string | null;
  repoName: string | null;
  status: string;
  parentSessionId: string | null;
  updatedAt: number;
}

export interface SessionTransition {
  session: SessionSummary;
  kind: "completed" | "failed";
}

/** A session is "working" while the control plane reports it active. */
export function isWorking(session: SessionSummary): boolean {
  return session.status === "active";
}

export function displayTitle(session: SessionSummary): string {
  const title = session.title?.trim();
  if (title) return title;
  return session.repoName ? `Untitled in ${session.repoName}` : "Untitled session";
}

/**
 * Sessions that finished since the previous poll: they were working then and are now completed or
 * failed. The first poll (no previous statuses) reports nothing, so opening the app does not replay
 * old completions. Child sessions are left out; their parent's result is what a person waits for.
 */
export function finishedSince(
  previous: ReadonlyMap<string, string> | null,
  current: readonly SessionSummary[]
): SessionTransition[] {
  if (previous === null) return [];
  const transitions: SessionTransition[] = [];
  for (const session of current) {
    if (session.parentSessionId) continue;
    if (previous.get(session.id) !== "active") continue;
    if (session.status === "completed") transitions.push({ session, kind: "completed" });
    else if (session.status === "failed") transitions.push({ session, kind: "failed" });
  }
  return transitions;
}

export function statusMap(sessions: readonly SessionSummary[]): Map<string, string> {
  return new Map(sessions.map((session) => [session.id, session.status]));
}

/** Parse what the web app returned, keeping only well-formed items. */
export function parseSessionList(body: unknown): SessionSummary[] {
  if (typeof body !== "object" || body === null) return [];
  const sessions = (body as { sessions?: unknown }).sessions;
  if (!Array.isArray(sessions)) return [];
  return sessions.filter(
    (item): item is SessionSummary =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as SessionSummary).id === "string" &&
      typeof (item as SessionSummary).status === "string"
  );
}

/** Normalize a typed server address into an origin: `agents.example.com` → `https://agents.example.com`. */
export function normalizeOrigin(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withScheme).origin;
}

/** Whether a navigation stays inside the app window: the deployment itself, or a sign-in provider. */
export function staysInApp(target: string, origin: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.origin === origin) return true;
  // Sign-in hops through the identity provider and back; keep those in the window so the session
  // cookie lands in this app.
  return ["github.com", "accounts.google.com"].includes(url.hostname);
}

/**
 * Whether a navigation that leaves the app is an OAuth authorization that redirects back to it, such
 * as connecting a personal MCP account. Those must finish in this app's cookie jar: the callback
 * only completes for the sign-in that started it, so the default browser can't finish it.
 */
export function returnsToApp(target: string, origin: string): boolean {
  try {
    const redirect = new URL(target).searchParams.get("redirect_uri");
    return redirect !== null && new URL(redirect).origin === origin;
  } catch {
    return false;
  }
}
