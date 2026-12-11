"use client";

import Link from "next/link";
import { useState } from "react";
import type { ChildResultOrigin } from "@open-inspect/shared/types/child-results";
import { cn } from "@/lib/utils";

const OUTCOME_LABELS: Record<ChildResultOrigin["outcome"], { text: string; className: string }> = {
  completed: { text: "Finished", className: "text-success" },
  failed: { text: "Failed", className: "text-destructive" },
  stopped: { text: "Stopped", className: "text-warning" },
};

/**
 * A child session's result, queued into its parent automatically. It reads as a compact "Result
 * from <child>" row; the full message the agent received opens on demand.
 */
export function ChildResultMessage({
  origin,
  content,
}: {
  origin: ChildResultOrigin;
  content: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const outcome = OUTCOME_LABELS[origin.outcome];
  const childName = origin.childTitle || origin.childSessionId;
  const bodyId = `child-result-${origin.terminalMessageId}`;

  return (
    <div className="flex w-full min-w-0 max-w-[min(100%,36rem)] flex-col rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((value) => !value)}
          className="flex min-w-0 items-center gap-1.5 text-left font-medium text-foreground hover:underline"
        >
          <span aria-hidden className="text-muted-foreground">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="truncate">Result from {childName}</span>
        </button>
        <span className={cn("text-xs font-medium", outcome.className)}>{outcome.text}</span>
        {origin.personPrompted && (
          <span className="text-xs text-muted-foreground">A person also prompted it</span>
        )}
        <Link
          href={`/session/${encodeURIComponent(origin.childSessionId)}`}
          className="text-xs text-accent hover:underline"
        >
          Open child
        </Link>
      </div>
      {expanded && (
        <pre
          id={bodyId}
          tabIndex={0}
          className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap border-t border-border pt-2 font-sans text-sm leading-6 text-foreground wrap-anywhere focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {content}
        </pre>
      )}
    </div>
  );
}
