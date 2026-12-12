"use client";

import { PullRequestCard, useSessionPullRequests } from "@/components/pull-request-card";
import { CollapsibleSection } from "./collapsible-section";

/**
 * The session's pull requests in the details sidebar, so their cards don't
 * crowd the conversation on wide screens. Renders nothing until there is one.
 */
export function PullRequestsSection({
  sessionId,
  artifacts,
  canMerge,
}: {
  sessionId: string;
  artifacts: ReadonlyArray<{ id: string; type: string; metadata?: unknown }>;
  canMerge: boolean;
}) {
  const { pullRequests, refresh } = useSessionPullRequests(sessionId, artifacts);
  if (pullRequests.length === 0) return null;
  return (
    <CollapsibleSection title={`Pull requests (${pullRequests.length})`}>
      <div className="space-y-2">
        {pullRequests.map((pr) => (
          <PullRequestCard
            key={pr.artifactId}
            sessionId={sessionId}
            pr={pr}
            canMerge={canMerge}
            onChanged={refresh}
            compact
          />
        ))}
      </div>
    </CollapsibleSection>
  );
}
