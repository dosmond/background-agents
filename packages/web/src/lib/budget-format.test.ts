import { describe, expect, it } from "vitest";
import {
  dayHeading,
  formatCents,
  formatCompactCents,
  formatDifference,
  formatLongDate,
  formatMonthName,
  formatMonthTick,
  formatRelative,
  formatSignedCents,
  formatWholeCents,
  localIsoDate,
  shortDay,
} from "./budget-format";

describe("money", () => {
  it("shows cents, a true minus sign, and a plus on money in when asked", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(-1840)).toBe("−$18.40");
    expect(formatSignedCents(60000)).toBe("+$600.00");
    expect(formatSignedCents(-447)).toBe("−$4.47");
    expect(formatSignedCents(0)).toBe("$0.00");
  });

  it("rounds totals to whole dollars and compacts axis labels", () => {
    expect(formatWholeCents(294150)).toBe("$2,942");
    expect(formatWholeCents(-135000)).toBe("−$1,350");
    expect(formatCompactCents(6_200_000)).toBe("$62K");
    expect(formatCompactCents(-150_000)).toBe("−$1.5K");
  });

  it("names a difference, calling a rounding error the same", () => {
    expect(formatDifference(8800)).toBe("+$88");
    expect(formatDifference(-1240)).toBe("−$12");
    expect(formatDifference(40)).toBe("Same");
  });
});

describe("dates", () => {
  const today = "2026-12-14";

  it("names recent days the way the list does", () => {
    expect(dayHeading("2026-12-14", today)).toEqual({
      label: "Today",
      detail: "Monday 14 December",
    });
    expect(dayHeading("2026-12-13", today)).toEqual({
      label: "Yesterday",
      detail: "Sunday 13 December",
    });
    expect(dayHeading("2026-12-12", today)).toEqual({ label: "Saturday", detail: "12 December" });
    expect(dayHeading("2026-12-01", today)).toEqual({ label: "Tuesday 1 December", detail: null });
  });

  it("uses a short day inside sentences", () => {
    expect(shortDay("2026-12-14", today)).toBe("Today");
    expect(shortDay("2026-12-13", today)).toBe("Yesterday");
    expect(shortDay("2026-12-12", today)).toBe("12 December");
    expect(shortDay("2026-11-02", today)).toBe("Monday 2 November");
  });

  it("formats months and long dates", () => {
    expect(formatLongDate("2026-12-14")).toBe("Monday 14 December");
    expect(formatMonthName("2026-11")).toBe("November");
    expect(formatMonthTick("2026-03")).toBe("Mar");
    expect(formatMonthTick("2026-01")).toBe("Jan 2026");
  });

  it("reads the viewer's own date and says how long ago something was", () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
    const now = new Date("2026-12-14T12:00:00Z");
    expect(formatRelative("2026-12-14T11:59:30Z", now)).toBe("just now");
    expect(formatRelative("2026-12-14T11:55:00Z", now)).toBe("5 minutes ago");
    expect(formatRelative("2026-12-14T11:00:00Z", now)).toBe("1 hour ago");
    expect(formatRelative("2026-12-11T12:00:00Z", now)).toBe("3 days ago");
  });
});
