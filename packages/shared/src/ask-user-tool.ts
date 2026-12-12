import { z } from "zod";

/**
 * The sandbox runtime's `ask-user` tool: the agent asks multiple-choice questions, ends its turn,
 * and the user's answer arrives as the session's next message. The question card renders from the
 * tool call's own arguments, which the runtime has already validated.
 */
export const ASK_USER_TOOL_NAME = "ask-user";

const askUserOptionSchema = z.object({
  label: z.string().trim().min(1),
  description: z.string().trim().optional(),
});

const askUserQuestionSchema = z.object({
  question: z.string().trim().min(1),
  options: z.array(askUserOptionSchema).min(1),
  multiSelect: z.boolean().optional(),
});

const askUserArgsSchema = z.object({
  questions: z.array(askUserQuestionSchema).min(1),
});

export type AskUserQuestion = z.infer<typeof askUserQuestionSchema>;

/** One question's answer: the options picked, and anything the user typed instead or as well. */
export interface AskUserAnswer {
  selected: readonly string[];
  other: string;
}

/** The questions of an `ask-user` call, or `null` when its arguments can't be shown as a card. */
export function parseAskUserQuestions(args: unknown): AskUserQuestion[] | null {
  const parsed = askUserArgsSchema.safeParse(args);
  return parsed.success ? parsed.data.questions : null;
}

export function isAskUserAnswered(answer: AskUserAnswer | undefined): boolean {
  return Boolean(answer && (answer.selected.length > 0 || answer.other.trim()));
}

function answerText({ selected, other }: AskUserAnswer): string {
  return [selected.join(", "), other.trim()].filter(Boolean).join("; ");
}

/**
 * The message that answers the questions: each question quoted, then its answer, so the reply
 * reads on its own in the timeline and tells the agent which answer goes with which question.
 */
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
      return `${quoted}\n${answer ? answerText(answer) : ""}`.trimEnd();
    })
    .join("\n\n");
}

/**
 * The answer after the user picks an option: a single choice replaces the previous pick (picking it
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
