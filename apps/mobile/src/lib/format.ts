import type { SessionStatus } from "./api-types";

/** "just now", "5m", "3h", "2d", or a date for anything older than a week. */
export function relativeTime(timestampMs: number, nowMs = Date.now()): string {
  const seconds = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(timestampMs).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const WORD_OVERRIDES: Record<string, string> = { gpt: "GPT", ai: "AI" };

/** "anthropic/claude-opus-5-5" → "Claude Opus 5.5"; "openai/gpt-5.5" → "GPT 5.5". */
export function modelDisplayName(modelId: string | undefined | null): string {
  if (!modelId) return "Default model";
  const name = modelId.includes("/") ? modelId.slice(modelId.indexOf("/") + 1) : modelId;
  const words = name.split("-");
  const out: string[] = [];
  for (const word of words) {
    const previous = out[out.length - 1];
    if (
      /^\d+$/.test(word) &&
      previous &&
      /^\d+(\.\d+)?$/.test(previous) &&
      !previous.includes(".")
    ) {
      out[out.length - 1] = `${previous}.${word}`;
    } else {
      out.push(WORD_OVERRIDES[word] ?? word.charAt(0).toUpperCase() + word.slice(1));
    }
  }
  return out.join(" ");
}

/** "xhigh" → "XHigh"; "medium" → "Medium". */
export function effortLabel(effort: string): string {
  return effort === "xhigh" ? "XHigh" : effort.charAt(0).toUpperCase() + effort.slice(1);
}

export function sessionTitle(session: { title: string | null; repoName: string | null }): string {
  return (
    session.title?.trim() ||
    (session.repoName ? `Untitled in ${session.repoName}` : "Untitled session")
  );
}

export function repoLabel(session: {
  repoOwner: string | null;
  repoName: string | null;
}): string | null {
  return session.repoOwner && session.repoName ? `${session.repoOwner}/${session.repoName}` : null;
}

export const STATUS_LABELS: Record<SessionStatus, string> = {
  created: "Idle",
  active: "Working",
  completed: "Done",
  failed: "Failed",
  archived: "Archived",
  cancelled: "Stopped",
};

export const HARNESS_LABELS = {
  opencode: "OpenCode",
  claude: "Claude Agent",
  codex: "Codex",
} as const;
