/**
 * Turns a session's timeline into plain text for the terminal, the way the mobile app folds it
 * (apps/mobile/src/lib/timeline.ts): `token` events carry the cumulative text of one message part,
 * so the latest per part wins, and a tool call's latest status replaces its earlier ones.
 */
import type { SessionListItem, SessionSnapshot, TimelineEnvelope } from "./api";

export type TranscriptItem =
  | { kind: "user"; key: string; text: string; author?: string }
  | { kind: "assistant"; key: string; text: string; messageId: string }
  | { kind: "tool"; key: string; tool: string; summary: string; status: string }
  | { kind: "error"; key: string; text: string }
  | { kind: "pr"; key: string; text: string };

const SUMMARY_KEYS = [
  "command",
  "file_path",
  "filePath",
  "path",
  "pattern",
  "url",
  "query",
  "description",
];

function summarize(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const record = args as Record<string, unknown>;
  for (const key of SUMMARY_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return oneLine(value, 100);
  }
  return "";
}

export function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function buildTranscript(envelopes: readonly TimelineEnvelope[]): TranscriptItem[] {
  const ordered = [...envelopes].sort((a, b) => a.timelineSequence - b.timelineSequence);
  const items: TranscriptItem[] = [];
  const index = new Map<string, number>();
  const upsert = (item: TranscriptItem) => {
    const at = index.get(item.key);
    if (at === undefined) {
      index.set(item.key, items.length);
      items.push(item);
    } else {
      items[at] = item;
    }
  };

  for (const { eventId, event: e } of ordered) {
    switch (e.type) {
      case "user_message":
        upsert({
          kind: "user",
          key: `user:${String(e.messageId)}`,
          text: String(e.content ?? ""),
          author: (e.author as { name?: string } | undefined)?.name,
        });
        break;
      case "token": {
        const text = String(e.content ?? "");
        if (!text.trim()) break;
        upsert({
          kind: "assistant",
          key: `text:${String(e.messageId)}:${String(e.partId ?? "")}`,
          text,
          messageId: String(e.messageId),
        });
        break;
      }
      case "tool_call": {
        if (e.isSubtask) break;
        upsert({
          kind: "tool",
          key: `tool:${String(e.callId)}`,
          tool: String(e.tool ?? "tool"),
          summary: summarize(e.args),
          status: String(e.status ?? "running"),
        });
        break;
      }
      case "tool_result": {
        const at = index.get(`tool:${String(e.callId)}`);
        const tool = at === undefined ? undefined : items[at];
        if (at !== undefined && tool?.kind === "tool") {
          items[at] = { ...tool, status: e.error ? "error" : "completed" };
        }
        break;
      }
      case "error":
        if (e.isSubtask) break;
        upsert({ kind: "error", key: `error:${eventId}`, text: String(e.error ?? "Error") });
        break;
      case "artifact":
        if (e.artifactType === "pr" && typeof e.url === "string") {
          upsert({ kind: "pr", key: `pr:${e.url}`, text: e.url });
        }
        break;
      default:
        break;
    }
  }
  return items;
}

/** The agent's final words in the most recent turn: its text after the last user message. */
export function lastReply(items: readonly TranscriptItem[]): string | null {
  let lastUser = -1;
  items.forEach((item, i) => {
    if (item.kind === "user") lastUser = i;
  });
  const after = items.slice(lastUser + 1).filter((item) => item.kind === "assistant");
  if (after.length === 0) return null;
  const finalMessage = after[after.length - 1].messageId;
  return after
    .filter((item) => item.messageId === finalMessage)
    .map((item) => item.text)
    .join("\n\n");
}

const TOOL_MARK: Record<string, string> = { completed: "✓", error: "✗", failed: "✗" };

export function formatTranscript(items: readonly TranscriptItem[]): string {
  const lines: string[] = [];
  for (const item of items) {
    switch (item.kind) {
      case "user":
        lines.push("", `› ${item.author ? `${item.author}: ` : ""}${item.text}`, "");
        break;
      case "assistant":
        lines.push(item.text, "");
        break;
      case "tool":
        lines.push(
          `  ${TOOL_MARK[item.status] ?? "…"} ${item.tool}${item.summary ? ` ${item.summary}` : ""}`
        );
        break;
      case "error":
        lines.push(`  ! ${item.text}`);
        break;
      case "pr":
        lines.push(`  Pull request: ${item.text}`);
        break;
    }
  }
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Whether the agent is still working on this session's messages. */
export function isBusy(snapshot: Pick<SessionSnapshot, "session" | "promptQueue">): boolean {
  return Boolean(snapshot.session.isProcessing) || snapshot.promptQueue.length > 0;
}

export function sessionUrl(webOrigin: string, sessionId: string): string {
  return `${webOrigin}/session/${encodeURIComponent(sessionId)}`;
}

function age(from: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - from) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export function formatSessionList(sessions: readonly SessionListItem[], now: number): string {
  if (sessions.length === 0) return "No sessions.";
  return sessions
    .map((s) => {
      const repo = s.repoOwner && s.repoName ? `${s.repoOwner}/${s.repoName}` : "—";
      const where = s.sandboxBackend === "local" ? " (this Mac)" : "";
      return `${s.id}  ${s.status.padEnd(9)} ${age(s.updatedAt, now).padStart(4)}  ${repo}${where}  ${oneLine(s.title ?? "Untitled", 60)}`;
    })
    .join("\n");
}
