// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ApiRecurringAlert,
  ApiRecurringSeries,
  RecurringResponse,
  RecurringSeriesResponse,
} from "@open-inspect/budget-advisor/api-types";
import type * as UseBudget from "@/hooks/use-budget";
import { BudgetRecurring } from "./budget-recurring";

expect.extend(matchers);
// Radix Select measures itself with ResizeObserver, which jsdom lacks.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  list: undefined as unknown,
  listToday: [] as string[],
  detail: undefined as unknown,
  detailIds: [] as unknown[],
  updateRecurringSeries: vi.fn(),
  dismissRecurringAlert: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace, push: vi.fn() }),
  usePathname: () => "/budget/recurring",
  useSearchParams: () => state.params,
}));
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    scroll: _scroll,
    ...props
  }: {
    children: ReactNode;
    href: string;
    scroll?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/use-budget", async (importOriginal) => ({
  ...(await importOriginal<typeof UseBudget>()),
  useBudgetRecurring: (today: string) => {
    state.listToday.push(today);
    return { data: state.list, error: undefined, loading: false };
  },
  useBudgetRecurringSeries: (id: string | null) => {
    state.detailIds.push(id);
    return { data: state.detail, error: undefined };
  },
  useBudgetActions: () => ({
    updateRecurringSeries: state.updateRecurringSeries,
    dismissRecurringAlert: state.dismissRecurringAlert,
  }),
}));

const TODAY = "2026-12-15";

function series(overrides: Partial<ApiRecurringSeries>): ApiRecurringSeries {
  return {
    id: "s-streamflix",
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
    reviewReason: "A video streaming subscription.",
    ...overrides,
  };
}

const STREAMFLIX = series({});
const TUNEWAVE = series({
  id: "s-tunewave",
  name: "Tunewave",
  typicalAmountCents: 1099,
  monthlyAmountCents: 1099,
  nextExpectedDate: "2026-12-28",
});
const POWERGYM = series({
  id: "s-gym",
  name: "PowerGym",
  typicalAmountCents: 4500,
  monthlyAmountCents: 4500,
  missedCycles: 2,
  mayHaveEnded: true,
});
const POWER = series({
  id: "s-power",
  name: "City Power and Light",
  kind: "bill",
  amountKind: "variable",
  typicalAmountCents: 9640,
  monthlyAmountCents: 9640,
  decidedBy: "owner",
  nextExpectedDate: "2026-12-20",
});
const PAWS = series({
  id: "s-paws",
  name: "Paws and Whiskers",
  kind: "other",
  status: "unsure",
  typicalAmountCents: 4210,
  reviewReason: "A pet shop charged about monthly: could be a plan, or just regular visits.",
});
const OLD_GYM = series({
  id: "s-old",
  name: "Old Gym",
  status: "cancelled",
  decidedBy: "owner",
  lastChargeDate: "2026-08-03",
});

function alert(overrides: Partial<ApiRecurringAlert>): ApiRecurringAlert {
  return {
    id: "a-price",
    seriesId: STREAMFLIX.id,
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

const ALERTS: ApiRecurringAlert[] = [
  alert({}),
  alert({
    id: "a-missed",
    seriesId: POWERGYM.id,
    seriesName: "PowerGym",
    kind: "missed_charge",
    date: "2026-12-08",
    previousAmountCents: null,
    newAmountCents: null,
    expectedDate: "2026-12-05",
  }),
  alert({
    id: "a-new",
    seriesId: TUNEWAVE.id,
    seriesName: "Tunewave",
    kind: "new_subscription",
    previousAmountCents: null,
    newAmountCents: null,
  }),
];

function listResponse(overrides: Partial<RecurringResponse> = {}): RecurringResponse {
  return {
    monthlyTotalCents: 1799 + 1099 + 9640,
    upcoming: {
      days: 30,
      totalCents: 9640 + 1099,
      items: [
        {
          seriesId: TUNEWAVE.id,
          name: "Tunewave",
          date: "2026-12-28",
          amountCents: 1099,
          logoUrl: null,
          accountName: "Rewards Card",
        },
        {
          seriesId: POWER.id,
          name: "City Power and Light",
          date: "2026-12-16",
          amountCents: 9640,
          logoUrl: null,
          accountName: "Everyday Checking",
        },
      ],
    },
    alerts: ALERTS,
    review: [PAWS],
    reviewingCount: 2,
    series: [STREAMFLIX, TUNEWAVE, POWERGYM, POWER],
    cancelled: [OLD_GYM],
    ...overrides,
  };
}

const STREAMFLIX_DETAIL: RecurringSeriesResponse = {
  series: STREAMFLIX,
  charges: [
    {
      transactionId: "t-3",
      date: "2026-12-12",
      amountCents: 1799,
      description: "STREAMFLIX.COM",
      accountName: "Rewards Card",
    },
    {
      transactionId: "t-2",
      date: "2026-11-12",
      amountCents: 1599,
      description: "STREAMFLIX.COM",
      accountName: "Rewards Card",
    },
    {
      transactionId: "t-1",
      date: "2025-12-12",
      amountCents: 1599,
      description: "STREAMFLIX.COM",
      accountName: "Rewards Card",
    },
  ],
  alerts: [ALERTS[0]!],
};

function renderPage(search = "") {
  state.params = new URLSearchParams(search);
  return render(<BudgetRecurring today={TODAY} />);
}

function region(name: string) {
  return within(screen.getByRole("region", { name }));
}

beforeEach(() => {
  state.replace.mockReset();
  state.updateRecurringSeries.mockReset().mockResolvedValue({ ok: true });
  state.dismissRecurringAlert.mockReset().mockResolvedValue({ ok: true });
  state.list = listResponse();
  state.listToday = [];
  state.detail = STREAMFLIX_DETAIL;
  state.detailIds = [];
});
afterEach(cleanup);

describe("BudgetRecurring", () => {
  it("shows the totals, alerts, review, upcoming charges and every payment by kind", () => {
    renderPage();
    expect(state.listToday.at(-1)).toBe(TODAY);

    expect(screen.getByText("Recurring a month")).toBeInTheDocument();
    expect(screen.getByText("$125")).toBeInTheDocument();
    expect(screen.getByText("Across 3 payments.")).toBeInTheDocument();
    expect(screen.getByText("Due in the next 30 days")).toBeInTheDocument();
    expect(screen.getByText("2 payments.")).toBeInTheDocument();

    const alerts = region("Alerts");
    expect(
      alerts.getByRole("link", { name: "Streamflix went up: $15.99 → $17.99 on 12 December" })
    ).toHaveAttribute("href", "/budget/recurring?open=s-streamflix");
    expect(alerts.getByText("PowerGym didn't charge — due around 5 December")).toBeInTheDocument();
    expect(alerts.getByText("New subscription: Tunewave, $10.99 a month")).toBeInTheDocument();
    expect(alerts.getAllByRole("button", { name: /^I cancelled/ })).toHaveLength(1);

    const review = region("Needs your review");
    expect(review.getByText(PAWS.reviewReason!)).toBeInTheDocument();
    expect(review.getByText("Claude is reviewing 2 more.")).toBeInTheDocument();

    const upcoming = region("Upcoming");
    const rows = upcoming.getAllByRole("link").map((link) => link.textContent);
    expect(rows).toEqual(["City Power and Light", "Tunewave"]);
    expect(upcoming.getByText("Tomorrow")).toBeInTheDocument();
    expect(upcoming.getByRole("row", { name: /City Power and Light/ })).toHaveTextContent(
      "about $96"
    );
    expect(upcoming.getByRole("row", { name: /Tunewave/ })).toHaveTextContent("$10.99");
    expect(upcoming.getByText("28 December")).toBeInTheDocument();

    const all = region("All recurring payments");
    const subscriptions = within(all.getByRole("table", { name: "Subscriptions" }));
    expect(
      subscriptions
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.textContent)
    ).toEqual([
      expect.stringContaining("PowerGym"),
      expect.stringContaining("Streamflix"),
      expect.stringContaining("Tunewave"),
    ]);
    const gym = subscriptions.getByRole("row", { name: /PowerGym/ });
    expect(within(gym).getByText("May have ended")).toBeInTheDocument();
    const streamflix = subscriptions.getByRole("row", { name: /Streamflix/ });
    expect(streamflix).toHaveTextContent("Monthly · Next 12 January");
    expect(within(streamflix).getByText("Claude")).toBeInTheDocument();

    const bills = within(all.getByRole("table", { name: "Bills" }));
    const power = bills.getByRole("row", { name: /City Power and Light/ });
    expect(power).toHaveTextContent("about $96");
    expect(within(power).queryByText("Claude")).not.toBeInTheDocument();
  });

  it("keeps cancelled payments folded away until asked", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByText("Old Gym")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancelled (1)" }));
    expect(screen.getByRole("link", { name: "Old Gym" })).toHaveAttribute(
      "href",
      "/budget/recurring?open=s-old"
    );
    expect(screen.getByText("Monthly · Last charged 3 August")).toBeInTheDocument();
  });

  it("dismisses an alert, and marks a missed charge cancelled", async () => {
    const user = userEvent.setup();
    renderPage();
    const alerts = region("Alerts");
    await user.click(
      alerts.getByRole("button", {
        name: "Dismiss: Streamflix went up: $15.99 → $17.99 on 12 December",
      })
    );
    expect(state.dismissRecurringAlert).toHaveBeenCalledWith("a-price");

    await user.click(alerts.getByRole("button", { name: "I cancelled PowerGym" }));
    expect(state.updateRecurringSeries).toHaveBeenCalledWith("s-gym", { status: "cancelled" });
  });

  it("shows the server's message when a dismissal fails", async () => {
    const { BudgetRequestError } = await vi.importActual<typeof UseBudget>("@/hooks/use-budget");
    state.dismissRecurringAlert.mockRejectedValue(
      new BudgetRequestError("No such alert", 404, undefined)
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getAllByRole("button", { name: /^Dismiss/ })[0]!);
    expect(await region("Alerts").findByRole("alert")).toHaveTextContent("No such alert");
  });

  it("confirms or rejects a payment Claude could not decide on", async () => {
    const user = userEvent.setup();
    renderPage();
    const review = region("Needs your review");
    await user.click(review.getByRole("button", { name: "Paws and Whiskers is recurring" }));
    expect(state.updateRecurringSeries).toHaveBeenLastCalledWith("s-paws", { status: "active" });
    await user.click(review.getByRole("button", { name: "Paws and Whiskers is not recurring" }));
    expect(state.updateRecurringSeries).toHaveBeenLastCalledWith("s-paws", {
      status: "not_recurring",
    });
  });

  it("says when nothing has been found, and when Claude is still looking", () => {
    state.list = listResponse({
      monthlyTotalCents: 0,
      upcoming: { days: 30, totalCents: 0, items: [] },
      alerts: [],
      review: [],
      reviewingCount: 0,
      series: [],
      cancelled: [],
    });
    const { rerender } = renderPage();
    expect(screen.getByRole("heading", { name: "No recurring payments yet" })).toBeInTheDocument();

    state.list = { ...(state.list as RecurringResponse), reviewingCount: 3 };
    rerender(<BudgetRecurring today={TODAY} />);
    expect(screen.getByText("Claude is reviewing 3 payments Budget found.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Needs your review" })).not.toBeInTheDocument();
  });
});

describe("RecurringDetail", () => {
  function panel() {
    return within(screen.getByRole("complementary"));
  }

  it("shows the payment, Claude's reason, its alerts and its charges", () => {
    renderPage("open=s-streamflix");
    expect(state.detailIds.at(-1)).toBe("s-streamflix");
    const detail = panel();
    expect(detail.getByRole("heading", { name: "Streamflix" })).toBeInTheDocument();
    expect(detail.getByText("Subscription · Monthly · Rewards Card")).toBeInTheDocument();
    expect(detail.getByText("A video streaming subscription.")).toBeInTheDocument();
    expect(
      detail.getByText("Streamflix went up: $15.99 → $17.99 on 12 December")
    ).toBeInTheDocument();
    const charges = within(detail.getByRole("table", { name: "Every charge, newest first" }));
    expect(
      charges
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.textContent)
    ).toEqual([
      "12 DecemberRewards Card$17.99",
      "12 NovemberRewards Card$15.99",
      "12 December 2025Rewards Card$15.99",
    ]);
    expect(detail.getByRole("figure")).toHaveTextContent(
      "The last 3 charges, oldest first: 2025-12-12: $15.99, 2026-11-12: $15.99, 2026-12-12: $17.99."
    );
    // An active payment offers the other two answers, not the one it already has.
    expect(detail.queryByRole("button", { name: "Recurring" })).not.toBeInTheDocument();
  });

  it("saves a new name and kind", async () => {
    const user = userEvent.setup();
    renderPage("open=s-streamflix");
    const detail = panel();
    expect(detail.getByRole("button", { name: "Save changes" })).toBeDisabled();
    const name = detail.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "  Streamflix   Premium ");
    await user.click(detail.getByRole("combobox", { name: "Kind" }));
    await user.click(screen.getByRole("option", { name: "Other" }));
    await user.click(detail.getByRole("button", { name: "Save changes" }));
    expect(state.updateRecurringSeries).toHaveBeenCalledWith("s-streamflix", {
      name: "Streamflix Premium",
      kind: "other",
    });
    expect(await detail.findByRole("status")).toHaveTextContent("Saved.");
  });

  it("marks a payment cancelled or not recurring, and a cancelled one recurring again", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPage("open=s-streamflix");
    await user.click(panel().getByRole("button", { name: "Cancelled" }));
    expect(state.updateRecurringSeries).toHaveBeenLastCalledWith("s-streamflix", {
      status: "cancelled",
    });
    await user.click(panel().getByRole("button", { name: "Not recurring" }));
    expect(state.updateRecurringSeries).toHaveBeenLastCalledWith("s-streamflix", {
      status: "not_recurring",
    });

    state.detail = { series: OLD_GYM, charges: [], alerts: [] };
    rerender(<BudgetRecurring today={TODAY} />);
    expect(
      panel().getByText("You decided this one; Budget leaves it as you set it.")
    ).toBeInTheDocument();
    expect(panel().queryByRole("button", { name: "Cancelled" })).not.toBeInTheDocument();
    await user.click(panel().getByRole("button", { name: "Recurring" }));
    expect(state.updateRecurringSeries).toHaveBeenLastCalledWith("s-old", { status: "active" });
  });

  it("closes back to the list", async () => {
    const user = userEvent.setup();
    renderPage("open=s-streamflix");
    await user.click(panel().getByRole("button", { name: "Close" }));
    expect(state.replace).toHaveBeenCalledWith("/budget/recurring", { scroll: false });
  });
});
