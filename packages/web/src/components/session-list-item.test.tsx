// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionItem } from "@/hooks/use-sidebar-sessions";
import { ChildSessionListItem, SESSION_DRAG_TYPE, SessionListItem } from "./session-list-item";

expect.extend(matchers);

const mocks = vi.hoisted(() => ({
  allowedPermissions: new Set<string>(),
  canManageLifecycle: false,
}));

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a>,
}));

vi.mock("@/hooks/use-session-rename", () => ({
  useSessionRename: () => ({ optimisticTitle: null, renameSession: vi.fn() }),
}));

vi.mock("@/hooks/use-current-user-authorization", () => ({
  useCurrentUserAuthorization: () => ({
    hasPermission: (permission: string) => mocks.allowedPermissions.has(permission),
  }),
}));

beforeEach(() => {
  mocks.allowedPermissions = new Set();
  mocks.canManageLifecycle = false;
});

// Vitest globals are disabled, so Testing Library never registers its own cleanup.
afterEach(cleanup);

function session(unread = false): SessionItem {
  return {
    id: "session-1",
    title: "Session one",
    repoOwner: null,
    repoName: null,
    baseBranch: null,
    status: "active",
    parentSessionId: null,
    spawnSource: "user",
    environmentId: null,
    createdAt: 1,
    updatedAt: 2,
    capabilities: {
      canRead: true,
      canCollaborate: false,
      canManageLifecycle: mocks.canManageLifecycle,
      canDelete: false,
      canSandbox: false,
      canManageCollaborators: false,
      canChangeVisibility: false,
    },
    readState: unread
      ? { latestMessageId: "message-1", version: 1, unread: true }
      : { latestMessageId: null, version: 0, unread: false },
  };
}

function renderItem(unread = false) {
  render(
    <SessionListItem
      session={session(unread)}
      isActive={false}
      isMobile={false}
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
    />
  );
}

it("uses the server lifecycle denial even when the workspace permission is granted", () => {
  mocks.allowedPermissions.add("sessions.lifecycle");
  renderItem();

  expect(screen.queryByRole("button", { name: "Session actions" })).not.toBeInTheDocument();
});

it("shows rename and archive actions when the server allows lifecycle management", async () => {
  mocks.canManageLifecycle = true;
  renderItem();

  fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions" }), {
    button: 0,
    ctrlKey: false,
  });

  expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument();
});

it("archives in one click from the row's hover button, without a confirmation dialog", () => {
  mocks.canManageLifecycle = true;
  const onArchive = vi.fn();
  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={false}
      onArchive={onArchive}
      onMarkLatestMessageRead={vi.fn()}
    />
  );

  fireEvent.click(screen.getByRole("button", { name: "Archive session" }));

  // Handed off at once: the list owns the request and the row's removal.
  expect(onArchive).toHaveBeenCalledWith("session-1");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("archives immediately from the actions menu", async () => {
  mocks.canManageLifecycle = true;
  const onArchive = vi.fn();
  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={false}
      onArchive={onArchive}
      onMarkLatestMessageRead={vi.fn()}
    />
  );

  fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));

  await waitFor(() => expect(onArchive).toHaveBeenCalledWith("session-1"));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("leaves the hover archive button off mobile, where rows have no hover", () => {
  mocks.canManageLifecycle = true;
  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
    />
  );

  expect(screen.queryByRole("button", { name: "Archive session" })).not.toBeInTheDocument();
});

it("keeps mark-as-read available without sessions.lifecycle", async () => {
  renderItem(true);

  fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions" }), {
    button: 0,
    ctrlKey: false,
  });

  expect(await screen.findByRole("menuitem", { name: "Mark as read" })).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Archive" })).not.toBeInTheDocument();
});

it("offers mark-all-as-read on a parent whose descendants are unread", async () => {
  const onMarkHierarchyRead = vi.fn(async () => undefined);
  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={false}
      hasUnreadDescendants
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
      onMarkHierarchyRead={onMarkHierarchyRead}
    />
  );

  fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Mark all as read" }));

  expect(screen.queryByRole("menuitem", { name: "Mark as read" })).not.toBeInTheDocument();
  await waitFor(() => expect(onMarkHierarchyRead).toHaveBeenCalledWith("session-1"));
});

it("omits mark-all-as-read when no descendant is unread", async () => {
  render(
    <SessionListItem
      session={session(true)}
      isActive={false}
      isMobile={false}
      hasUnreadDescendants={false}
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
      onMarkHierarchyRead={vi.fn()}
    />
  );

  fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions" }), {
    button: 0,
    ctrlKey: false,
  });

  expect(await screen.findByRole("menuitem", { name: "Mark as read" })).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Mark all as read" })).not.toBeInTheDocument();
});

it("keeps an open child session menu trigger measurable", async () => {
  render(
    <ChildSessionListItem
      session={{ ...session(true), parentSessionId: "parent-session" }}
      isActive={false}
      isMobile={false}
      depth={1}
      onMarkLatestMessageRead={vi.fn()}
    />
  );

  const trigger = screen.getByRole("button", { name: "Session actions" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

  expect(await screen.findByRole("menuitem", { name: "Mark as read" })).toBeInTheDocument();
  expect(trigger).toHaveAttribute("data-state", "open");
  expect(trigger).toHaveClass("flex");
  expect(trigger).not.toHaveClass("hidden");
});

function folderMenu(folderIdBySessionId: Map<string, string> = new Map()) {
  return {
    folders: [
      { id: "folder-1", name: "Backlog", createdAt: 1, updatedAt: 1 },
      { id: "folder-2", name: "Bugs", createdAt: 1, updatedAt: 1 },
    ],
    folderIdBySessionId,
    onMove: vi.fn(),
    onMoveToNewFolder: vi.fn(),
  };
}

function renderWithFolders(menu: ReturnType<typeof folderMenu>) {
  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={false}
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
      folderMenu={menu}
    />
  );
  fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions" }), {
    button: 0,
    ctrlKey: false,
  });
}

it("lets a row be dragged toward a folder, carrying its session", () => {
  const menu = { ...folderMenu(), onDragStart: vi.fn(), onDragEnd: vi.fn() };
  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={false}
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
      folderMenu={menu}
    />
  );

  const link = screen.getByRole("link");
  expect(link).toHaveAttribute("draggable", "true");
  const setData = vi.fn();
  fireEvent.dragStart(link, { dataTransfer: { setData, effectAllowed: "all" } });
  expect(setData).toHaveBeenCalledWith(SESSION_DRAG_TYPE, "session-1");
  expect(menu.onDragStart).toHaveBeenCalledWith("session-1");
  fireEvent.dragEnd(link);
  expect(menu.onDragEnd).toHaveBeenCalled();
});

it("leaves rows undraggable on mobile and without folders", () => {
  const { unmount } = render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={true}
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
      folderMenu={folderMenu()}
    />
  );
  expect(screen.getByRole("link")).toHaveAttribute("draggable", "false");
  unmount();

  render(
    <SessionListItem
      session={session()}
      isActive={false}
      isMobile={false}
      onArchive={vi.fn()}
      onMarkLatestMessageRead={vi.fn()}
    />
  );
  expect(screen.getByRole("link")).toHaveAttribute("draggable", "false");
});

it("offers folder moves to a reader without lifecycle access", async () => {
  const menu = folderMenu();
  renderWithFolders(menu);

  const moveTrigger = await screen.findByRole("menuitem", { name: "Move to folder" });
  expect(screen.queryByRole("menuitem", { name: "Remove from folder" })).not.toBeInTheDocument();

  fireEvent.keyDown(moveTrigger, { key: "ArrowRight" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Bugs" }));
  expect(menu.onMove).toHaveBeenCalledWith("session-1", "folder-2");
});

it("offers removal from the session's current folder", async () => {
  const menu = folderMenu(new Map([["session-1", "folder-1"]]));
  renderWithFolders(menu);

  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove from folder" }));
  expect(menu.onMove).toHaveBeenCalledWith("session-1", null);
});
