"use client";

import { useMemo } from "react";
import type { SubagentStatus } from "@open-inspect/shared/types/sandbox-events";
import { Badge } from "@/components/ui/badge";
import { useNow } from "@/hooks/use-now";
import { deriveSubagents, formatSubagentElapsed, type SubagentEntry } from "@/lib/subagents";
import type { SandboxEvent } from "@/types/session";

const ELAPSED_REFRESH_INTERVAL_MS = 1_000;

export interface SubagentRevealTarget {
  messageId: string;
  taskCallId: string;
}

const STATUS_BADGE = {
  completed: { variant: "pr-merged", label: "done" },
  failed: { variant: "pr-closed", label: "failed" },
  stopped: { variant: "default", label: "stopped" },
} as const satisfies Record<Exclude<SubagentStatus, "running">, unknown>;

function SubagentRow({
  entry,
  now,
  onReveal,
}: {
  entry: SubagentEntry;
  now: number;
  onReveal?: (target: SubagentRevealTarget) => void;
}) {
  const isRunning = entry.status === "running";
  const title = entry.description ?? entry.subagentType ?? "Subagent";
  const detail = isRunning
    ? [
        entry.toolUses !== null
          ? `${entry.toolUses} ${entry.toolUses === 1 ? "tool" : "tools"}`
          : null,
        entry.lastToolName,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const elapsed = isRunning
    ? formatSubagentElapsed(now - entry.startedAtMs)
    : entry.durationMs !== null
      ? formatSubagentElapsed(entry.durationMs)
      : null;

  return (
    <li>
      <button
        type="button"
        onClick={() => onReveal?.({ messageId: entry.messageId, taskCallId: entry.taskCallId })}
        disabled={!onReveal}
        className="block w-full rounded p-2 text-left transition-colors hover:bg-muted disabled:hover:bg-transparent"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {isRunning && (
              <span
                aria-hidden="true"
                data-testid="subagent-live-indicator"
                className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent"
              />
            )}
            <span className="truncate text-sm">{title}</span>
          </div>
          {entry.status === "running" ? (
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
              {elapsed}
            </span>
          ) : (
            <Badge variant={STATUS_BADGE[entry.status].variant} className="shrink-0">
              {STATUS_BADGE[entry.status].label}
            </Badge>
          )}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {entry.subagentType && entry.description && (
            <span className="shrink-0">{entry.subagentType}</span>
          )}
          {entry.background && <span className="shrink-0">background</span>}
          {detail && <span className="truncate">{detail}</span>}
          {!isRunning && elapsed && <span className="shrink-0 tabular-nums">{elapsed}</span>}
        </div>
      </button>
    </li>
  );
}

/**
 * The session's in-process subagents (`task` calls), running ones first with
 * a live elapsed time. Choosing one reveals its task group in the timeline.
 * Subagents that run as their own sessions are listed under Child sessions.
 */
export function SubagentsSection({
  events,
  isProcessing,
  onReveal,
}: {
  events: SandboxEvent[];
  isProcessing: boolean;
  onReveal?: (target: SubagentRevealTarget) => void;
}) {
  const subagents = useMemo(
    () => deriveSubagents(events, { isProcessing }),
    [events, isProcessing]
  );
  const running = subagents.filter((entry) => entry.status === "running").length;

  if (subagents.length === 0) return null;
  return (
    <section aria-labelledby="subagents-heading">
      <div className="flex items-center justify-between gap-2">
        <h3 id="subagents-heading" className="text-sm font-semibold">
          Subagents
        </h3>
        <span className="text-xs tabular-nums text-muted-foreground">
          {running > 0 ? `${running} running` : `${subagents.length} finished`}
        </span>
      </div>
      {running > 0 ? (
        <TickingSubagentList subagents={subagents} onReveal={onReveal} />
      ) : (
        <SubagentList subagents={subagents} now={0} onReveal={onReveal} />
      )}
    </section>
  );
}

/** Ticks only while something runs, so an idle panel never re-renders. */
function TickingSubagentList(props: {
  subagents: SubagentEntry[];
  onReveal?: (target: SubagentRevealTarget) => void;
}) {
  const now = useNow(ELAPSED_REFRESH_INTERVAL_MS);
  return <SubagentList {...props} now={now} />;
}

function SubagentList({
  subagents,
  now,
  onReveal,
}: {
  subagents: SubagentEntry[];
  now: number;
  onReveal?: (target: SubagentRevealTarget) => void;
}) {
  return (
    <ul className="mt-2 space-y-1">
      {subagents.map((entry) => (
        <SubagentRow key={entry.key} entry={entry} now={now} onReveal={onReveal} />
      ))}
    </ul>
  );
}
