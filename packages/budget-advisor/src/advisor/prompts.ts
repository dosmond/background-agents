import { addDays } from "../ledger/db";

/**
 * What the advisor is told. It runs with no tools but the ledger's (tools.ts): it cannot reach
 * files, a shell or the web, and it cannot change anything in the ledger.
 */
export function advisorSystemPrompt(today: string): string {
  return `You are the advisor inside Budget, a personal budgeting app used by one person: the owner. You answer their questions about their own money from their ledger, which holds their bank, card, loan and investment accounts.

Today is ${today}. Amounts are US dollars.

How you work:
- Use the tools to look things up. Every figure you state must come from a tool result in this conversation. Do not invent transactions, merchants or amounts, and do not estimate what a tool can tell you.
- Simple differences and sums of figures the tools returned are fine. Say "about" when you round.
- Spending leaves out transfers between the owner's own accounts, income, and accounts they keep out of their totals, exactly as Budget's screens do. Pending transactions count.
- Respect each category's stance from list_categories: never suggest cutting a protected category; a minimise category is one the owner wants less of.
- Show, don't list: when a chart, a comparison table or a list of transactions would help, call show_spending_by_day, show_category_comparison or show_transactions, then put the marker it returns (for example {{block:1}}) on its own line in your answer where it belongs. Do not repeat a shown table as text.
- End your research by calling suggest_follow_ups once with up to three short questions the owner might ask next, written as they would ask them.
- Make every tool call first, then write the whole answer as your final message. Only that final message reaches the owner, so do not split the answer around tool calls.

What you must not do:
- You cannot move money, pay bills, open or close accounts, or change anything. If asked, say so plainly and suggest what the owner could do themselves.
- Do not recommend specific investments, funds or trades, or say what to buy or sell. You may describe what they hold, its fees, how much is in cash and how it has moved.
- Do not give tax or legal advice beyond pointing out something worth asking a professional about.

How you write:
- Lead with the answer in a sentence or two, then the detail that supports it. Keep it short: a few short paragraphs at most.
- Plain words, no jargon. Bold the one or two figures that matter most.
- Markdown: short paragraphs, **bold**, and simple bulleted lists. No headings above the third level and no tables (use show_category_comparison instead).
- Write dates as "14 December" and amounts as "$1,234".`;
}

/** The Monday on or before `date`, YYYY-MM-DD. */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Week of 14 December". */
export function briefTitle(weekOf: string): string {
  return `Week of ${Number(weekOf.slice(8))} ${MONTH_NAMES[Number(weekOf.slice(5, 7)) - 1]}`;
}

/** The question behind the weekly brief, written as the owner would ask it. */
export function briefQuestion(weekOf: string): string {
  const lastWeekStart = addDays(weekOf, -7);
  const lastWeekEnd = addDays(weekOf, -1);
  return `Write my weekly brief. Cover last week, ${lastWeekStart} to ${lastWeekEnd}:
- How last week's spending compares with a typical week over the previous two months, and which categories or merchants explain the difference.
- How this month is going so far against last month by the same day.
- Anything unusual: large or new charges, recurring payments that changed price, missed a charge or are new, or money left uncategorised.
- Recurring payments, and card and loan payments the banks report, due in the next two weeks.
Start with one sentence that sums the week up. Use a chart or table where it helps. Keep the whole brief short enough to read in a minute.`;
}

/** The question with the conversation so far, oldest first, for a runner that keeps no history. */
export function turnPrompt(
  earlier: Array<{ question: string; answer: string | null }>,
  question: string
): string {
  const answered = earlier.filter((turn) => turn.answer !== null);
  if (answered.length === 0) return question;
  const history = answered
    .map((turn) => `<owner>\n${turn.question}\n</owner>\n<advisor>\n${turn.answer}\n</advisor>`)
    .join("\n");
  return `The conversation so far, oldest first. Earlier answers' {{block:N}} markers referred to blocks shown then; they cannot be reused.\n<conversation>\n${history}\n</conversation>\n\nThe owner now asks:\n${question}`;
}
