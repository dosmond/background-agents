import { describe, expect, it } from "vitest";
import type {
  AdvisorSpendingByDayBlock,
  ApiAdvisorChatSummary,
} from "@open-inspect/budget-advisor/api-types";
import {
  answerParts,
  groupChats,
  latestBrief,
  spendingByDayChart,
  starterQuestions,
  stepsSummary,
  turnErrorMessage,
} from "./budget-advisor";

const TABLE = {
  kind: "category_comparison" as const,
  title: "What changed",
  periodLabel: "December",
  comparedLabel: "November by the 14th",
  rows: [],
};

describe("answerParts", () => {
  it("puts each block where its marker is", () => {
    const parts = answerParts("Lead.\n\n{{block:1}}\n\nAfter.", [{ number: 1, block: TABLE }]);
    expect(parts).toEqual([
      { kind: "markdown", text: "Lead." },
      { kind: "block", number: 1, block: TABLE },
      { kind: "markdown", text: "After." },
    ]);
  });

  it("drops markers for blocks that were never shown, and repeats", () => {
    const parts = answerParts("A {{block:9}} B {{block:1}} C {{block:1}}", [
      { number: 1, block: TABLE },
    ]);
    expect(parts.map((part) => part.kind)).toEqual(["markdown", "markdown", "block", "markdown"]);
  });
});

describe("stepsSummary", () => {
  it("counts the transactions looked at", () => {
    expect(
      stepsSummary([
        { summary: "a", transactionCount: 38 },
        { summary: "b", transactionCount: 31 },
      ])
    ).toBe("Looked at 69 transactions");
    expect(stepsSummary([{ summary: "a", transactionCount: 1 }])).toBe("Looked at 1 transaction");
    expect(stepsSummary([{ summary: "Listed accounts.", transactionCount: 0 }])).toBe(
      "Checked your ledger"
    );
    expect(stepsSummary([])).toBeNull();
  });
});

describe("turnErrorMessage", () => {
  it("explains a missing subscription, and falls back for anything else", () => {
    expect(turnErrorMessage("subscription_unavailable")).toMatch(/Model providers/);
    expect(turnErrorMessage("something_new")).toBe(
      "The advisor could not answer this. Try asking again."
    );
  });
});

function chat(id: string, updatedAt: string, extra: Partial<ApiAdvisorChatSummary> = {}) {
  return {
    id,
    kind: "chat" as const,
    title: id,
    weekOf: null,
    createdAt: updatedAt,
    updatedAt,
    answering: false,
    ...extra,
  };
}

describe("groupChats", () => {
  it("puts today's chats first, newest first", () => {
    const groups = groupChats(
      [
        chat("old", "2026-12-01T12:00:00"),
        chat("morning", "2026-12-14T09:00:00"),
        chat("evening", "2026-12-14T19:00:00"),
      ],
      "2026-12-14"
    );
    expect(groups.map((group) => [group.label, group.chats.map((c) => c.id)])).toEqual([
      ["Today", ["evening", "morning"]],
      ["Earlier", ["old"]],
    ]);
  });

  it("finds the newest brief", () => {
    const briefs = [
      chat("b1", "2026-12-07T14:00:00", { kind: "brief", weekOf: "2026-11-30" }),
      chat("b2", "2026-12-14T14:00:00", { kind: "brief", weekOf: "2026-12-07" }),
      chat("c", "2026-12-14T15:00:00"),
    ];
    expect(latestBrief(briefs)?.id).toBe("b2");
    expect(latestBrief([chat("c", "2026-12-14T15:00:00")])).toBeNull();
  });
});

describe("spendingByDayChart", () => {
  const block: AdvisorSpendingByDayBlock = {
    kind: "spending_by_day",
    title: "Spending by day",
    month: "2026-12",
    previousMonth: "2026-11",
    dailyCents: [1000, 2000, 3000],
    previousDailyCents: Array.from({ length: 30 }, (_, day) => (day + 1) * 1000),
    projectedCents: 30_000,
  };

  it("draws the estimate from the last day so far to the quoted total", () => {
    const chart = spendingByDayChart(block);
    expect(chart.projected).not.toBeNull();
    const points = chart.projected!.split(" ");
    expect(points[0]).toBe(chart.current.split(" ").at(-1));
    expect(points.at(-1)!.startsWith("100.00,")).toBe(true);
    expect(chart.projectedEnd!.y).toBeLessThan(chart.currentEnd.y);
  });

  it("draws no estimate for a finished month", () => {
    expect(spendingByDayChart({ ...block, projectedCents: null }).projected).toBeNull();
  });
});

describe("starterQuestions", () => {
  it("asks about the month's gap when there is one", () => {
    const [first] = starterQuestions({
      name: "December",
      previousName: "November",
      differenceCents: 33_100,
    });
    expect(first!.question).toBe("Why is December $331 ahead of November?");
    expect(
      starterQuestions({ name: "December", previousName: "November", differenceCents: -5_000 })[0]!
        .question
    ).toBe("Why is December $50 behind November?");
    expect(starterQuestions(null)).toHaveLength(3);
  });
});
