/**
 * The advisor's chats as the app shows them: answers split around their blocks, the working
 * summary, errors, grouping and the chart a spending block draws. Kept in step with the web app's
 * packages/web/src/lib/budget-advisor.ts.
 */

import {
  chartPoints,
  dayLabels,
  daysInMonth,
  formatWholeCents,
  localIsoDate,
  monthName,
  niceTicks,
  type ChartPoint,
  type DayLabel,
} from "./budget";
import type {
  AdvisorBlock,
  AdvisorChatSummary,
  AdvisorTurn,
  MonthOverviewResponse,
  SpendingByDayBlock,
} from "./budget-types";

/** How often an open chat checks for its answer while the advisor is working on it. */
export const ADVISOR_POLL_INTERVAL_MS = 2_000;

/** Questions longer than this are refused by Budget (MAX_ADVISOR_QUESTION_LENGTH). */
export const ADVISOR_QUESTION_MAX_LENGTH = 2_000;

export type AnswerPart =
  { kind: "markdown"; text: string } | { kind: "block"; number: number; block: AdvisorBlock };

const BLOCK_MARKER = /\{\{block:(\d+)\}\}/g;

/** The answer as markdown runs and the blocks its `{{block:N}}` markers stand for, in order. */
export function answerParts(answer: string, blocks: AdvisorTurn["blocks"]): AnswerPart[] {
  const byNumber = new Map(blocks.map((entry) => [entry.number, entry.block]));
  const parts: AnswerPart[] = [];
  const pushText = (text: string) => {
    if (text.trim() !== "") parts.push({ kind: "markdown", text: text.trim() });
  };
  let last = 0;
  for (const match of answer.matchAll(BLOCK_MARKER)) {
    pushText(answer.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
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
export function stepsSummary(steps: AdvisorTurn["steps"]): string | null {
  if (steps.length === 0) return null;
  const count = steps.reduce((sum, step) => sum + step.transactionCount, 0);
  if (count === 0) return "Checked your ledger";
  return `Looked at ${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`;
}

/** Whether a turn is still waiting for its answer. */
export function isOpenTurn(turn: Pick<AdvisorTurn, "status">): boolean {
  return turn.status === "pending" || turn.status === "running";
}

/** Whether any turn of a chat is still being answered, so the chat keeps checking. */
export function hasOpenTurn(turns: readonly Pick<AdvisorTurn, "status">[] | null | undefined) {
  return Boolean(turns?.some(isOpenTurn));
}

const TURN_ERRORS: Record<string, string> = {
  subscription_unavailable:
    "No Claude subscription is connected. Connect one on the web, in Settings under Model providers, and ask again.",
  runner_unavailable: "The advisor could not be started. Try again in a minute.",
  timed_out: "The advisor ran out of time on this one. Try asking something narrower.",
  too_many_steps: "The advisor took too many steps on this one. Try asking something narrower.",
};

/** What to tell the owner about a failed turn. */
export function turnErrorMessage(code: string | null): string {
  return (code && TURN_ERRORS[code]) ?? "The advisor could not answer this. Try asking again.";
}

/**
 * The question to show above a turn, or null to hide it: a brief's first question is the one
 * Budget writes to start it, not the owner's.
 */
export function shownQuestion(
  chat: Pick<AdvisorChatSummary, "kind">,
  turnIndex: number,
  turn: Pick<AdvisorTurn, "question">
): string | null {
  return chat.kind === "brief" && turnIndex === 0 ? null : turn.question;
}

/** The follow-ups to offer: the last finished turn's, while nothing is being answered. */
export function offeredFollowUps(turns: readonly AdvisorTurn[]): string[] {
  const last = turns[turns.length - 1];
  if (!last || last.status !== "done") return [];
  return last.followUps;
}

export interface ChatGroup {
  title: string;
  data: AdvisorChatSummary[];
}

/** Chats and briefs, newest first, under "Today" and "Earlier" in the phone's time zone. */
export function groupChats(chats: readonly AdvisorChatSummary[], today: string): ChatGroup[] {
  const sorted = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const isToday = (chat: AdvisorChatSummary) => localIsoDate(new Date(chat.updatedAt)) === today;
  return [
    { title: "Today", data: sorted.filter(isToday) },
    { title: "Earlier", data: sorted.filter((chat) => !isToday(chat)) },
  ].filter((group) => group.data.length > 0);
}

export interface SpendingByDayChart {
  current: ChartPoint[];
  previous: ChartPoint[];
  /** The estimate for the rest of the month, from the last day so far; empty without one. */
  projected: ChartPoint[];
  /** Axis values from the top down to 0. */
  ticks: number[];
  /** Day-of-month labels and where they go across, 0–100. */
  days: DayLabel[];
}

/**
 * The block's running totals on one scale, and, while the month is under way, the estimate: the
 * rest of the month going as the same days of the previous month did, ending on the figure the
 * advisor quoted.
 */
export function spendingByDayChart(block: SpendingByDayBlock): SpendingByDayChart {
  const length = Math.max(daysInMonth(block.month), block.previousDailyCents.length, 2);
  const last = block.dailyCents.length - 1;
  const soFar = block.dailyCents[last] ?? 0;
  const projection: number[] = [];
  if (block.projectedCents !== null && last >= 0 && last < length - 1) {
    const at = (day: number) =>
      block.previousDailyCents[Math.min(day, block.previousDailyCents.length - 1)] ?? 0;
    const base = at(last);
    for (let day = last; day < length; day++) projection.push(soFar + Math.max(0, at(day) - base));
    projection[projection.length - 1] = block.projectedCents;
  }
  const top = Math.max(0, ...block.dailyCents, ...block.previousDailyCents, ...projection);
  const ticks = niceTicks(0, top, 3).reverse();
  const max = ticks[0] ?? 0;
  return {
    current: chartPoints(block.dailyCents, length, max),
    previous: chartPoints(block.previousDailyCents, length, max),
    projected: projection.length > 1 ? chartPoints(projection, length, max, last) : [],
    ticks,
    days: dayLabels(length),
  };
}

/** Questions to start a chat with; the first comes from this month's spending when there is some. */
export function starterQuestions(
  month: Pick<
    MonthOverviewResponse,
    "month" | "previousMonth" | "spentCents" | "previousSpentCents"
  > | null
): string[] {
  const fromMonth: string[] = [];
  if (month) {
    const difference = month.spentCents - month.previousSpentCents;
    const name = monthName(month.month);
    fromMonth.push(
      Math.abs(difference) >= 100
        ? `Why is ${name} ${formatWholeCents(Math.abs(difference))} ${difference > 0 ? "ahead of" : "behind"} ${monthName(month.previousMonth)}?`
        : `Where is my money going in ${name}?`
    );
  }
  return [
    ...fromMonth,
    "Which subscriptions am I paying for?",
    "What would it take to save 30% of my income?",
    "Is my cash earning what it could?",
  ];
}
