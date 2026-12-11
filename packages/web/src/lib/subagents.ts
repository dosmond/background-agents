import {
  subagentIdentityKey,
  type SubagentEvent,
  type SubagentStatus,
} from "@open-inspect/shared/types/sandbox-events";
import { isSubtaskRootTool } from "@/lib/tool-formatters";
import type { ToolCallEvent } from "@/lib/timeline-items";
import type { SandboxEvent } from "@/types/session";

/** A subagent as the panel lists it: one per `task` call. */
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

function stringArg(event: ToolCallEvent | undefined, key: string): string | null {
  const value = event?.args?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** A `task` call's own status, for runtimes that send no subagent reports. */
function taskCallStatus(event: ToolCallEvent): SubagentStatus {
  if (event.status === "completed") return "completed";
  if (event.status === "error") return "failed";
  return "running";
}

/**
 * The session's subagents: running ones first (longest running first), then
 * finished ones (most recent first).
 *
 * Subagent reports carry the live state; a `task` call without reports (a
 * runtime that sends none) falls back to the call's own status. A foreground
 * subagent still marked running once the session stopped working is shown
 * stopped: its runtime ended the turn without reporting it.
 */
export function deriveSubagents(
  events: readonly SandboxEvent[],
  { isProcessing }: { isProcessing: boolean }
): SubagentEntry[] {
  const reports = new Map<string, SubagentEvent>();
  const taskCalls = new Map<string, ToolCallEvent>();
  for (const event of events) {
    if (event.type === "subagent") {
      reports.set(subagentIdentityKey(event), event);
    } else if (event.type === "tool_call" && !event.isSubtask && isSubtaskRootTool(event.tool)) {
      taskCalls.set(
        subagentIdentityKey({ messageId: event.messageId, taskCallId: event.callId }),
        event
      );
    }
  }

  const entries: SubagentEntry[] = [];
  for (const [key, report] of reports) {
    const call = taskCalls.get(key);
    const stale = report.status === "running" && !isProcessing && !report.background;
    entries.push({
      key,
      messageId: report.messageId,
      taskCallId: report.taskCallId,
      status: stale ? "stopped" : report.status,
      description: report.description ?? stringArg(call, "description"),
      subagentType: report.subagentType ?? stringArg(call, "subagent_type"),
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
      messageId: call.messageId,
      taskCallId: call.callId,
      status: status === "running" && !isProcessing ? "stopped" : status,
      description: stringArg(call, "description"),
      subagentType: stringArg(call, "subagent_type"),
      background: false,
      startedAtMs: call.timestamp * 1000,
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

/** Compact elapsed time: `42s`, `3m 05s`, `1h 02m`. */
export function formatSubagentElapsed(durationMs: number): string {
  const totalSeconds = Math.max(Math.floor(durationMs / 1000), 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}
