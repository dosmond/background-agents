import type {
  AdvisorBlock,
  AdvisorSpendingByDayBlock,
  ApiAdvisorChatSummary,
  ApiAdvisorTurn,
} from "@open-inspect/budget-advisor/api-types";
import { formatWholeCents, localIsoDate } from "@/lib/budget-format";
import { daysInMonth, fromTop, niceTicks } from "@/lib/budget-overview";

/** How often an open chat checks for its answer while the advisor is working on it. */
export const ADVISOR_POLL_INTERVAL_MS = 2_000;

/** Questions longer than this are refused by Budget (MAX_ADVISOR_QUESTION_LENGTH). */
export const ADVISOR_QUESTION_MAX_LENGTH = 2_000;

export type AnswerPart =
  { kind: "markdown"; text: string } | { kind: "block"; number: number; block: AdvisorBlock };

const BLOCK_MARKER = /\{\{block:(\d+)\}\}/g;

/** The answer as markdown runs and the blocks its `{{block:N}}` markers stand for, in order. */
export function answerParts(answer: string, blocks: ApiAdvisorTurn["blocks"]): AnswerPart[] {
  const byNumber = new Map(blocks.map((entry) => [entry.number, entry.block]));
  const parts: AnswerPart[] = [];
  const pushText = (text: string) => {
    if (text.trim() !== "") parts.push({ kind: "markdown", text: text.trim() });
  };
  let last = 0;
  for (const match of answer.matchAll(BLOCK_MARKER)) {
    pushText(answer.slice(last, match.index));
    last = match.index + match[0].length;
    const number = Number(match[1]);
    const block = byNumber.get(number);
    // A marker for a block that was never shown is dropped, as is a second copy of one.
    if (block && !parts.some((part) => part.kind === "block" && part.number === number)) {
      parts.push({ kind: "block", number, block });
    }
  }
  pushText(answer.slice(last));
  return parts;
}

/** The line that opens a turn's working: "Looked at 69 transactions". */
export function stepsSummary(steps: ApiAdvisorTurn["steps"]): string | null {
  if (steps.length === 0) return null;
  const count = steps.reduce((sum, step) => sum + step.transactionCount, 0);
  if (count === 0) return "Checked your ledger";
  return `Looked at ${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`;
}

/** Whether a turn is still waiting for its answer. */
export function isOpenTurn(turn: Pick<ApiAdvisorTurn, "status">): boolean {
  return turn.status === "pending" || turn.status === "running";
}

const TURN_ERRORS: Record<string, string> = {
  subscription_unavailable:
    "No Claude subscription is connected. Connect one in Settings, under Model providers, and ask again.",
  runner_unavailable: "The advisor could not be started. Try again in a minute.",
  timed_out: "The advisor ran out of time on this one. Try asking something narrower.",
  too_many_steps: "The advisor took too many steps on this one. Try asking something narrower.",
};

/** What to tell the owner about a failed turn. */
export function turnErrorMessage(code: string | null): string {
  return (code && TURN_ERRORS[code]) ?? "The advisor could not answer this. Try asking again.";
}

export interface ChatGroup {
  label: string;
  chats: ApiAdvisorChatSummary[];
}

/** Chats and briefs, newest first, under "Today" and "Earlier" in the viewer's time zone. */
export function groupChats(chats: readonly ApiAdvisorChatSummary[], today: string): ChatGroup[] {
  const sorted = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const isToday = (chat: ApiAdvisorChatSummary) => localIsoDate(new Date(chat.updatedAt)) === today;
  return [
    { label: "Today", chats: sorted.filter(isToday) },
    { label: "Earlier", chats: sorted.filter((chat) => !isToday(chat)) },
  ].filter((group) => group.chats.length > 0);
}

/** The newest brief, if there is one. */
export function latestBrief(chats: readonly ApiAdvisorChatSummary[]): ApiAdvisorChatSummary | null {
  return (
    chats
      .filter((chat) => chat.kind === "brief" && chat.weekOf)
      .sort((a, b) => b.weekOf!.localeCompare(a.weekOf!))[0] ?? null
  );
}

export interface SpendingByDayChart {
  current: string;
  previous: string;
  /** The estimate for the rest of the month, from the last day so far; null without one. */
  projected: string | null;
  ticks: number[];
  currentEnd: { x: number; y: number };
  previousEnd: { y: number };
  projectedEnd: { y: number } | null;
  days: Array<{ day: number; x: number }>;
}

/**
 * The block's running totals on one scale, and, while the month is under way, the estimate: the
 * rest of the month going as the same days of the previous month did.
 */
export function spendingByDayChart(block: AdvisorSpendingByDayBlock): SpendingByDayChart {
  const length = Math.max(daysInMonth(block.month), block.previousDailyCents.length, 2);
  const last = block.dailyCents.length - 1;
  const so = block.dailyCents[last] ?? 0;
  const projection: number[] = [];
  if (block.projectedCents !== null && last >= 0 && last < length - 1) {
    const base = block.previousDailyCents[Math.min(last, block.previousDailyCents.length - 1)] ?? 0;
    for (let day = last; day < length; day++) {
      const previous =
        block.previousDailyCents[Math.min(day, block.previousDailyCents.length - 1)] ?? base;
      projection.push(so + Math.max(0, previous - base));
    }
    // The line ends on the figure the advisor quoted.
    projection[projection.length - 1] = block.projectedCents;
  }
  const top = Math.max(0, ...block.dailyCents, ...block.previousDailyCents, ...projection);
  const ticks = niceTicks(0, top, 3).reverse();
  const max = ticks[0] ?? 0;
  const x = (index: number) => (index / (length - 1)) * 100;
  const y = (value: number) => fromTop(Math.max(0, value), 0, max);
  const points = (values: number[], offset = 0) =>
    values
      .map((value, index) => `${x(index + offset).toFixed(2)},${y(value).toFixed(2)}`)
      .join(" ");
  return {
    current: points(block.dailyCents),
    previous: points(block.previousDailyCents),
    projected: projection.length > 1 ? points(projection, last) : null,
    ticks,
    currentEnd: { x: x(Math.max(0, last)), y: y(so) },
    previousEnd: { y: y(block.previousDailyCents.at(-1) ?? 0) },
    projectedEnd: projection.length > 1 ? { y: y(projection.at(-1)!) } : null,
    days: [1, 8, 15, 22, 29].filter((day) => day <= length).map((day) => ({ day, x: x(day - 1) })),
  };
}

export interface Starter {
  question: string;
  note: string;
}

/** Questions to start a chat with; the first comes from this month's spending when there is some. */
export function starterQuestions(
  month: { name: string; previousName: string; differenceCents: number } | null
): Starter[] {
  const fromMonth: Starter[] = [];
  if (month && Math.abs(month.differenceCents) >= 100) {
    const amount = formatWholeCents(Math.abs(month.differenceCents));
    fromMonth.push({
      question: `Why is ${month.name} ${amount} ${month.differenceCents > 0 ? "ahead of" : "behind"} ${month.previousName}?`,
      note: "From this month's spending.",
    });
  } else if (month) {
    fromMonth.push({
      question: `Where is my money going in ${month.name}?`,
      note: "From this month's spending.",
    });
  }
  return [
    ...fromMonth,
    {
      question: "Which subscriptions am I paying for?",
      note: "From charges that repeat every month.",
    },
    {
      question: "What would it take to save 30% of my income?",
      note: "From your income and spending.",
    },
    { question: "Is my cash earning what it could?", note: "From your account balances." },
  ];
}
