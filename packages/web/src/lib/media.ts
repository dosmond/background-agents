export function buildSessionMediaUrl(sessionId: string, artifactId: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/media/${encodeURIComponent(artifactId)}`;
}

/** Redirects to a short-lived link to a file the agent uploaded, which the browser downloads. */
export function buildSessionFileUrl(sessionId: string, artifactId: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(artifactId)}`;
}
