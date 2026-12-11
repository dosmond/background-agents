/**
 * A session's subagents: the in-process agents its `task` calls run.
 *
 * Ported from the web app's `packages/web/src/lib/subagents.ts` (`deriveSubagents`). The app does
 * not compile the shared or web packages (see `api-types.ts`), so this is a copy; keep the two in
 * step.
 */
import type { ChildSessionSummary, SubagentEvent, SubagentStatus } from "./api-types";
import { toolItem, type ToolItem } from "./timeline";

/** The `task` tool: the runtime-neutral call that runs a subagent. */
const SUBTASK_ROOT_TOOL = "task";

/** A subagent as the app lists it: one per `task` call. */
export interface SubagentEntry {
  key: string;
  messageId: string;
  taskCallId: string;
  status: SubagentStatus;
  description: string | null;
  subagentType: string | null;
  background: boolean;
  startedAtMs: number;
  durationMs: number | null;
  toolUses: number | null;
  lastToolName: string | null;
}

/** The identity a subagent's reports share; matches the shared `subagentIdentityKey`. */
export function subagentKey(messageId: string, taskCallId: string): string {
  return JSON.stringify([messageId, taskCallId]);
}

type RawEvent = Record<string, unknown>;

function stringField(event: RawEvent | undefined, key: string): string | null {
  const value = event?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function argString(event: RawEvent | undefined, key: string): string | null {
  return stringField(event?.args as RawEvent | undefined, key);
}

function isSubagentReport(event: RawEvent): event is RawEvent & SubagentEvent {
  return (
    event.type === "subagent" &&
    typeof event.messageId === "string" &&
    typeof event.taskCallId === "string"
  );
}

function isTaskCall(event: RawEvent): boolean {
  return (
    event.type === "tool_call" &&
    !event.isSubtask &&
    typeof event.tool === "string" &&
    event.tool.toLowerCase() === SUBTASK_ROOT_TOOL
  );
}

/** A `task` call's own status, for runtimes that send no subagent reports. */
function taskCallStatus(event: RawEvent): SubagentStatus {
  if (event.status === "completed") return "completed";
  if (event.status === "error") return "failed";
  return "running";
}

/**
 * The session's subagents from any mix of its events: running ones first (longest running
 * first), then finished ones (most recent first).
 *
 * Subagent reports carry the live state; when one subagent has several (the snapshot's timeline
 * and the events list can disagree for a moment), the newest wins. A `task` call without reports
 * (a runtime that sends none) falls back to the call's own status. A foreground subagent still
 * marked running once the session stopped working is shown stopped: its runtime ended the turn
 * without reporting it.
 */
export function deriveSubagents(
  events: readonly RawEvent[],
  { working }: { working: boolean }
): SubagentEntry[] {
  const reports = new Map<string, SubagentEvent>();
  const taskCalls = new Map<string, RawEvent>();
  for (const event of events) {
    if (isSubagentReport(event)) {
      const key = subagentKey(event.messageId, event.taskCallId);
      const existing = reports.get(key);
      if (!existing || (event.timestamp ?? 0) >= (existing.timestamp ?? 0)) {
        reports.set(key, event);
      }
    } else if (isTaskCall(event)) {
      taskCalls.set(subagentKey(String(event.messageId), String(event.callId)), event);
    }
  }

  const entries: SubagentEntry[] = [];
  for (const [key, report] of reports) {
    const call = taskCalls.get(key);
    const stale = report.status === "running" && !working && !report.background;
    entries.push({
      key,
      messageId: report.messageId,
      taskCallId: report.taskCallId,
      status: stale ? "stopped" : report.status,
      description: report.description ?? argString(call, "description"),
      subagentType: report.subagentType ?? argString(call, "subagent_type"),
      background: report.background ?? false,
      startedAtMs: report.startedAtMs,
      durationMs: report.durationMs ?? null,
      toolUses: report.toolUses ?? null,
      lastToolName: report.lastToolName ?? null,
    });
  }
  for (const [key, call] of taskCalls) {
    if (reports.has(key)) continue;
    const status = taskCallStatus(call);
    entries.push({
      key,
      messageId: String(call.messageId),
      taskCallId: String(call.callId),
      status: status === "running" && !working ? "stopped" : status,
      description: argString(call, "description"),
      subagentType: argString(call, "subagent_type"),
      background: false,
      startedAtMs: (typeof call.timestamp === "number" ? call.timestamp : 0) * 1000,
      durationMs: null,
      toolUses: null,
      lastToolName: null,
    });
  }

  const running = entries
    .filter((entry) => entry.status === "running")
    .sort((a, b) => a.startedAtMs - b.startedAtMs);
  const finished = entries
    .filter((entry) => entry.status !== "running")
    .sort((a, b) => b.startedAtMs - a.startedAtMs);
  return [...running, ...finished];
}

/** What one subagent did: its tool calls, oldest first, and the `task` call that ran it. */
export interface SubagentFeed {
  tools: ToolItem[];
  /** The `task` call itself; its `output` is the subagent's final result. */
  taskCall: RawEvent | null;
}

/**
 * The feed of the subagent that `taskCallId` ran, from one message's `tool_call` events. Only
 * the subagent's own calls are kept (`isSubtask` with its `taskCallId`); a call reported several
 * times shows its latest state.
 */
export function subagentFeed(events: readonly RawEvent[], taskCallId: string): SubagentFeed {
  const byCall = new Map<string, ToolItem>();
  let taskCall: RawEvent | null = null;
  const ordered = [...events].sort(
    (a, b) =>
      (typeof a.timestamp === "number" ? a.timestamp : 0) -
      (typeof b.timestamp === "number" ? b.timestamp : 0)
  );
  for (const event of ordered) {
    if (event.type !== "tool_call") continue;
    if (!event.isSubtask) {
      if (event.callId === taskCallId) taskCall = event;
      continue;
    }
    if (event.taskCallId !== taskCallId) continue;
    const callId = String(event.callId);
    const previous = byCall.get(callId);
    // Keep the call where it first appeared, so a status update does not reorder the feed.
    byCall.set(callId, {
      ...toolItem(event, previous),
      timestamp: previous?.timestamp ?? toolItem(event).timestamp,
    });
  }
  return { tools: [...byCall.values()], taskCall };
}

/** The subagent's final answer: the output of the `task` call that ran it, once there is one. */
export function subagentResult(feed: SubagentFeed): string | null {
  const output = feed.taskCall?.output;
  return typeof output === "string" && output.trim() ? output.trim() : null;
}

/** "3 subagents · 2 running", counting child sessions too. */
export function subagentSummary(
  subagents: readonly SubagentEntry[],
  children: readonly Pick<ChildSessionSummary, "status">[]
): string {
  const total = subagents.length + children.length;
  const running =
    subagents.filter((entry) => entry.status === "running").length +
    children.filter((child) => child.status === "active").length;
  const noun = total === 1 ? "subagent" : "subagents";
  return running > 0 ? `${total} ${noun} · ${running} running` : `${total} ${noun}`;
}

/** Compact elapsed time: `42s`, `3m 05s`, `1h 02m`. Matches the web app's subagent panel. */
export function formatSubagentElapsed(durationMs: number): string {
  const totalSeconds = Math.max(Math.floor(durationMs / 1000), 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

/** How long a subagent has run: live while running, its reported duration once finished. */
export function subagentElapsedMs(entry: SubagentEntry, nowMs: number): number | null {
  if (entry.status === "running") return Math.max(0, nowMs - entry.startedAtMs);
  return entry.durationMs;
}

export const SUBAGENT_STATUS_LABELS: Record<SubagentStatus, string> = {
  running: "Running",
  completed: "Done",
  failed: "Failed",
  stopped: "Stopped",
};
