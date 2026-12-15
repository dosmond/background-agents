// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiInstitution, InstitutionsResponse } from "@open-inspect/budget-advisor/api-types";
import type * as UseBudget from "@/hooks/use-budget";
import { BudgetRequestError } from "@/hooks/use-budget";
import { loadPendingLink, savePendingLink } from "@/lib/budget-pending-link";
import { BudgetAccounts } from "./budget-accounts";
import { OAuthReturn } from "./oauth-return";

expect.extend(matchers);
// Radix Switch measures itself with ResizeObserver, which jsdom lacks.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const state = vi.hoisted(() => ({
  institutions: undefined as unknown,
  actions: {
    setAccountHidden: vi.fn(),
    syncInstitution: vi.fn(),
    resetSandboxLogin: vi.fn(),
    disconnectInstitution: vi.fn(),
    createLinkToken: vi.fn(),
    exchangePublicToken: vi.fn(),
    refresh: vi.fn(),
  },
  launcher: undefined as
    | undefined
    | {
        token: string;
        receivedRedirectUri?: string;
        onSuccess: (publicToken: string | null, institutionName: string | null) => void;
        onExit: () => void;
      },
  replace: vi.fn(),
}));

vi.mock("@/hooks/use-budget", async (importOriginal) => ({
  ...(await importOriginal<typeof UseBudget>()),
  useBudgetAccess: () => ({ allowed: true, loading: false }),
  useBudgetInstitutions: () => ({ data: state.institutions, error: undefined }),
  useBudgetActions: () => state.actions,
}));
vi.mock("@/hooks/use-now", () => ({ useNow: () => Date.parse("2026-12-14T12:00:00Z") }));
vi.mock("@/components/sidebar-layout", () => ({
  useSidebarContext: () => ({ showsPageSidebarControls: false }),
  CollapsedSidebarControls: () => null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/budget/accounts",
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("./plaid-link-launcher", () => ({
  PlaidLinkLauncher: (props: NonNullable<typeof state.launcher>) => {
    state.launcher = props;
    return null;
  },
}));

function institution(overrides: Partial<ApiInstitution>): ApiInstitution {
  return {
    id: "inst-bank",
    name: "Demo Bank",
    status: "ok",
    lastSyncedAt: "2026-12-14T10:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    isStale: false,
    lastRun: null,
    accounts: [
      {
        id: "acc-checking",
        name: "Everyday Checking",
        officialName: null,
        type: "depository",
        subtype: null,
        mask: "1234",
        currentBalanceCents: 420000,
        availableBalanceCents: null,
        isHidden: false,
      },
    ],
    ...overrides,
  };
}

function withInstitutions(
  institutions: ApiInstitution[],
  {
    slotsUsed = institutions.length,
    plaidEnvironment = "production",
  }: { slotsUsed?: number; plaidEnvironment?: InstitutionsResponse["plaidEnvironment"] } = {}
) {
  state.institutions = {
    institutions,
    slotsUsed,
    slotLimit: 10,
    plaidEnvironment,
  } satisfies InstitutionsResponse;
}

beforeEach(() => {
  for (const action of Object.values(state.actions))
    action.mockReset().mockResolvedValue({ ok: true });
  state.launcher = undefined;
  state.replace.mockReset();
  sessionStorage.clear();
  withInstitutions([
    institution({}),
    institution({
      id: "inst-card",
      name: "Demo Card Co",
      status: "needs_repair",
      lastSyncedAt: "2026-12-11T12:00:00Z",
      accounts: [],
    }),
  ]);
});
afterEach(cleanup);

function section(name: string) {
  return within(screen.getByRole("region", { name }));
}

describe("BudgetAccounts", () => {
  it("shows the totals, each connection, and the connections used", () => {
    render(<BudgetAccounts />);
    expect(screen.getByText("You own").nextElementSibling).toHaveTextContent("$4,200");
    expect(screen.getByText("You owe").nextElementSibling).toHaveTextContent("$0");
    expect(screen.getByText("Across 1 account.")).toBeInTheDocument();
    expect(section("Demo Bank").getByText("Last synced 2 hours ago.")).toBeInTheDocument();
    expect(section("Demo Bank").getByText("Ending 1234")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Connections used" })).toHaveAttribute(
      "aria-valuenow",
      "2"
    );
    expect(screen.getByText("2 of 10 used")).toBeInTheDocument();
  });

  it("offers to expire a working sign-in against Plaid's sandbox only", async () => {
    const { unmount } = render(<BudgetAccounts />);
    expect(screen.queryByRole("button", { name: "Expire sign-in (test)" })).toBeNull();
    unmount();

    withInstitutions(
      [
        institution({}),
        institution({ id: "inst-card", name: "Demo Card Co", status: "needs_repair" }),
      ],
      { plaidEnvironment: "sandbox" }
    );
    render(<BudgetAccounts />);
    expect(
      section("Demo Card Co").queryByRole("button", { name: "Expire sign-in (test)" })
    ).toBeNull();
    await userEvent.click(
      section("Demo Bank").getByRole("button", { name: "Expire sign-in (test)" })
    );
    expect(state.actions.resetSandboxLogin).toHaveBeenCalledWith("inst-bank");
  });

  it("offers Repair sign-in only where the sign-in needs it", async () => {
    render(<BudgetAccounts />);
    expect(section("Demo Bank").queryByRole("button", { name: "Repair sign-in" })).toBeNull();
    const card = section("Demo Card Co");
    expect(card.getByText("Sign-in needed")).toBeInTheDocument();

    state.actions.createLinkToken.mockResolvedValue({ linkToken: "link-repair" });
    await userEvent.setup().click(card.getByRole("button", { name: "Repair sign-in" }));
    expect(state.actions.createLinkToken).toHaveBeenCalledWith({ institutionId: "inst-card" });
    expect(state.launcher?.token).toBe("link-repair");
    expect(loadPendingLink()).toEqual({
      linkToken: "link-repair",
      target: { institutionId: "inst-card" },
    });

    state.launcher?.onSuccess(null, null);
    await vi.waitFor(() => expect(state.actions.syncInstitution).toHaveBeenCalledWith("inst-card"));
    expect(loadPendingLink()).toBeNull();
  });

  it("asks before disconnecting, and says the connection is not given back", async () => {
    const user = userEvent.setup();
    render(<BudgetAccounts />);
    await user.click(section("Demo Bank").getByRole("button", { name: "Disconnect" }));
    const dialog = screen.getByRole("alertdialog", { name: "Disconnect Demo Bank?" });
    expect(dialog).toHaveTextContent("The connection is not given back");
    expect(state.actions.disconnectInstitution).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(state.actions.disconnectInstitution).toHaveBeenCalledWith("inst-bank", {
      keepHistory: true,
    });
  });

  it("leaves an account out of totals with its switch", async () => {
    render(<BudgetAccounts />);
    const toggle = screen.getByRole("switch", { name: "Count Everyday Checking in totals" });
    expect(toggle).toBeChecked();
    await userEvent.setup().click(toggle);
    expect(state.actions.setAccountHidden).toHaveBeenCalledWith("acc-checking", true);
  });

  it("says when Plaid is not set up instead of opening Link", async () => {
    state.actions.createLinkToken.mockRejectedValue(
      new BudgetRequestError("Plaid is not configured", 503, "plaid_not_configured")
    );
    const user = userEvent.setup();
    render(<BudgetAccounts />);
    await user.click(screen.getByRole("button", { name: "Add account" }));
    await user.click(await screen.findByRole("menuitem", { name: /Bank, card or loan/ }));
    expect(state.actions.createLinkToken).toHaveBeenCalledWith({ kind: "bank" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Plaid is not set up on this deployment"
    );
    expect(state.launcher).toBeUndefined();
  });

  it("shows Plaid's error code when Plaid refuses", async () => {
    state.actions.createLinkToken.mockRejectedValue(
      new BudgetRequestError("Plaid could not complete the request", 502, "INVALID_FIELD")
    );
    const user = userEvent.setup();
    render(<BudgetAccounts />);
    await user.click(screen.getByRole("button", { name: "Add account" }));
    await user.click(await screen.findByRole("menuitem", { name: /Bank, card or loan/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Plaid could not complete the request (INVALID_FIELD)."
    );
  });

  it("cannot add an account once every connection is used", () => {
    withInstitutions([institution({})], { slotsUsed: 10 });
    render(<BudgetAccounts />);
    expect(screen.getByRole("button", { name: "Add account" })).toBeDisabled();
  });
});

describe("OAuthReturn", () => {
  it("resumes the pending link with the address the bank returned to", async () => {
    savePendingLink({ linkToken: "link-new", target: { kind: "bank" } });
    render(<OAuthReturn />);
    expect(screen.getByRole("status")).toHaveTextContent("Finishing the sign-in with your bank");
    expect(state.launcher).toMatchObject({
      token: "link-new",
      receivedRedirectUri: window.location.href,
    });

    state.launcher?.onSuccess("public-1", "Demo Bank");
    await vi.waitFor(() => expect(state.replace).toHaveBeenCalledWith("/budget/accounts"));
    expect(state.actions.exchangePublicToken).toHaveBeenCalledWith({
      publicToken: "public-1",
      institutionName: "Demo Bank",
    });
    expect(loadPendingLink()).toBeNull();
  });

  it("says when there is nothing to resume", () => {
    render(<OAuthReturn />);
    expect(screen.getByText(/This sign-in can no longer be resumed/)).toBeInTheDocument();
    expect(state.launcher).toBeUndefined();
  });
});
