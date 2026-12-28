import type {
  ChildResultOrigin,
  SandboxEvent,
  SessionMessageOrigin,
  TimelineEnvelope,
} from "./api-types";
import { ASK_USER_TOOL_NAME, parseAskUserQuestions, type AskUserQuestion } from "./ask-user";
import { parseSavedCanvasBoard, SAVE_CANVAS_BOARD_TOOL_NAME } from "./canvas";
import { formatDuration, toolLabel } from "./tool-labels";

/** The error a turn ends with when someone stopped it (the shared package's EXECUTION_STOPPED_REASON). */
export const EXECUTION_STOPPED_REASON = "Execution was stopped";

/** One entry of a session's folded event timeline. Built from the raw events. */
export type TimelineItem =
  | {
      kind: "user";
      key: string;
      messageId: string;
      content: string;
      author?: string;
      /** Images the person attached, which the control plane serves by id. */
      attachments?: { attachmentId: string; name: string }[];
      /** Set when the message is a child session's result rather than a person's prompt. */
      childResult?: { childName: string; outcome: "completed" | "failed" | "stopped" };
      /**
       * Set when another session (or a person, from outside the chat) sent the message. A
       * session sender carries its id, so the row can open it.
       */
      sessionMessage?: { senderName: string; senderSessionId?: string; urgent: boolean };
      timestamp: number;
    }
  | { kind: "assistant"; key: string; text: string; timestamp: number }
  /** What the agent was thinking, one item per thinking block. */
  | { kind: "thought"; key: string; text: string; timestamp: number }
  | {
      kind: "tool";
      key: string;
      /** The tool as the harness names it, e.g. "edit" or "save-canvas-board". */
      tool: string;
      /** Display name, e.g. "Edit"; see `toolLabel`. */
      name: string;
      /** One short line, e.g. a file name or a truncated command. */
      label: string;
      status: "running" | "done" | "error";
      output?: string;
      timestamp: number;
    }
  /**
   * The agent's `ask-user` questions, answered from a card. It stays in the thread rather than
   * folding into the turn's work row: the agent ended the turn to wait on it.
   */
  | {
      kind: "question";
      key: string;
      messageId: string;
      questions: AskUserQuestion[];
      timestamp: number;
    }
  /**
   * A board the agent drew on the session's canvas with `save-canvas-board`, shown as a card that
   * opens it. Like a question, it stays in the thread rather than folding into the work row.
   */
  | {
      kind: "canvas";
      key: string;
      boardId: string;
      name: string;
      /** The version this call saved; the board may have been changed since. */
      version: number;
      timestamp: number;
    }
  /** The end of the agent's work on one prompt. Not rendered; it bounds a turn. */
  | { kind: "turn_end"; key: string; messageId: string; timestamp: number }
  | { kind: "error"; key: string; message: string; timestamp: number }
  | {
      kind: "media";
      key: string;
      artifactId: string;
      mediaType: "screenshot" | "video";
      caption: string;
      timestamp: number;
    }
  /** A file the agent uploaded, to download. */
  | {
      kind: "file";
      key: string;
      artifactId: string;
      filename: string;
      sizeBytes: number | null;
      caption: string | null;
      timestamp: number;
    }
  | {
      kind: "notice";
      key: string;
      message: string;
      tone: "info" | "success" | "warning";
      /** A page the notice points at, such as the pull request it reports. */
      url?: string;
      timestamp: number;
    };

function toolStatus(status: string | undefined): "running" | "done" | "error" {
  if (status === "error" || status === "failed") return "error";
  if (status === "completed" || status === "done" || status === "success") return "done";
  return "running";
}

/**
 * The compact row of one `tool_call` event. `previous` is the same call's earlier row, whose
 * output is kept when a later status update carries none.
 */
export function toolItem(event: Record<string, unknown>, previous?: ToolItem): ToolItem {
  const tool = String(event.tool ?? "tool");
  return {
    kind: "tool",
    key: `tool:${String(event.callId)}`,
    tool,
    ...toolLabel(tool, event.args as Record<string, unknown> | undefined),
    status: toolStatus(event.status as string | undefined),
    output: (event.output as string | undefined) ?? previous?.output,
    timestamp: typeof event.timestamp === "number" ? event.timestamp : 0,
  };
}

/**
 * The card of a finished `save-canvas-board` call, or `null` when `output` does not say a board
 * was saved: the call is still running, or it failed.
 */
function canvasItem(
  tool: string,
  output: string | null | undefined,
  key: string,
  timestamp: number
): Extract<TimelineItem, { kind: "canvas" }> | null {
  if (tool.toLowerCase() !== SAVE_CANVAS_BOARD_TOOL_NAME) return null;
  const saved = parseSavedCanvasBoard(output);
  return saved && { kind: "canvas", key, ...saved, timestamp };
}

/** The attachments an event names. An entry without an id is skipped; one without a name is "Image". */
function messageAttachments(value: unknown): { attachmentId: string; name: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const { attachmentId, name } = (entry ?? {}) as { attachmentId?: unknown; name?: unknown };
    return typeof attachmentId === "string" && attachmentId
      ? [{ attachmentId, name: typeof name === "string" && name ? name : "Image" }]
      : [];
  });
}

/**
 * Fold a session's timeline into display rows.
 *
 * - `token` and `reasoning` events carry the cumulative text of one message part, so only the latest per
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
        const origin = e.childResult as ChildResultOrigin | undefined;
        const message = e.sessionMessage as SessionMessageOrigin | undefined;
        const attachments = messageAttachments(e.attachments);
        upsert({
          kind: "user",
          key: `user:${String(e.messageId)}`,
          messageId: String(e.messageId),
          content: String(e.content ?? ""),
          author,
          ...(attachments.length ? { attachments } : {}),
          ...(origin?.kind === "child_result"
            ? {
                childResult: {
                  childName: origin.childTitle || origin.childSessionId,
                  outcome: origin.outcome,
                },
              }
            : {}),
          ...(message?.kind === "session_message"
            ? {
                sessionMessage:
                  message.sender.kind === "session"
                    ? {
                        senderName: message.sender.title || message.sender.sessionId,
                        senderSessionId: message.sender.sessionId,
                        urgent: message.urgent === true,
                      }
                    : { senderName: author || "you", urgent: false },
              }
            : {}),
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
      case "reasoning": {
        const text = String(e.content ?? "").trim();
        if (!text) break;
        upsert({
          kind: "thought",
          key: `thought:${String(e.messageId)}:${String(e.partId)}`,
          text,
          timestamp,
        });
        break;
      }
      case "tool_call": {
        if (e.isSubtask) break;
        const key = `tool:${String(e.callId)}`;
        const previous = indexByKey.has(key) ? items[indexByKey.get(key)!] : undefined;
        // Same key as the tool row, so a call that later fails turns back into one in place.
        const questions =
          String(e.tool ?? "").toLowerCase() === ASK_USER_TOOL_NAME &&
          toolStatus(e.status as string | undefined) !== "error"
            ? parseAskUserQuestions(e.args)
            : null;
        if (questions) {
          upsert({ kind: "question", key, messageId: String(e.messageId), questions, timestamp });
          break;
        }
        const row = toolItem(e, previous?.kind === "tool" ? previous : undefined);
        // Same key again, so the row becomes the card in place once the result says what was saved.
        const board =
          row.status === "error" ? null : canvasItem(row.tool, row.output, key, timestamp);
        // A later status update without the output leaves the card as it is.
        if (!board && previous?.kind === "canvas" && row.status !== "error" && !row.output) break;
        upsert(board ?? row);
        break;
      }
      case "tool_result": {
        const index = indexByKey.get(`tool:${String(e.callId)}`);
        if (index === undefined) break;
        const tool = items[index];
        if (tool.kind !== "tool") break;
        const output = (e.error as string | undefined) ?? String(e.result ?? "");
        const board = e.error ? null : canvasItem(tool.tool, output, tool.key, tool.timestamp);
        items[index] = board ?? { ...tool, status: e.error ? "error" : "done", output };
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
        upsert({
          kind: "turn_end",
          key: `end:${String(e.messageId)}`,
          messageId: String(e.messageId),
          timestamp,
        });
        if (!e.success && e.error === EXECUTION_STOPPED_REASON) {
          // Someone stopped the turn; nothing went wrong.
          upsert({
            kind: "notice",
            key: `stopped:${eventId}`,
            message: "Stopped",
            tone: "info",
            timestamp,
          });
        } else if (!e.success && e.error) {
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
        } else if (e.artifactType === "file" && e.artifactId) {
          const metadata = (e.metadata ?? {}) as Record<string, unknown>;
          const { filename, sizeBytes, caption } = metadata;
          upsert({
            kind: "file",
            key: `file:${String(e.artifactId)}`,
            artifactId: String(e.artifactId),
            filename: typeof filename === "string" && filename ? filename : "File",
            sizeBytes: typeof sizeBytes === "number" ? sizeBytes : null,
            caption: typeof caption === "string" && caption.trim() ? caption.trim() : null,
            timestamp,
          });
        } else if (e.artifactType === "pr") {
          upsert({
            kind: "notice",
            key: `pr:${eventId}`,
            message: `Opened a pull request`,
            tone: "success",
            ...(typeof e.url === "string" && e.url ? { url: e.url } : {}),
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

export type ToolItem = Extract<TimelineItem, { kind: "tool" }>;

export type ThoughtItem = Extract<TimelineItem, { kind: "thought" }>;

/** A turn's work, folded into one line of the thread. */
export interface WorkRow {
  kind: "work";
  key: string;
  tools: ToolItem[];
  /** What the row lists when opened: the calls, and once the turn is over, its thoughts. */
  steps: (ToolItem | ThoughtItem)[];
  /** The agent is still working on this turn. */
  running: boolean;
  /** The call in progress, while the turn runs. */
  current?: ToolItem;
  /** Calls that are no longer running. */
  finished: number;
  failed: number;
  /** From the prompt to the end of the turn, once both are known. */
  durationMs?: number;
  timestamp: number;
}

/** The turn of the newest message sent to the session; a question asked before it is answered. */
export function latestUserMessageId(items: readonly TimelineItem[]): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind === "user") return item.messageId;
  }
  return null;
}

/** One row of the chat thread. */
export type ThreadRow = Exclude<TimelineItem, { kind: "tool" | "turn_end" }> | WorkRow;

/**
 * Fold each turn's tool calls and thoughts into one `work` row, leaving everything else (prompts, assistant
 * text, errors, notices, media) in place and fully visible.
 *
 * A turn runs from one prompt to the next, like the web app's work groups
 * (`buildSessionTimelineItems` in `packages/web/src/lib/timeline-items.ts`): its duration runs
 * from the prompt to the `execution_complete` with the prompt's message id. Unlike the web app,
 * assistant text between tool calls stays in the thread; only the tool calls fold.
 *
 * Thoughts fold only once the turn is over. While it runs they stay in the thread, so it reads as
 * an account of what the agent is doing.
 *
 * A finished turn's row sits where its first call was. The last turn, while `working` and not yet
 * complete, is running: its row sits where its latest call is, so the live activity stays near the
 * bottom of the thread.
 */
export function buildThread(
  items: readonly TimelineItem[],
  { working }: { working: boolean }
): ThreadRow[] {
  const turns: TimelineItem[][] = [];
  for (const item of items) {
    if (item.kind === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(item);
  }

  const rows: ThreadRow[] = [];
  turns.forEach((turn, turnIndex) => {
    const tools = turn.filter((item): item is ToolItem => item.kind === "tool");
    const prompt = turn[0].kind === "user" ? turn[0] : undefined;
    const end = turn.find(
      (item): item is Extract<TimelineItem, { kind: "turn_end" }> =>
        item.kind === "turn_end" && (!prompt || item.messageId === prompt.messageId)
    );
    const running = working && !end && turnIndex === turns.length - 1;
    const steps = running
      ? tools
      : turn.filter(
          (item): item is ToolItem | ThoughtItem => item.kind === "tool" || item.kind === "thought"
        );
    const anchor = running ? tools[tools.length - 1] : (tools[0] ?? steps[0]);
    const work: WorkRow | undefined = anchor && {
      kind: "work",
      key: `work:${(tools[0] ?? anchor).key}`,
      tools,
      steps,
      running,
      current: running ? [...tools].reverse().find((tool) => tool.status === "running") : undefined,
      finished: tools.filter((tool) => tool.status !== "running").length,
      failed: tools.filter((tool) => tool.status === "error").length,
      durationMs: end && prompt ? Math.max(0, end.timestamp - prompt.timestamp) * 1000 : undefined,
      timestamp: (tools[0] ?? anchor).timestamp,
    };

    for (const item of turn) {
      if (item === anchor && work) rows.push(work);
      else if (item.kind === "tool" || item.kind === "turn_end") continue;
      else if (item.kind !== "thought" || running) rows.push(item);
    }
  });
  return rows;
}

/**
 * A finished turn's marker: "Worked for 2m 10s · 14 tools", or "Ran 14 tools" when the turn's
 * length is unknown. A turn that called no tools "Thought for 8s".
 */
export function workSummary(row: WorkRow): string {
  if (row.tools.length === 0) {
    return row.durationMs === undefined
      ? "Thought"
      : `Thought for ${formatDuration(row.durationMs)}`;
  }
  const tools = `${row.tools.length} ${row.tools.length === 1 ? "tool" : "tools"}`;
  return row.durationMs === undefined
    ? `Ran ${tools}`
    : `Worked for ${formatDuration(row.durationMs)} · ${tools}`;
}
