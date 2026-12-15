import { describe, expect, it } from "vitest";

import {
  answerParts,
  groupChats,
  hasOpenTurn,
  offeredFollowUps,
  shownQuestion,
  spendingByDayChart,
  starterQuestions,
  stepsSummary,
  turnErrorMessage,
} from "./budget-advisor";
import type {
  AdvisorBlock,
  AdvisorChatSummary,
  AdvisorTurn,
  SpendingByDayBlock,
} from "./budget-types";

const TABLE: AdvisorBlock = {
  kind: "category_comparison",
  title: "Where the difference is",
  periodLabel: "Dec 1–14",
  comparedLabel: "Nov 1–14",
  rows: [{ category: "Eating out", cents: 32_000, comparedCents: 21_000 }],
};

function turn(overrides: Partial<AdvisorTurn> = {}): AdvisorTurn {
  return {
    id: "turn-1",
    question: "Why am I ahead?",
    status: "done",
    answer: "Mostly eating out.",
    blocks: [],
    steps: [],
    followUps: ["What about groceries?"],
    errorCode: null,
    createdAt: "2026-12-14T09:00:00.000Z",
    finishedAt: "2026-12-14T09:00:20.000Z",
    ...overrides,
  };
}

function chat(overrides: Partial<AdvisorChatSummary> = {}): AdvisorChatSummary {
  return {
    id: "chat-1",
    kind: "chat",
    title: "Why am I ahead?",
    weekOf: null,
    createdAt: "2026-12-14T09:00:00.000Z",
    updatedAt: "2026-12-14T09:00:20.000Z",
    answering: false,
    ...overrides,
  };
}

describe("answerParts", () => {
  it("splits the answer around the blocks its markers stand for", () => {
    expect(
      answerParts("You spent more.\n\n{{block:1}}\n\nMostly on eating out.", [
        { number: 1, block: TABLE },
      ])
    ).toEqual([
      { kind: "markdown", text: "You spent more." },
      { kind: "block", number: 1, block: TABLE },
      { kind: "markdown", text: "Mostly on eating out." },
    ]);
  });

  it("drops markers for blocks never shown, and second copies", () => {
    expect(
      answerParts("{{block:2}} A {{block:1}} B {{block:1}}", [{ number: 1, block: TABLE }])
    ).toEqual([
      { kind: "markdown", text: "A" },
      { kind: "block", number: 1, block: TABLE },
      { kind: "markdown", text: "B" },
    ]);
  });
});

describe("turns", () => {
  it("sums the working into one line", () => {
    expect(stepsSummary([])).toBeNull();
    expect(stepsSummary([{ summary: "Read balances", transactionCount: 0 }])).toBe(
      "Checked your ledger"
    );
    expect(
      stepsSummary([
        { summary: "Searched", transactionCount: 1_200 },
        { summary: "Compared", transactionCount: 34 },
      ])
    ).toBe("Looked at 1,234 transactions");
    expect(stepsSummary([{ summary: "Searched", transactionCount: 1 }])).toBe(
      "Looked at 1 transaction"
    );
  });

  it("keeps checking while any turn is pending or running", () => {
    expect(hasOpenTurn([turn(), turn({ status: "running" })])).toBe(true);
    expect(hasOpenTurn([turn({ status: "pending" })])).toBe(true);
    expect(hasOpenTurn([turn(), turn({ status: "failed" })])).toBe(false);
    expect(hasOpenTurn(null)).toBe(false);
  });

  it("explains a failed turn", () => {
    expect(turnErrorMessage("timed_out")).toContain("ran out of time");
    expect(turnErrorMessage("subscription_unavailable")).toContain("No Claude subscription");
    expect(turnErrorMessage(null)).toBe("The advisor could not answer this. Try asking again.");
    expect(turnErrorMessage("something_new")).toBe(
      "The advisor could not answer this. Try asking again."
    );
  });

  it("hides the question Budget wrote to start a brief", () => {
    expect(shownQuestion({ kind: "brief" }, 0, turn())).toBeNull();
    expect(shownQuestion({ kind: "brief" }, 1, turn())).toBe("Why am I ahead?");
    expect(shownQuestion({ kind: "chat" }, 0, turn())).toBe("Why am I ahead?");
  });

  it("offers the last answer's follow-ups only once it is done", () => {
    expect(offeredFollowUps([turn()])).toEqual(["What about groceries?"]);
    expect(offeredFollowUps([turn(), turn({ status: "running", followUps: [] })])).toEqual([]);
    expect(offeredFollowUps([turn({ status: "failed" })])).toEqual([]);
    expect(offeredFollowUps([])).toEqual([]);
  });
});

describe("groupChats", () => {
  it("puts chats under Today and Earlier, newest first", () => {
    const today = new Date();
    const local = (hours: number) =>
      new Date(today.getFullYear(), today.getMonth(), today.getDate(), hours).toISOString();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const groups = groupChats(
      [
        chat({ id: "old", updatedAt: "2020-01-01T12:00:00.000Z" }),
        chat({ id: "morning", updatedAt: local(8) }),
        chat({ id: "brief", kind: "brief", weekOf: "2020-01-06", updatedAt: local(10) }),
      ],
      todayIso
    );
    expect(groups.map((group) => [group.title, group.data.map((item) => item.id)])).toEqual([
      ["Today", ["brief", "morning"]],
      ["Earlier", ["old"]],
    ]);
  });
});

describe("spendingByDayChart", () => {
  const block: SpendingByDayBlock = {
    kind: "spending_by_day",
    title: "December against November",
    month: "2026-12",
    previousMonth: "2026-11",
    dailyCents: [1_000, 3_000, 6_000],
    previousDailyCents: Array.from({ length: 30 }, (_, index) => (index + 1) * 1_000),
    projectedCents: 40_000,
  };

  it("projects the rest of the month from the last day so far, ending on the quoted figure", () => {
    const chart = spendingByDayChart(block);
    expect(chart.ticks).toEqual([40_000, 20_000, 0]);
    expect(chart.projected[0]).toEqual(chart.current[2]);
    // One point per day from the last day so far to the month's 31st.
    expect(chart.projected).toHaveLength(29);
    expect(chart.projected.at(-1)).toEqual({ x: 100, y: 0 });
    expect(chart.days.map((day) => day.day)).toEqual([1, 8, 15, 22, 29]);
  });

  it("draws no projection for a finished month", () => {
    expect(spendingByDayChart({ ...block, projectedCents: null }).projected).toEqual([]);
  });
});

describe("starterQuestions", () => {
  it("starts from this month's difference when there is one", () => {
    expect(
      starterQuestions({
        month: "2026-12",
        previousMonth: "2026-11",
        spentCents: 131_200,
        previousSpentCents: 122_400,
      })[0]
    ).toBe("Why is December $88 ahead of November?");
    expect(
      starterQuestions({
        month: "2026-12",
        previousMonth: "2026-11",
        spentCents: 100,
        previousSpentCents: 120,
      })[0]
    ).toBe("Where is my money going in December?");
    expect(starterQuestions(null)).toHaveLength(3);
  });
});
