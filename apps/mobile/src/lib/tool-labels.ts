/**
 * Short, readable labels for agent tool calls, for the compact tool list in a chat thread.
 *
 * Ported from the web app's `packages/web/src/lib/tool-formatters.ts` (`formatToolCall`): the
 * same tool names, argument spellings and MCP handling, trimmed to what fits one phone-width
 * line. The app does not compile the shared or web packages (see `api-types.ts`), so this is a
 * copy; keep the two in step when a harness adds or renames a tool.
 *
 * Tool names are matched case-insensitively: OpenCode reports lowercase names (`read`) while the
 * Claude runtime capitalizes them (`Read`). Argument keys differ the same way (`filePath` vs
 * `file_path`), so each branch accepts both.
 */

export interface ToolLabel {
  /** Display name, e.g. "Edit", "Bash" or "github: create_issue". */
  name: string;
  /** One short line describing the call, e.g. a file name or a truncated command. */
  label: string;
}

/** Longest label before it is cut with an ellipsis. */
export const TOOL_LABEL_MAX_CHARS = 40;

/** Lines of a call's output shown when it is expanded. */
export const TOOL_OUTPUT_PREVIEW_MAX_LINES = 12;

/** Characters of a call's output shown when it is expanded, for outputs with very long lines. */
export const TOOL_OUTPUT_PREVIEW_MAX_CHARS = 1500;

const MCP_TOOL_PREFIX = "mcp__";

type Args = Record<string, unknown> | undefined;

function stringArg(args: Args, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = args?.[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function arrayArg(args: Args, key: string): unknown[] | undefined {
  const value = args?.[key];
  return Array.isArray(value) ? value : undefined;
}

function plural(count: number, noun: string, pluralNoun = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : pluralNoun}`;
}

/** The last segment of a path: `src/lib/app.ts` → `app.ts`. */
export function basename(filePath: string): string {
  const trimmed = filePath.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || filePath;
}

/** First line, trimmed, cut to `max` characters with an ellipsis. */
export function truncateLabel(text: string, max = TOOL_LABEL_MAX_CHARS): string {
  const line = text.trim().split("\n")[0].trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Splits an external MCP tool name (`mcp__<server>__<tool>`) into its parts. */
export function parseMcpToolName(tool: string): { server: string; tool: string } | null {
  if (!tool.toLowerCase().startsWith(MCP_TOOL_PREFIX)) return null;
  const rest = tool.slice(MCP_TOOL_PREFIX.length);
  const separator = rest.indexOf("__");
  if (separator <= 0 || separator + 2 >= rest.length) return null;
  return { server: rest.slice(0, separator), tool: rest.slice(separator + 2) };
}

const FALLBACK_ARG_KEYS = ["description", "path", "url", "query", "prompt", "name"];

/** For tools without their own branch: the first descriptive string argument. */
function fallbackLabel(args: Args): string {
  const value =
    stringArg(args, ...FALLBACK_ARG_KEYS) ??
    Object.values(args ?? {}).find(
      (candidate): candidate is string => typeof candidate === "string" && Boolean(candidate.trim())
    );
  return value ? truncateLabel(value) : "";
}

function fileLabel(args: Args, ...keys: string[]): string | undefined {
  const filePath = stringArg(args, ...keys);
  return filePath ? truncateLabel(basename(filePath)) : undefined;
}

function applyPatchLabel(args: Args): string {
  const files: { operation: string; path: string }[] = [];
  const patchText = stringArg(args, "patchText");
  if (patchText) {
    for (const line of patchText.split("\n")) {
      const match = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
      if (match) files.push({ operation: match[1], path: match[2] });
    }
  } else {
    for (const change of arrayArg(args, "changes") ?? []) {
      if (!change || typeof change !== "object") continue;
      const entry = change as Record<string, unknown>;
      const kind = entry.kind as Record<string, unknown> | undefined;
      const operation = typeof kind?.type === "string" ? kind.type : undefined;
      if (typeof entry.path === "string" && operation) {
        files.push({
          operation: operation.charAt(0).toUpperCase() + operation.slice(1),
          path: entry.path,
        });
      }
    }
  }
  if (files.length === 1) return truncateLabel(`${files[0].operation} ${basename(files[0].path)}`);
  if (files.length > 1) return plural(files.length, "file");
  return "patch";
}

/** The display name and one-line label of a tool call. */
export function toolLabel(tool: string, args: Args): ToolLabel {
  const mcpTool = parseMcpToolName(tool);
  if (mcpTool) return { name: `${mcpTool.server}: ${mcpTool.tool}`, label: fallbackLabel(args) };

  switch (tool.toLowerCase()) {
    case "read":
      return { name: "Read", label: fileLabel(args, "filePath", "file_path") ?? "file" };
    case "edit":
    case "multiedit": {
      const file = fileLabel(args, "filePath", "file_path") ?? "file";
      const edits = arrayArg(args, "edits");
      return { name: "Edit", label: edits ? `${file} (${plural(edits.length, "edit")})` : file };
    }
    case "notebookedit":
      return {
        name: "NotebookEdit",
        label:
          fileLabel(args, "notebook_path", "notebookPath", "filePath", "file_path") ?? "notebook",
      };
    case "write":
      return { name: "Write", label: fileLabel(args, "filePath", "file_path") ?? "file" };
    case "bash": {
      const command = stringArg(args, "command");
      return { name: "Bash", label: command ? truncateLabel(command) : "" };
    }
    case "grep": {
      const pattern = stringArg(args, "pattern");
      return { name: "Grep", label: pattern ? truncateLabel(`"${pattern}"`) : "search" };
    }
    case "glob": {
      const pattern = stringArg(args, "pattern");
      return { name: "Glob", label: pattern ? truncateLabel(pattern) : "search" };
    }
    case "task": {
      const description = stringArg(args, "description");
      return { name: "Task", label: description ? truncateLabel(description) : "task" };
    }
    case "skill": {
      const name = stringArg(args, "name", "skill");
      return { name: "Skill", label: name ? truncateLabel(name) : "" };
    }
    case "webfetch": {
      const url = stringArg(args, "url");
      return {
        name: "WebFetch",
        label: url ? truncateLabel(url.replace(/^https?:\/\//, "")) : "url",
      };
    }
    case "websearch": {
      const query = stringArg(args, "query");
      return { name: "WebSearch", label: query ? truncateLabel(`"${query}"`) : "search" };
    }
    case "todowrite": {
      const todos = arrayArg(args, "todos");
      return { name: "TodoWrite", label: todos ? plural(todos.length, "item") : "todos" };
    }
    case "taskcreate":
    case "taskupdate": {
      const create = tool.toLowerCase() === "taskcreate";
      const subject = stringArg(args, "subject", "description", "taskId", "task_id");
      const status = create ? undefined : stringArg(args, "status");
      return {
        name: create ? "TaskCreate" : "TaskUpdate",
        label: subject
          ? truncateLabel(`${subject}${status ? ` (${status})` : ""}`)
          : (status ?? (create ? "task" : "update")),
      };
    }
    case "askuserquestion": {
      const questions = arrayArg(args, "questions");
      return {
        name: "AskUserQuestion",
        label: questions ? plural(questions.length, "question") : "question",
      };
    }
    case "apply_patch":
      return { name: "Apply Patch", label: applyPatchLabel(args) };
    case "send-message": {
      const sessionId = stringArg(args, "sessionId");
      return {
        name: "Sent a message",
        label: sessionId ? truncateLabel(`to ${sessionId}`) : "to a session",
      };
    }
    case "get-child-status":
    case "get-task-status": {
      const childId = stringArg(args, "childId", "taskId");
      return { name: "Child Status", label: childId ? truncateLabel(childId) : "List children" };
    }
    case "save-canvas-board": {
      // A changed board is named by its id and file; only a new one has to carry a name.
      const board = stringArg(args, "name") ?? fileLabel(args, "path") ?? stringArg(args, "board");
      return { name: "Save board", label: board ? truncateLabel(board) : "board" };
    }
    case "get-canvas": {
      const board = stringArg(args, "board");
      return { name: "Read canvas", label: board ? truncateLabel(board) : "All boards" };
    }
    case "remove-canvas-board": {
      const board = stringArg(args, "board");
      return { name: "Remove board", label: board ? truncateLabel(board) : "board" };
    }
    default:
      return { name: tool || "Tool", label: fallbackLabel(args) };
  }
}

/** The head of a call's output for its expanded row, and how many lines were left out. */
export function outputPreview(
  output: string,
  maxLines = TOOL_OUTPUT_PREVIEW_MAX_LINES,
  maxChars = TOOL_OUTPUT_PREVIEW_MAX_CHARS
): { text: string; hiddenLines: number } {
  const lines = output.replace(/\s+$/, "").replace(/^\n+/, "").split("\n");
  let text = lines.slice(0, maxLines).join("\n");
  let shownLines = Math.min(lines.length, maxLines);
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
    shownLines = text.split("\n").length;
    text = `${text.trimEnd()}…`;
  }
  return { text, hiddenLines: lines.length - shownLines };
}

/** "45s", "2m 10s", "1h 3m 0s"; matches the web app's work-group duration. */
export function formatDuration(durationMs: number): string {
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 1) return "<1s";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours > 0 ? `${hours}h` : null, minutes > 0 ? `${minutes}m` : null, `${seconds}s`]
    .filter(Boolean)
    .join(" ");
}
