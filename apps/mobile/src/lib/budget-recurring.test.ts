import { describe, expect, it } from "vitest";

import {
  alertText,
  cadenceLabel,
  chargeBars,
  dateLabel,
  dueLabel,
  groupByKind,
  recurringAmount,
  seriesActions,
  seriesDetail,
  seriesTiming,
  statusLabel,
  upcomingAmount,
} from "./budget-recurring";
import type { RecurringAlert, RecurringCharge, RecurringSeries } from "./budget-types";

const TODAY = "2026-12-15";

function series(overrides: Partial<RecurringSeries> = {}): RecurringSeries {
  return {
    id: "s1",
    name: "Streamflix",
    kind: "subscription",
    status: "active",
    decidedBy: "detection",
    cadence: "monthly",
    amountKind: "fixed",
    typicalAmountCents: 1_599,
    monthlyAmountCents: 1_599,
    firstChargeDate: "2026-01-03",
    lastChargeDate: "2026-12-03",
    nextExpectedDate: "2027-01-03",
    missedCycles: 0,
    mayHaveEnded: false,
    logoUrl: null,
    website: null,
    accountName: "Credit card",
    reviewReason: null,
    ...overrides,
  };
}

function alert(overrides: Partial<RecurringAlert> = {}): RecurringAlert {
  return {
    id: "a1",
    seriesId: "s1",
    seriesName: "Streamflix",
    logoUrl: null,
    kind: "price_change",
    date: "2026-12-03",
    previousAmountCents: 1_599,
    newAmountCents: 1_799,
    expectedDate: null,
    ...overrides,
  };
}

describe("alertText", () => {
  it("says which way a price went", () => {
    expect(alertText(alert())).toBe("Streamflix went up: $15.99 → $17.99");
    expect(alertText(alert({ previousAmountCents: 1_799, newAmountCents: 1_599 }))).toBe(
      "Streamflix went down: $17.99 → $15.99"
    );
  });

  it("names a missed charge's expected date", () => {
    expect(
      alertText(
        alert({
          kind: "missed_charge",
          seriesName: "PowerGym",
          date: "2026-12-08",
          expectedDate: "2026-12-01",
          previousAmountCents: null,
          newAmountCents: null,
        })
      )
    ).toBe("PowerGym didn't charge on 1 Dec");
  });

  it("announces a new subscription", () => {
    expect(alertText(alert({ kind: "new_subscription", seriesName: "Tunewave" }))).toBe(
      "New subscription: Tunewave"
    );
  });

  it("still reads without a price change's amounts", () => {
    expect(alertText(alert({ previousAmountCents: null }))).toBe("Streamflix changed its price");
  });
});

describe("recurringAmount", () => {
  it("hedges a variable amount", () => {
    expect(recurringAmount(series())).toBe("$15.99");
    expect(recurringAmount(series({ amountKind: "variable", typicalAmountCents: 8_420 }))).toBe(
      "about $84.20"
    );
  });
});

describe("cadenceLabel", () => {
  it("reads each cadence", () => {
    expect(cadenceLabel("biweekly")).toBe("Every 2 weeks");
    expect(cadenceLabel("yearly")).toBe("Yearly");
  });
});

describe("dueLabel", () => {
  it("counts days for the coming week, then gives the date", () => {
    expect(dueLabel("2026-12-15", "2026-12-15")).toBe("Today");
    expect(dueLabel("2026-12-16", "2026-12-15")).toBe("Tomorrow");
    expect(dueLabel("2026-12-20", "2026-12-15")).toBe("In 5 days");
    expect(dueLabel("2027-01-03", "2026-12-15")).toBe("3 Jan");
    expect(dueLabel("2027-11-25", "2026-12-15")).toBe("25 Nov 2027");
  });
});

describe("dateLabel", () => {
  it("adds the year to a date half a year or more away in another year", () => {
    expect(dateLabel("2027-01-03", TODAY)).toBe("3 Jan");
    expect(dateLabel("2027-11-25", TODAY)).toBe("25 Nov 2027");
    expect(dateLabel("2026-02-01", TODAY)).toBe("1 Feb");
    expect(dateLabel("2025-11-25", TODAY)).toBe("25 Nov 2025");
  });
});

describe("upcomingAmount", () => {
  it("hedges a charge whose series varies", () => {
    const all = [series({ id: "power", amountKind: "variable" }), series({ id: "tv" })];
    expect(upcomingAmount({ seriesId: "power", amountCents: 7_930 }, all)).toBe("about $79.30");
    expect(upcomingAmount({ seriesId: "tv", amountCents: 1_599 }, all)).toBe("$15.99");
    expect(upcomingAmount({ seriesId: "gone", amountCents: 1_599 }, all)).toBe("$15.99");
  });
});

describe("groupByKind", () => {
  it("puts subscriptions, bills, loans and other in that order, leaving out empty kinds", () => {
    const groups = groupByKind([
      series({ id: "loan", kind: "loan" }),
      series({ id: "gym" }),
      series({ id: "power", kind: "bill" }),
      series({ id: "tv" }),
    ]);
    expect(groups.map((group) => group.title)).toEqual(["Subscriptions", "Bills", "Loans"]);
    expect(groups[0]!.items.map((item) => item.id)).toEqual(["gym", "tv"]);
  });

  it("is empty with nothing recurring", () => {
    expect(groupByKind([])).toEqual([]);
  });
});

describe("seriesDetail", () => {
  it("shows the next charge of a running series", () => {
    expect(seriesDetail(series(), TODAY)).toBe("Monthly · next 3 Jan");
    expect(seriesDetail(series({ cadence: "yearly", nextExpectedDate: "2027-11-25" }), TODAY)).toBe(
      "Yearly · next 25 Nov 2027"
    );
  });

  it("shows the last charge and the misses of one that may have ended", () => {
    expect(seriesDetail(series({ mayHaveEnded: true, missedCycles: 2 }), TODAY)).toBe(
      "Monthly · last 3 Dec · 2 missed"
    );
  });

  it("shows a late charge", () => {
    expect(seriesDetail(series({ missedCycles: 1, nextExpectedDate: "2026-12-05" }), TODAY)).toBe(
      "Monthly · due 5 Dec, not charged"
    );
  });

  it("shows the last charge of a cancelled one", () => {
    expect(seriesDetail(series({ status: "cancelled" }), TODAY)).toBe("Monthly · last 3 Dec");
  });
});

describe("seriesTiming", () => {
  it("gives the next charge and the monthly cost of a running series", () => {
    expect(seriesTiming(series({ cadence: "yearly", monthlyAmountCents: 1_000 }), TODAY)).toBe(
      "Next 3 Jan · $10.00 a month"
    );
  });

  it("says a late charge has not come", () => {
    expect(seriesTiming(series({ missedCycles: 1, nextExpectedDate: "2026-12-05" }), TODAY)).toBe(
      "Due 5 Dec, not charged yet · last charged 3 Dec"
    );
  });

  it("gives the last charge of one that stopped", () => {
    expect(seriesTiming(series({ status: "cancelled" }), TODAY)).toBe("Last charged 3 Dec");
    expect(seriesTiming(series({ mayHaveEnded: true, missedCycles: 2 }), TODAY)).toBe(
      "Last charged 3 Dec"
    );
  });
});

describe("seriesActions", () => {
  it("offers what changes a series' status", () => {
    expect(seriesActions("active").map((action) => action.status)).toEqual([
      "cancelled",
      "not_recurring",
    ]);
    expect(seriesActions("unsure").map((action) => action.status)).toEqual([
      "active",
      "not_recurring",
    ]);
    expect(seriesActions("cancelled").map((action) => action.status)).toEqual([
      "active",
      "not_recurring",
    ]);
    expect(seriesActions("not_recurring").map((action) => action.status)).toEqual(["active"]);
  });
});

describe("statusLabel", () => {
  it("says nothing for a running series", () => {
    expect(statusLabel(series())).toBeNull();
    expect(statusLabel(series({ mayHaveEnded: true }))).toBe("May have ended");
    expect(statusLabel(series({ status: "unsure" }))).toBe("Needs your review");
  });
});

describe("chargeBars", () => {
  const charge = (date: string, amountCents: number): RecurringCharge => ({
    transactionId: date,
    date,
    amountCents,
    description: "",
    accountName: "Checking",
  });

  it("shows the newest charges oldest first, against the largest", () => {
    const bars = chargeBars(
      [charge("2026-12-01", 5_000), charge("2026-11-01", 10_000), charge("2026-10-01", 2_500)],
      2
    );
    expect(bars).toEqual([
      { date: "2026-11-01", amountCents: 10_000, fraction: 1 },
      { date: "2026-12-01", amountCents: 5_000, fraction: 0.5 },
    ]);
  });

  it("is empty without charges", () => {
    expect(chargeBars([])).toEqual([]);
  });
});
