// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { ComponentProps } from "react";
import { AppFrame, AppTitleBar } from "./app-shell";

expect.extend(matchers);

const mocks = vi.hoisted(() => ({
  pathname: "/automations/a-1",
  permissions: new Set<string>(["sessions.read", "automations.read"]),
}));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/hooks/use-current-user-authorization", () => ({
  useCurrentUserAuthorization: () => ({
    hasPermission: (permission?: string) => !permission || mocks.permissions.has(permission),
  }),
}));
vi.mock("@/hooks/use-active-team", () => ({
  useActiveTeam: () => ({ activeTeamId: "team-1", scope: undefined }),
}));
vi.mock("@/lib/auth-session", () => ({
  useAuthSession: () => ({ data: { user: { name: "Ada" } } }),
  signOut: vi.fn(),
}));
vi.mock("@/hooks/use-keyboard-shortcuts", () => ({
  useKeyboardShortcuts: () => ({
    labels: { "toggle-sidebar": "Cmd+B", "open-command-menu": "Cmd+K", "new-session": "Cmd+O" },
  }),
}));

afterEach(cleanup);

describe("AppFrame", () => {
  it("lists only the sections the user may open, marking the current one", () => {
    render(<AppFrame titleBar={null}>page</AppFrame>);

    const sections = screen.getByRole("navigation", { name: "Sections" });
    expect(screen.getByRole("link", { name: "Automations" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("link", { name: "Analytics" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sessions" }).getAttribute("href")).toContain("team-1");
    expect(sections).toContainElement(screen.getByRole("link", { name: "Settings" }));
  });

  it("lets the page keep a navigation it refuses", () => {
    const guard = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    const push = vi.fn().mockResolvedValue(true);
    const router = {
      route: "/automations",
      pathname: "/automations",
      query: {},
      asPath: "/automations",
      basePath: "",
      isLocaleDomain: false,
      isReady: true,
      isPreview: false,
      isFallback: false,
      push,
      replace: vi.fn().mockResolvedValue(true),
      prefetch: vi.fn().mockResolvedValue(undefined),
      reload: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
      beforePopState: vi.fn(),
      events: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
    } as unknown as ComponentProps<typeof RouterContext.Provider>["value"];
    render(
      <RouterContext.Provider value={router}>
        <AppFrame titleBar={null} onNavigate={guard}>
          page
        </AppFrame>
      </RouterContext.Provider>
    );

    fireEvent.click(screen.getByRole("link", { name: "Home" }));

    expect(guard).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it("joins the page to the panel beside it", () => {
    render(
      <AppFrame titleBar={null} panel={<div>sessions</div>}>
        page
      </AppFrame>
    );

    expect(screen.getByTestId("app-frame-panel")).toHaveTextContent("sessions");
    expect(screen.getByRole("main")).toHaveClass("rounded-l-none");
  });
});

describe("AppTitleBar", () => {
  it("shows session actions only while the sidebar is closed", () => {
    const onNewSession = vi.fn();
    const { rerender } = render(
      <AppTitleBar
        isSidebarOpen
        onToggleSidebar={vi.fn()}
        onSearchSessions={vi.fn()}
        onNewSession={onNewSession}
      />
    );
    expect(screen.getByRole("button", { name: "Close sidebar (Cmd+B)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New session (Cmd+O)" })).not.toBeInTheDocument();

    rerender(
      <AppTitleBar
        isSidebarOpen={false}
        onToggleSidebar={vi.fn()}
        onSearchSessions={vi.fn()}
        onNewSession={onNewSession}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "New session (Cmd+O)" }));
    expect(onNewSession).toHaveBeenCalledTimes(1);
  });
});
