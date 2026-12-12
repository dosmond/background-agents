/**
 * The agent's `ask-user` questions. Mirrors `@open-inspect/shared/ask-user-tool` (this app is
 * outside the npm workspaces, so it can't import it): keep the answer format identical, so a reply
 * from the phone reads the same to the agent as one from the web.
 */
export const ASK_USER_TOOL_NAME = "ask-user";

export interface AskUserOption {
  label: string;
  description?: string;
}

export interface AskUserQuestion {
  question: string;
  options: AskUserOption[];
  multiSelect?: boolean;
}

/** One question's answer: the options picked, and anything the user typed instead or as well. */
export interface AskUserAnswer {
  selected: readonly string[];
  other: string;
}

function trimmed(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseOption(value: unknown): AskUserOption | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const label = trimmed(record.label);
  if (!label) return null;
  const description = trimmed(record.description);
  return description ? { label, description } : { label };
}

function parseQuestion(value: unknown): AskUserQuestion | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const question = trimmed(record.question);
  if (!question || !Array.isArray(record.options) || record.options.length === 0) return null;
  const options = record.options.map(parseOption);
  if (options.some((option) => option === null)) return null;
  if (record.multiSelect !== undefined && typeof record.multiSelect !== "boolean") return null;
  return {
    question,
    options: options as AskUserOption[],
    ...(record.multiSelect ? { multiSelect: true } : {}),
  };
}

/** The questions of an `ask-user` call, or `null` when its arguments can't be shown as a card. */
export function parseAskUserQuestions(args: unknown): AskUserQuestion[] | null {
  const questions = (args as { questions?: unknown } | null | undefined)?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const parsed = questions.map(parseQuestion);
  return parsed.some((question) => question === null) ? null : (parsed as AskUserQuestion[]);
}

export function isAskUserAnswered(answer: AskUserAnswer | undefined): boolean {
  return Boolean(answer && (answer.selected.length > 0 || answer.other.trim()));
}

/** The message that answers the questions: each question quoted, then its answer. */
export function formatAskUserAnswer(
  questions: readonly AskUserQuestion[],
  answers: readonly (AskUserAnswer | undefined)[]
): string {
  return questions
    .map((question, index) => {
      const quoted = question.question
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      const answer = answers[index];
      const text = answer
        ? [answer.selected.join(", "), answer.other.trim()].filter(Boolean).join("; ")
        : "";
      return `${quoted}\n${text}`.trimEnd();
    })
    .join("\n\n");
}

/**
 * The answer after the user taps an option: a single choice replaces the previous pick (tapping it
 * again clears it), several allowed toggle it.
 */
export function pickAskUserOption(
  question: AskUserQuestion,
  answer: AskUserAnswer,
  label: string
): AskUserAnswer {
  const picked = answer.selected.includes(label);
  if (!question.multiSelect) return { selected: picked ? [] : [label], other: "" };
  return {
    ...answer,
    selected: picked
      ? answer.selected.filter((selected) => selected !== label)
      : [...answer.selected, label],
  };
}

/** A typed answer replaces a single choice; with several allowed it is added to them. */
export function typeAskUserAnswer(
  question: AskUserQuestion,
  answer: AskUserAnswer,
  other: string
): AskUserAnswer {
  return { selected: question.multiSelect ? answer.selected : [], other };
}
