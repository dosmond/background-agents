import { describe, expect, it } from "vitest";
import type { ApiRecurringAlert, ApiRecurringSeries } from "@open-inspect/budget-advisor/api-types";
import {
  alertSentence,
  chargeDate,
  dueAmount,
  dueDay,
  groupByKind,
  groupUpcoming,
  hasRecurring,
  nextChargeText,
  recurringAmount,
  recurringAmountPer,
} from "./budget-recurring";

function series(overrides: Partial<ApiRecurringSeries>): ApiRecurringSeries {
  return {
    id: "s-1",
    name: "Streamflix",
    kind: "subscription",
    status: "active",
    decidedBy: "claude",
    cadence: "monthly",
    amountKind: "fixed",
    typicalAmountCents: 1799,
    monthlyAmountCents: 1799,
    firstChargeDate: "2026-01-12",
    lastChargeDate: "2026-12-12",
    nextExpectedDate: "2027-01-12",
    missedCycles: 0,
    mayHaveEnded: false,
    logoUrl: null,
    website: null,
    accountName: "Rewards Card",
    reviewReason: null,
    ...overrides,
  };
}

function alert(overrides: Partial<ApiRecurringAlert>): ApiRecurringAlert {
  return {
    id: "a-1",
    seriesId: "s-1",
    seriesName: "Streamflix",
    logoUrl: null,
    kind: "price_change",
    date: "2026-12-12",
    previousAmountCents: 1599,
    newAmountCents: 1799,
    expectedDate: null,
    ...overrides,
  };
}

describe("recurring amounts", () => {
  it("writes a fixed amount exactly and a variable one roughly", () => {
    expect(recurringAmount(series({}))).toBe("$17.99");
    expect(recurringAmountPer(series({}))).toBe("$17.99 a month");
    const power = series({ amountKind: "variable", typicalAmountCents: 9640, cadence: "monthly" });
    expect(recurringAmount(power)).toBe("about $96");
    expect(recurringAmountPer(series({ cadence: "yearly", typicalAmountCents: 9999 }))).toBe(
      "$99.99 a year"
    );
  });
});

describe("alertSentence", () => {
  it("says what changed", () => {
    expect(alertSentence(alert({}), undefined)).toBe(
      "Streamflix went up: $15.99 → $17.99 on 12 December"
    );
    expect(
      alertSentence(alert({ previousAmountCents: 1799, newAmountCents: 1599 }), undefined)
    ).toBe("Streamflix went down: $17.99 → $15.99 on 12 December");
    expect(
      alertSentence(
        alert({
          kind: "missed_charge",
          seriesName: "PowerGym",
          expectedDate: "2026-12-05",
          previousAmountCents: null,
          newAmountCents: null,
        }),
        undefined
      )
    ).toBe("PowerGym didn't charge — due around 5 December");
  });

  it("gives a new subscription's amount when the series is known", () => {
    const tunewave = alert({ kind: "new_subscription", seriesName: "Tunewave" });
    expect(alertSentence(tunewave, series({ name: "Tunewave", typicalAmountCents: 1099 }))).toBe(
      "New subscription: Tunewave, $10.99 a month"
    );
    expect(alertSentence(tunewave, undefined)).toBe("New subscription: Tunewave");
  });
});

describe("dueAmount", () => {
  it("rounds a charge from a bill that varies", () => {
    const item = {
      seriesId: "s-power",
      name: "City Power and Light",
      date: "2026-12-20",
      amountCents: 7930,
      logoUrl: null,
      accountName: null,
    };
    expect(dueAmount(item, [])).toBe("$79.30");
    expect(dueAmount(item, [series({ id: "s-power", amountKind: "variable" })])).toBe("about $79");
  });
});

describe("grouping", () => {
  it("groups by kind in order, biggest first, leaving empty kinds out", () => {
    const groups = groupByKind([
      series({ id: "a", name: "Tunewave", monthlyAmountCents: 1099 }),
      series({ id: "b", name: "Rent", kind: "bill", monthlyAmountCents: 185000 }),
      series({ id: "c", name: "Streamflix", monthlyAmountCents: 1799 }),
    ]);
    expect(groups.map((group) => group.label)).toEqual(["Subscriptions", "Bills"]);
    expect(groups[0]!.items.map((item) => item.name)).toEqual(["Streamflix", "Tunewave"]);
  });

  it("groups upcoming charges by day, soonest first", () => {
    const due = (seriesId: string, date: string) => ({
      seriesId,
      name: seriesId,
      date,
      amountCents: 100,
      logoUrl: null,
      accountName: null,
    });
    const days = groupUpcoming([
      due("b", "2026-12-20"),
      due("a", "2026-12-16"),
      due("c", "2026-12-20"),
    ]);
    expect(days.map((day) => [day.date, day.items.map((item) => item.seriesId)])).toEqual([
      ["2026-12-16", ["a"]],
      ["2026-12-20", ["b", "c"]],
    ]);
  });
});

describe("dates", () => {
  it("names a due day from today", () => {
    expect(dueDay("2026-12-15", "2026-12-15")).toBe("Today");
    expect(dueDay("2026-12-16", "2026-12-15")).toBe("Tomorrow");
    expect(dueDay("2027-01-02", "2026-12-15")).toBe("2 January");
  });

  it("says when a payment is next due, or that it was missed", () => {
    const today = "2026-12-15";
    expect(nextChargeText(series({ nextExpectedDate: "2027-01-12" }), today)).toBe(
      "Next 12 January"
    );
    expect(nextChargeText(series({ nextExpectedDate: "2027-11-25" }), today)).toBe(
      "Next 25 November 2027"
    );
    expect(nextChargeText(series({ nextExpectedDate: "2026-12-05" }), today)).toBe(
      "Missed 5 December"
    );
  });

  it("gives a charge's year only outside this one", () => {
    expect(chargeDate("2026-03-01", "2026-12-15")).toBe("1 March");
    expect(chargeDate("2025-03-01", "2026-12-15")).toBe("1 March 2025");
  });
});

describe("hasRecurring", () => {
  it("counts payments Claude is still reviewing", () => {
    const none = { series: [], review: [], cancelled: [], alerts: [], reviewingCount: 0 };
    expect(hasRecurring(none)).toBe(false);
    expect(hasRecurring({ ...none, reviewingCount: 2 })).toBe(true);
  });
});
