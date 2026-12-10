import type { SandboxEvent, TimelineEnvelope } from "./api-types";

/** One row the session screen renders. Built from the raw event timeline. */
export type TimelineItem =
  | { kind: "user"; key: string; content: string; author?: string; timestamp: number }
  | { kind: "assistant"; key: string; text: string; timestamp: number }
  | {
      kind: "tool";
      key: string;
      tool: string;
      summary: string;
      status: "running" | "done" | "error";
      output?: string;
      timestamp: number;
    }
  | { kind: "error"; key: string; message: string; timestamp: number }
  | {
      kind: "media";
      key: string;
      artifactId: string;
      mediaType: "screenshot" | "video";
      caption: string;
      timestamp: number;
    }
  | {
      kind: "notice";
      key: string;
      message: string;
      tone: "info" | "success" | "warning";
      timestamp: number;
    };

const SUMMARY_ARG_KEYS = [
  "description",
  "command",
  "filePath",
  "file_path",
  "path",
  "pattern",
  "url",
  "query",
  "prompt",
];

/** A one-line description of a tool call, e.g. `npm test` or `src/app.ts`. */
export function summarizeToolArgs(args: Record<string, unknown>): string {
  for (const key of SUMMARY_ARG_KEYS) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim().split("\n")[0];
  }
  for (const value of Object.values(args)) {
    if (typeof value === "string" && value.trim()) return value.trim().split("\n")[0];
  }
  return "";
}

function toolStatus(status: string | undefined): "running" | "done" | "error" {
  if (status === "error" || status === "failed") return "error";
  if (status === "completed" || status === "done" || status === "success") return "done";
  return "running";
}

/**
 * Fold a session's timeline into display rows.
 *
 * - `token` events carry the cumulative text of one message part, so only the latest per
 *   (message, part) is kept, at the position its first event had.
 * - `tool_call` events repeat per call as its status changes; the latest wins, in place.
 * - Lifecycle chatter (heartbeats, boot steps, step markers) is dropped.
 */
export function buildTimeline(envelopes: readonly TimelineEnvelope[]): TimelineItem[] {
  const ordered = [...envelopes].sort((a, b) => a.timelineSequence - b.timelineSequence);
  const items: TimelineItem[] = [];
  const indexByKey = new Map<string, number>();

  const upsert = (item: TimelineItem) => {
    const existing = indexByKey.get(item.key);
    if (existing === undefined) {
      indexByKey.set(item.key, items.length);
      items.push(item);
    } else {
      const previous = items[existing];
      items[existing] = { ...item, timestamp: previous.timestamp } as TimelineItem;
    }
  };

  for (const { eventId, event } of ordered) {
    const e = event as SandboxEvent & Record<string, unknown>;
    const timestamp = typeof e.timestamp === "number" ? e.timestamp : 0;
    switch (e.type) {
      case "user_message": {
        const author = (e.author as { name?: string } | undefined)?.name;
        upsert({
          kind: "user",
          key: `user:${String(e.messageId)}`,
          content: String(e.content ?? ""),
          author,
          timestamp,
        });
        break;
      }
      case "token": {
        const text = String(e.content ?? "");
        if (!text.trim()) break;
        upsert({
          kind: "assistant",
          key: `text:${String(e.messageId)}:${String(e.partId ?? "")}`,
          text,
          timestamp,
        });
        break;
      }
      case "tool_call": {
        if (e.isSubtask) break;
        const key = `tool:${String(e.callId)}`;
        const previous = indexByKey.has(key) ? items[indexByKey.get(key)!] : undefined;
        upsert({
          kind: "tool",
          key,
          tool: String(e.tool ?? "tool"),
          summary: summarizeToolArgs((e.args as Record<string, unknown>) ?? {}),
          status: toolStatus(e.status as string | undefined),
          output:
            (e.output as string | undefined) ??
            (previous?.kind === "tool" ? previous.output : undefined),
          timestamp,
        });
        break;
      }
      case "tool_result": {
        const index = indexByKey.get(`tool:${String(e.callId)}`);
        if (index === undefined) break;
        const tool = items[index];
        if (tool.kind !== "tool") break;
        items[index] = {
          ...tool,
          status: e.error ? "error" : "done",
          output: (e.error as string | undefined) ?? String(e.result ?? ""),
        };
        break;
      }
      case "error": {
        if (e.isSubtask) break;
        upsert({
          kind: "error",
          key: `error:${eventId}`,
          message: String(e.error ?? "Error"),
          timestamp,
        });
        break;
      }
      case "execution_complete": {
        if (!e.success && e.error) {
          upsert({ kind: "error", key: `error:${eventId}`, message: String(e.error), timestamp });
        }
        break;
      }
      case "push_complete": {
        const branch = e.branchName ? ` to ${String(e.branchName)}` : "";
        upsert({
          kind: "notice",
          key: `push:${eventId}`,
          message: `Pushed${branch}`,
          tone: "success",
          timestamp,
        });
        break;
      }
      case "push_error": {
        upsert({
          kind: "error",
          key: `push:${eventId}`,
          message: `Push failed: ${String(e.error)}`,
          timestamp,
        });
        break;
      }
      case "warning": {
        upsert({
          kind: "notice",
          key: `warn:${eventId}`,
          message: String(e.message ?? ""),
          tone: "warning",
          timestamp,
        });
        break;
      }
      case "artifact": {
        if ((e.artifactType === "screenshot" || e.artifactType === "video") && e.artifactId) {
          const caption = (e.metadata as { caption?: unknown } | undefined)?.caption;
          upsert({
            kind: "media",
            key: `media:${String(e.artifactId)}`,
            artifactId: String(e.artifactId),
            mediaType: e.artifactType,
            caption:
              typeof caption === "string" && caption.trim()
                ? caption.trim()
                : e.artifactType === "video"
                  ? "Video recording"
                  : "Screenshot",
            timestamp,
          });
        } else if (e.artifactType === "pr") {
          upsert({
            kind: "notice",
            key: `pr:${eventId}`,
            message: `Opened a pull request`,
            tone: "success",
            timestamp,
          });
        }
        break;
      }
      default:
        break;
    }
  }
  return items;
}
