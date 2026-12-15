// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { SessionSidebar } from "./session-sidebar";

expect.extend(matchers);

const { mockHook, mockFoldersHook, authorization, teamContext } = vi.hoisted(() => ({
  mockHook: vi.fn(),
  mockFoldersHook: vi.fn(),
  authorization: { permissions: null as Set<string> | null },
  teamContext: { loading: false },
}));

const { toastMock, archiveMock } = vi.hoisted(() => ({
  toastMock: Object.assign(
    vi.fn((_message: string, _options?: unknown) => "toast-id"),
    { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }
  ),
  archiveMock: {
    archiveSession: vi.fn(async (_sessionId: string) => true),
    unarchiveSession: vi.fn(async (_sessionId: string) => true),
  },
}));

vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/archive-session", () => archiveMock);
vi.mock("@/hooks/use-sidebar-sessions", () => ({ useSidebarSessions: mockHook }));
vi.mock("@/hooks/use-session-folders", () => ({ useSessionFolders: mockFoldersHook }));
vi.mock("@/hooks/use-active-team", () => ({
  useActiveTeam: () => ({
    activeTeamId: null,
    scope: undefined,
    canListAllTeams: false,
    teams: [],
    setActiveTeam: vi.fn(),
    loading: teamContext.loading,
  }),
}));
vi.mock("@/lib/auth-session", () => ({
  useAuthSession: () => ({ data: { user: { name: "Test User", email: "test@example.com" } } }),
  signOut: vi.fn(),
}));
vi.mock("@/hooks/use-media-query", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/use-environments", () => ({ useEnvironments: () => ({ environments: [] }) }));
vi.mock("@/hooks/use-current-user-authorization", () => ({
  useCurrentUserAuthorization: () => ({
    hasPermission: (permission: string) =>
      authorization.permissions === null || authorization.permissions.has(permission),
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));

function session(id: string, title: string, parentSessionId: string | null = null) {
  return {
    id,
    title,
    repoOwner: "open-inspect",
    repoName: "open-inspect",
    model: "test-model",
    reasoningEffort: null,
    baseBranch: "main",
    status: "active" as const,
    parentSessionId,
    spawnSource: parentSessionId ? ("agent" as const) : ("user" as const),
    spawnDepth: parentSessionId ? 1 : 0,
    automationId: null,
    automationRunId: null,
    scmLogin: "octocat",
    userId: "user_test",
    totalCost: 0,
    activeDurationMs: 0,
    messageCount: 0,
    prCount: 0,
    environmentId: null,
    readState: { latestMessageId: null, version: 0, unread: false } as const,
    capabilities: {
      canRead: true,
      canCollaborate: true,
      canManageLifecycle: true,
      canDelete: true,
      canSandbox: true,
      canManageCollaborators: true,
      canChangeVisibility: true,
    },
    createdAt: 1,
    updatedAt: 2,
  };
}

const noPagination = {
  hasMore: false,
  loadingMore: false,
  loadMore: vi.fn(),
  retry: vi.fn(async () => undefined),
};

beforeEach(() => {
  const values: Record<string, string> = {};
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => {
      values[key] = value;
    },
  });
  authorization.permissions = null;
  teamContext.loading = false;
  const attention = session("attention", "Needs review");
  const running = session("running", "Implementing inbox");
  const child = session("child", "Checking tests", running.id);
  const recent = { ...session("recent", "Finished work"), status: "completed" as const };
  mockHook.mockReturnValue({
    needsAttention: [attention],
    // One root row whose hierarchy holds two unread sessions.
    attentionUnreadCount: 2,
    inProgress: [running],
    finished: [recent],
    reviews: [],
    childrenMap: new Map([[running.id, [child]]]),
    unreadDescendantRootIds: new Set<string>(),
    loading: false,
    sessionsError: undefined,
    refreshSnapshot: vi.fn(async () => undefined),
    sectionPagination: {
      needsAttention: noPagination,
      inProgress: noPagination,
      finished: noPagination,
      reviews: noPagination,
    },
    sessionCreatorFilter: "all",
    setSessionCreatorFilter: vi.fn(),
    handleSessionArchived: vi.fn(),
    hideSession: vi.fn(),
    showSession: vi.fn(),
    handleMarkLatestMessageRead: vi.fn(),
    handleMarkAllAttentionRead: vi.fn(async () => 1),
  });
  mockFoldersHook.mockReturnValue({
    folders: [],
    assignments: [],
    loading: false,
    error: undefined,
    createFolder: vi.fn(async (name: string) => ({
      id: "new-folder",
      name,
      createdAt: 1,
      updatedAt: 1,
    })),
    renameFolder: vi.fn(async () => undefined),
    deleteFolder: vi.fn(async () => undefined),
    moveSession: vi.fn(async () => undefined),
  });
});

function withFolders() {
  const value = mockFoldersHook();
  mockFoldersHook.mockReturnValue({
    ...value,
    folders: [
      { id: "folder-1", name: "Backlog", createdAt: 1, updatedAt: 1 },
      { id: "folder-2", name: "Someday", createdAt: 1, updatedAt: 1 },
    ],
    assignments: [{ sessionId: "running", folderId: "folder-1" }],
  });
  return value;
}

/** A stand-in for the browser's DataTransfer, which jsdom does not provide. */
function dataTransfer() {
  const data = new Map<string, string>();
  return {
    data,
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    effectAllowed: "all",
    dropEffect: "none",
  };
}

function dragRow(title: string) {
  const transfer = dataTransfer();
  fireEvent.dragStart(screen.getByText(title).closest("a")!, { dataTransfer: transfer });
  return transfer;
}

function dropOn(target: HTMLElement, transfer: ReturnType<typeof dataTransfer>) {
  fireEvent.dragOver(target, { dataTransfer: transfer });
  fireEvent.drop(target, { dataTransfer: transfer });
}

function groupSection(name: string) {
  return screen.getByRole("heading", { name }).closest("section")!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("SessionSidebar", () => {
  it("renders the shared application destinations", () => {
    render(<SessionSidebar />);

    expect(screen.getByTitle("Settings")).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("link", { name: "Automations" })).toHaveAttribute(
      "href",
      "/automations"
    );
    expect(screen.getByRole("link", { name: "Analytics" })).toHaveAttribute("href", "/analytics");
  });

  it("hides application destinations without their canonical read permission", () => {
    authorization.permissions = new Set(["automations.read"]);

    render(<SessionSidebar />);

    expect(screen.getByRole("link", { name: "Automations" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Analytics" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New session/ })).not.toBeInTheDocument();
  });

  it("shows Budget only to someone with budget.access", () => {
    authorization.permissions = new Set(["sessions.read", "budget.access"]);
    const { unmount } = render(<SessionSidebar />);
    expect(screen.getByRole("link", { name: "Budget" })).toHaveAttribute("href", "/budget");
    unmount();

    authorization.permissions = new Set(["sessions.read", "analytics.read"]);
    render(<SessionSidebar />);
    expect(screen.queryByRole("link", { name: "Budget" })).not.toBeInTheDocument();
  });

  it("renders server-classified sections and nested descendants", () => {
    render(<SessionSidebar />);

    expect(screen.getByRole("heading", { name: "Needs attention" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "In progress" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recent" })).toBeInTheDocument();
    // Without review sessions the Reviews section is hidden entirely.
    expect(screen.queryByRole("heading", { name: "Reviews" })).not.toBeInTheDocument();
    expect(screen.getByText("Checking tests")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Signed in as Test User" })).toBeInTheDocument();
  });

  it("lists GitHub PR reviews in their own collapsible section after Recent", async () => {
    const value = mockHook();
    mockHook.mockReturnValue({
      ...value,
      reviews: [{ ...session("review", "GitHub: Review PR #57"), status: "completed" as const }],
    });
    const view = render(<SessionSidebar />);

    const headings = screen.getAllByRole("heading").map((heading) => heading.textContent);
    expect(headings.indexOf("Reviews")).toBe(headings.indexOf("Recent") + 1);
    const reviews = screen.getByRole("heading", { name: "Reviews" }).closest("section")!;
    expect(within(reviews).getByText("GitHub: Review PR #57")).toBeInTheDocument();
    const recent = screen.getByRole("heading", { name: "Recent" }).closest("section")!;
    expect(within(recent).queryByText("GitHub: Review PR #57")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reviews" }));
    await waitFor(() =>
      expect(screen.queryByText("GitHub: Review PR #57")).not.toBeInTheDocument()
    );
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:reviews")).toBe("false");

    view.unmount();
    render(<SessionSidebar />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reviews" })).toHaveAttribute(
        "aria-expanded",
        "false"
      )
    );
    expect(screen.getByRole("button", { name: "Recent" })).toHaveAttribute("aria-expanded", "true");
  });

  it("shows the Reviews section instead of the empty state when only reviews exist", () => {
    const value = mockHook();
    mockHook.mockReturnValue({
      ...value,
      needsAttention: [],
      inProgress: [],
      finished: [],
      reviews: [session("review", "GitHub: Review PR #58")],
      childrenMap: new Map(),
    });
    render(<SessionSidebar />);

    expect(screen.getByRole("heading", { name: "Reviews" })).toBeInTheDocument();
    expect(screen.queryByText("No sessions yet")).not.toBeInTheDocument();
  });

  it("shows a skeleton list instead of sections while sessions load", () => {
    mockHook.mockReturnValue({ ...mockHook(), loading: true });

    render(<SessionSidebar />);

    const skeleton = screen.getByRole("status", { name: "Loading sessions" });
    expect(skeleton).toHaveClass("animate-pulse", "motion-reduce:animate-none");
    expect(screen.queryByRole("heading", { name: "Needs attention" })).not.toBeInTheDocument();
    expect(screen.queryByText("Needs review")).not.toBeInTheDocument();
  });

  it("toggles groups independently with accessible controls and matching chevrons", () => {
    render(<SessionSidebar />);

    const attentionToggle = screen.getByRole("button", { name: "Needs attention" });
    const progressToggle = screen.getByRole("button", { name: "In progress" });
    const recentToggle = screen.getByRole("button", { name: "Recent" });

    expect(attentionToggle).toHaveAttribute("aria-expanded", "true");
    expect(attentionToggle).toHaveAttribute(
      "aria-controls",
      "session-group-needs-attention-content"
    );
    expect(attentionToggle.querySelector("svg")).toHaveClass("rotate-90");
    expect(attentionToggle.querySelector("[aria-hidden='true']")).toBeInTheDocument();

    fireEvent.click(attentionToggle);

    expect(attentionToggle).toHaveAttribute("aria-expanded", "false");
    expect(attentionToggle.querySelector("svg")).not.toHaveClass("rotate-90");
    expect(screen.queryByText("Needs review")).not.toBeInTheDocument();
    expect(screen.getByText("Implementing inbox")).toBeInTheDocument();
    expect(recentToggle).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:needs-attention")).toBe(
      "false"
    );
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:in-progress")).toBeNull();
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:recent")).toBeNull();

    fireEvent.click(progressToggle);

    expect(attentionToggle).toHaveAttribute("aria-expanded", "false");
    expect(progressToggle).toHaveAttribute("aria-expanded", "false");
    expect(recentToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Implementing inbox")).not.toBeInTheDocument();
    expect(screen.getByText("Finished work")).toBeInTheDocument();
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:in-progress")).toBe("false");
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:recent")).toBeNull();
  });

  it("restores collapsed groups after remounting", async () => {
    const view = render(<SessionSidebar />);

    fireEvent.click(screen.getByRole("button", { name: "Recent" }));
    await waitFor(() =>
      expect(localStorage.getItem("open-inspect-session-sidebar-expanded:recent")).toBe("false")
    );

    view.unmount();
    render(<SessionSidebar />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Recent" })).toHaveAttribute(
        "aria-expanded",
        "false"
      )
    );
    expect(screen.queryByText("Finished work")).not.toBeInTheDocument();
    expect(screen.getByText("Needs review")).toBeInTheDocument();
  });

  it("loads more only in the requested section", () => {
    const value = mockHook();
    const loadMoreRunning = vi.fn();
    mockHook.mockReturnValue({
      ...value,
      sectionPagination: {
        ...value.sectionPagination,
        inProgress: { hasMore: true, loadingMore: false, loadMore: loadMoreRunning },
      },
    });
    render(<SessionSidebar />);

    fireEvent.click(screen.getByRole("button", { name: "Load more in progress" }));
    expect(loadMoreRunning).toHaveBeenCalledOnce();
  });

  it("hides an archived row before the server answers and offers to undo it", async () => {
    toastMock.mockClear();
    archiveMock.unarchiveSession.mockClear();
    let finishArchive: (didArchive: boolean) => void = () => undefined;
    archiveMock.archiveSession.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishArchive = resolve))
    );
    const value = mockHook();
    render(<SessionSidebar />);

    const row = screen.getByText("Finished work").closest(".group") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Archive session" }));

    // Gone and offered back while the request is still in flight.
    expect(value.hideSession).toHaveBeenCalledWith("recent");
    expect(archiveMock.archiveSession).toHaveBeenCalledWith("recent");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(toastMock).toHaveBeenCalledWith(
      "Session archived",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })
    );
    expect(value.handleSessionArchived).not.toHaveBeenCalled();

    finishArchive(true);
    await waitFor(() => expect(value.handleSessionArchived).toHaveBeenCalledWith("recent"));
    expect(value.showSession).not.toHaveBeenCalled();

    const [, options] = toastMock.mock.calls[0] as [string, { action: { onClick: () => void } }];
    options.action.onClick();

    expect(value.showSession).toHaveBeenCalledWith("recent");
    await waitFor(() => expect(value.refreshSnapshot).toHaveBeenCalled());
    expect(archiveMock.unarchiveSession).toHaveBeenCalledWith("recent");
  });

  it("puts the row back when the archive request fails", async () => {
    toastMock.mockClear();
    toastMock.dismiss.mockClear();
    archiveMock.archiveSession.mockResolvedValueOnce(false);
    const value = mockHook();
    render(<SessionSidebar />);

    const row = screen.getByText("Finished work").closest(".group") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Archive session" }));

    expect(value.hideSession).toHaveBeenCalledWith("recent");
    await waitFor(() => expect(value.showSession).toHaveBeenCalledWith("recent"));
    expect(toastMock.dismiss).toHaveBeenCalledWith("toast-id");
    expect(value.handleSessionArchived).not.toHaveBeenCalled();
  });

  it("waits for an archive still in flight before undoing it", async () => {
    toastMock.mockClear();
    archiveMock.unarchiveSession.mockClear();
    let finishArchive: (didArchive: boolean) => void = () => undefined;
    archiveMock.archiveSession.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishArchive = resolve))
    );
    const value = mockHook();
    render(<SessionSidebar />);

    const row = screen.getByText("Finished work").closest(".group") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Archive session" }));
    const [, options] = toastMock.mock.calls[0] as [string, { action: { onClick: () => void } }];
    options.action.onClick();

    expect(value.showSession).toHaveBeenCalledWith("recent");
    expect(archiveMock.unarchiveSession).not.toHaveBeenCalled();

    finishArchive(true);
    await waitFor(() => expect(archiveMock.unarchiveSession).toHaveBeenCalledWith("recent"));
    // The row never left the cached list, so it is not removed after the fact.
    expect(value.handleSessionArchived).not.toHaveBeenCalled();
  });

  it("routes the archived shortcut to the archived Sessions view", () => {
    render(<SessionSidebar />);
    expect(screen.getByRole("link", { name: /Archived/ })).toHaveAttribute(
      "href",
      "/sessions?lifecycle=archived"
    );
  });

  it("lists Sessions above Automations and gates it on session read permission", () => {
    const { unmount } = render(<SessionSidebar />);
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links.indexOf("/sessions")).toBeGreaterThanOrEqual(0);
    expect(links.indexOf("/sessions")).toBeLessThan(links.indexOf("/automations"));
    unmount();

    authorization.permissions = new Set(["automations.read"]);
    render(<SessionSidebar />);
    expect(screen.queryByRole("link", { name: "Sessions" })).not.toBeInTheDocument();
    // Every entry point to discovery sits behind the same permission.
    expect(screen.queryByRole("link", { name: /Archived/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Automations" })).toBeInTheDocument();
  });

  it("shows a retry action when one category fails", () => {
    const value = mockHook();
    const retry = vi.fn(async () => undefined);
    mockHook.mockReturnValue({
      ...value,
      sessionsError: new Error("attention unavailable"),
      sectionPagination: {
        ...value.sectionPagination,
        needsAttention: { ...noPagination, error: new Error("attention unavailable"), retry },
      },
    });
    render(<SessionSidebar />);

    expect(screen.getByText("Unable to load needs attention")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: "In progress" })).toBeInTheDocument();
  });

  it("confirms before marking every attention session read", async () => {
    render(<SessionSidebar />);
    const { handleMarkAllAttentionRead } = mockHook();

    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(await screen.findByText("Mark 2 sessions as read?")).toBeInTheDocument();
    expect(handleMarkAllAttentionRead).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(handleMarkAllAttentionRead).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.queryByText("Mark 2 sessions as read?")).not.toBeInTheDocument()
    );
  });

  it("names the filters and leaves the count open when more attention pages exist", async () => {
    const value = mockHook();
    mockHook.mockReturnValue({
      ...value,
      sessionCreatorFilter: "mine",
      sectionPagination: {
        ...value.sectionPagination,
        needsAttention: { ...noPagination, hasMore: true },
      },
    });
    render(<SessionSidebar />);

    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    const confirmation = await screen.findByRole("dialog");
    expect(within(confirmation).getByText("Mark all sessions as read?")).toBeInTheDocument();
    expect(within(confirmation).getByText("Mine")).toBeInTheDocument();
  });

  it("offers mark all as read only once team filters are validated", () => {
    teamContext.loading = true;
    render(<SessionSidebar />);

    expect(screen.getByText("Needs review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark all as read" })).not.toBeInTheDocument();
  });

  it("surfaces a retryable error when the initial snapshot fails", () => {
    const value = mockHook();
    const refreshSnapshot = vi.fn(async () => undefined);
    mockHook.mockReturnValue({
      ...value,
      needsAttention: [],
      inProgress: [],
      finished: [],
      reviews: [],
      childrenMap: new Map(),
      sessionsError: new Error("snapshot unavailable"),
      refreshSnapshot,
    });
    render(<SessionSidebar />);

    expect(screen.getByText("Unable to load sessions")).toBeInTheDocument();
    expect(screen.queryByText("No sessions yet")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refreshSnapshot).toHaveBeenCalledOnce();
  });

  it("shows filed sessions in their folder instead of their status group", () => {
    withFolders();
    render(<SessionSidebar />);

    const folder = screen.getByRole("heading", { name: "Backlog" }).closest("section")!;
    expect(within(folder).getByText("Implementing inbox")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "In progress" })).not.toBeInTheDocument();
    const empty = screen.getByRole("heading", { name: "Someday" }).closest("section")!;
    expect(within(empty).getByText("No sessions")).toBeInTheDocument();
    // Needs attention and recent sessions are unaffected.
    expect(screen.getByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("Finished work")).toBeInTheDocument();
  });

  it("files a session into a folder dropped on, and lights the folder while over it", () => {
    const { moveSession } = withFolders();
    render(<SessionSidebar />);

    const transfer = dragRow("Finished work");
    fireEvent.dragOver(groupSection("Someday"), { dataTransfer: transfer });
    expect(groupSection("Someday")).toHaveAttribute("data-drop-target");
    fireEvent.drop(groupSection("Someday"), { dataTransfer: transfer });

    expect(moveSession).toHaveBeenCalledWith("recent", "folder-2");
    expect(groupSection("Someday")).not.toHaveAttribute("data-drop-target");
  });

  it("ignores a drop on the folder a session is already in", () => {
    const { moveSession } = withFolders();
    render(<SessionSidebar />);

    const transfer = dragRow("Implementing inbox");
    dropOn(groupSection("Backlog"), transfer);

    expect(groupSection("Backlog")).not.toHaveAttribute("data-drop-target");
    expect(moveSession).not.toHaveBeenCalled();
  });

  it("takes a session out of its folder when dropped on a status group", () => {
    const { moveSession } = withFolders();
    render(<SessionSidebar />);

    dropOn(groupSection("Recent"), dragRow("Implementing inbox"));

    expect(moveSession).toHaveBeenCalledWith("running", null);
  });

  it("opens a collapsed folder that a session is dropped into", async () => {
    withFolders();
    render(<SessionSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Backlog" }));
    await waitFor(() => expect(screen.queryByText("Implementing inbox")).not.toBeInTheDocument());

    dropOn(groupSection("Backlog"), dragRow("Finished work"));

    expect(screen.getByRole("button", { name: "Backlog" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("makes a folder for a session dropped on New folder", async () => {
    const { createFolder, moveSession } = withFolders();
    render(<SessionSidebar />);

    dropOn(screen.getByRole("button", { name: "New folder" }), dragRow("Finished work"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/move this session into it/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Folder name" }), {
      target: { value: "Ideas" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(createFolder).toHaveBeenCalledWith("Ideas"));
    await waitFor(() => expect(moveSession).toHaveBeenCalledWith("recent", "new-folder"));
  });

  it("clears the drop highlight when a drag is abandoned", () => {
    withFolders();
    render(<SessionSidebar />);

    const row = screen.getByText("Finished work").closest("a")!;
    const transfer = dataTransfer();
    fireEvent.dragStart(row, { dataTransfer: transfer });
    fireEvent.dragOver(groupSection("Someday"), { dataTransfer: transfer });
    fireEvent.dragEnd(row, { dataTransfer: transfer });

    expect(groupSection("Someday")).not.toHaveAttribute("data-drop-target");
  });

  it("collapses a folder and remembers it", async () => {
    withFolders();
    render(<SessionSidebar />);

    fireEvent.click(screen.getByRole("button", { name: "Backlog" }));
    await waitFor(() => expect(screen.queryByText("Implementing inbox")).not.toBeInTheDocument());
    expect(localStorage.getItem("open-inspect-session-sidebar-expanded:folder:folder-1")).toBe(
      "false"
    );
  });

  it("creates a folder from the sidebar", async () => {
    render(<SessionSidebar />);
    const { createFolder } = mockFoldersHook();

    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Folder name" }), {
      target: { value: "  Ideas " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(createFolder).toHaveBeenCalledWith("Ideas"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the folder dialog open with the server's error", async () => {
    const value = mockFoldersHook();
    mockFoldersHook.mockReturnValue({
      ...value,
      createFolder: vi.fn(async () => {
        throw new Error("A folder with this name already exists");
      }),
    });
    render(<SessionSidebar />);

    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Folder name" }), {
      target: { value: "Backlog" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A folder with this name already exists"
    );
  });

  it("confirms before deleting a folder", async () => {
    withFolders();
    render(<SessionSidebar />);
    const { deleteFolder } = mockFoldersHook();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Folder actions for Backlog" }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByText(/Its sessions move back/)).toBeInTheDocument();
    expect(deleteFolder).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteFolder).toHaveBeenCalledWith("folder-1"));
  });
});
