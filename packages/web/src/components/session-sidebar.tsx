"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useMemo,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import type { SessionFolder } from "@open-inspect/shared/types/session-folders";
import { useAuthSession } from "@/lib/auth-session";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useIsMobile } from "@/hooks/use-media-query";
import { useSidebarSessions } from "@/hooks/use-sidebar-sessions";
import type { SessionItem } from "@/hooks/use-sidebar-sessions";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  SidebarIcon,
  PlusIcon,
  SearchIcon,
  ChevronRightIcon,
  FolderIcon,
  MoreIcon,
} from "@/components/ui/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PRIMARY_APP_DESTINATIONS, SETTINGS_DESTINATION } from "@/components/app-destinations";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { useEnvironments } from "@/hooks/use-environments";
import { SessionWithChildren } from "@/components/session-with-children";
import { SESSION_DRAG_TYPE, type SessionFolderMenu } from "@/components/session-list-item";
import { SessionFolderNameDialog } from "@/components/session-folder-name-dialog";
import { ConfirmationDialog } from "@/components/confirmation-dialog";
import { useSessionFolders } from "@/hooks/use-session-folders";
import { arrangeSessionsInFolders } from "@/lib/session-folders";
import { MarkAllReadButton } from "@/components/mark-all-read-button";
import { UserMenu } from "@/components/sidebar-user-menu";
import { ClaudeUsageIndicator } from "@/components/usage-rings";
import { useCurrentUserAuthorization } from "@/hooks/use-current-user-authorization";
import { buildSessionsHref } from "@/lib/session-discovery";
import { archiveSession, unarchiveSession } from "@/lib/archive-session";
import { useActiveTeam } from "@/hooks/use-active-team";
import { TeamSwitcher } from "./team-switcher";

export type { SessionItem } from "@/hooks/use-sidebar-sessions";
/** Archived work is discovered on the Sessions page; unarchiving stays in Settings. */
type SessionGroupId = "needs-attention" | "in-progress" | "recent" | "reviews";

const DEFAULT_SESSION_GROUP_EXPANDED_STATE: Record<SessionGroupId, boolean> = {
  "needs-attention": true,
  "in-progress": true,
  recent: true,
  reviews: true,
};
const SESSION_GROUP_EXPANDED_STORAGE_KEY_PREFIX = "open-inspect-session-sidebar-expanded:";
/** Folder sections share the expanded-state storage, keyed by folder ID. */
const FOLDER_GROUP_ID_PREFIX = "folder:";
/** How long the "Session archived" toast offers to undo. */
const ARCHIVE_UNDO_WINDOW_MS = 6000;

type FolderDialogState =
  { mode: "create"; fileSessionId?: string } | { mode: "rename"; folder: SessionFolder };

interface SessionGroupPagination {
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  error?: unknown;
  retry: () => Promise<unknown>;
}

const NO_PAGINATION: SessionGroupPagination = {
  hasMore: false,
  loadingMore: false,
  loadMore: () => {},
  retry: async () => undefined,
};

function readStoredExpanded(groupId: string): boolean {
  try {
    return (
      localStorage.getItem(`${SESSION_GROUP_EXPANDED_STORAGE_KEY_PREFIX}${groupId}`) !== "false"
    );
  } catch {
    // Storage is optional; groups stay expanded when unavailable.
    return true;
  }
}
/** Varied title widths so the placeholder rows read as a list rather than a block. */
const SESSION_SKELETON_TITLE_WIDTHS = [
  "w-3/4",
  "w-1/2",
  "w-2/3",
  "w-5/6",
  "w-3/5",
  "w-2/3",
  "w-1/2",
];

/** Mirrors a group header followed by `SessionListItem` rows so loading doesn't shift the list. */
function SessionListSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading sessions"
      className="animate-pulse motion-reduce:animate-none"
    >
      <div className="flex min-h-8 items-center px-4">
        <div className="h-3 w-24 rounded bg-muted" />
      </div>
      {SESSION_SKELETON_TITLE_WIDTHS.map((titleWidth, index) => (
        <div key={index} className="mx-2 px-2.5 py-2">
          <div className="flex h-5 items-center">
            <div className={`h-3.5 rounded bg-muted ${titleWidth}`} />
          </div>
          <div className="mt-0.5 flex h-4 items-center">
            <div className="h-3 w-32 rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

const MAC_MODIFIER_GLYPHS: Record<string, string> = { "Cmd/Ctrl": "⌘", Alt: "⌥", Shift: "⇧" };

function subscribeToNothing() {
  return () => {};
}

/** Whether the browser runs on a Mac. False while rendering on the server. */
function useIsMacPlatform(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false
  );
}

/** A shortcut label for a compact hint: "⌘⇧O" on a Mac, the full label elsewhere. */
function ShortcutHint({ label }: { label: string }) {
  const isMac = useIsMacPlatform();
  const text = isMac
    ? label
        .split("+")
        .map((part) => MAC_MODIFIER_GLYPHS[part] ?? part)
        .join("")
    : label;
  return (
    <kbd className="ml-auto truncate font-sans text-[11px] text-secondary-foreground">{text}</kbd>
  );
}

interface SidebarActionButtonProps {
  onClick?: () => void;
}

export function SearchSessionsButton({ onClick }: SidebarActionButtonProps) {
  const { labels } = useKeyboardShortcuts();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClick}
      title={`Quick search recent sessions (${labels["open-command-menu"]})`}
      aria-label={`Quick search recent sessions (${labels["open-command-menu"]})`}
    >
      <SearchIcon className="w-4 h-4" />
    </Button>
  );
}

export function NewSessionButton({ onClick }: SidebarActionButtonProps) {
  const { labels } = useKeyboardShortcuts();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClick}
      title={`New session (${labels["new-session"]})`}
      aria-label={`New session (${labels["new-session"]})`}
    >
      <PlusIcon className="w-4 h-4" />
    </Button>
  );
}

interface SessionSidebarProps {
  onNewSession?: () => void;
  onSearchSessions?: () => void;
  onToggle?: () => void;
  onSessionSelect?: () => void;
  /**
   * `drawer` (phones) carries the whole app: sidebar toggle, settings, sections and account.
   * `panel` (wider screens) holds only sessions; the rail and title bar beside it carry the rest.
   */
  variant?: "drawer" | "panel";
}

/**
 * Renders navigation and session groups, preserving each group's expanded state across visits.
 */
export function SessionSidebar({
  onNewSession,
  onSearchSessions,
  onToggle,
  onSessionSelect,
  variant = "drawer",
}: SessionSidebarProps) {
  const isDrawer = variant === "drawer";
  const { labels } = useKeyboardShortcuts();
  const { data: authSession } = useAuthSession();
  const { hasPermission } = useCurrentUserAuthorization();
  const { activeTeamId, scope, teams, loading: loadingTeams } = useActiveTeam();
  const teamQuery = { teamIds: activeTeamId ? [activeTeamId] : undefined, scope };
  const pathname = usePathname();
  const router = useRouter();
  const isMobile = useIsMobile();

  const currentSessionId = pathname?.startsWith("/session/") ? pathname.split("/")[2] : null;
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    DEFAULT_SESSION_GROUP_EXPANDED_STATE
  );

  useEffect(() => {
    setExpandedGroups((previous) => ({
      ...previous,
      "needs-attention": readStoredExpanded("needs-attention"),
      "in-progress": readStoredExpanded("in-progress"),
      recent: readStoredExpanded("recent"),
      reviews: readStoredExpanded("reviews"),
    }));
  }, []);

  const {
    needsAttention,
    attentionUnreadCount,
    inProgress,
    finished,
    reviews,
    childrenMap,
    unreadDescendantRootIds,
    loading,
    sessionsError,
    refreshSnapshot,
    sectionPagination,
    sessionCreatorFilter,
    setSessionCreatorFilter,
    handleSessionArchived,
    hideSession,
    showSession,
    handleMarkLatestMessageRead,
    handleMarkHierarchyRead,
    handleMarkAllAttentionRead,
  } = useSidebarSessions();
  const { folders, assignments, createFolder, renameFolder, deleteFolder, moveSession } =
    useSessionFolders();
  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null);
  const [folderPendingDelete, setFolderPendingDelete] = useState<SessionFolder | null>(null);
  const foldered = useMemo(
    () =>
      arrangeSessionsInFolders({
        folders,
        assignments,
        needsAttention,
        inProgress,
        finished,
        reviews,
      }),
    [folders, assignments, needsAttention, inProgress, finished, reviews]
  );

  // Folders appear after mount, so their stored expanded state is read once each arrives.
  useEffect(() => {
    setExpandedGroups((previous) => {
      const missing = folders.filter(
        (folder) => previous[`${FOLDER_GROUP_ID_PREFIX}${folder.id}`] === undefined
      );
      if (missing.length === 0) return previous;
      const next = { ...previous };
      for (const folder of missing) {
        const groupId = `${FOLDER_GROUP_ID_PREFIX}${folder.id}`;
        next[groupId] = readStoredExpanded(groupId);
      }
      return next;
    });
  }, [folders]);

  const handleMoveSession = useCallback(
    (sessionId: string, folderId: string | null) => {
      moveSession(sessionId, folderId).catch((cause: unknown) => {
        toast.error(cause instanceof Error ? cause.message : "Failed to move session");
      });
    },
    [moveSession]
  );

  // A row dragged onto a folder is filed there; onto "In progress", "Recent" or "Reviews" it
  // leaves its folder; onto "New folder" it goes into a folder made for it.
  const [draggedSessionId, setDraggedSessionId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const endSessionDrag = useCallback(() => {
    setDraggedSessionId(null);
    setDropTargetId(null);
  }, []);

  const folderMenu = useMemo<SessionFolderMenu>(
    () => ({
      folders,
      folderIdBySessionId: foldered.folderIdBySessionId,
      onMove: handleMoveSession,
      onMoveToNewFolder: (sessionId) =>
        setFolderDialog({ mode: "create", fileSessionId: sessionId }),
      onDragStart: setDraggedSessionId,
      onDragEnd: endSessionDrag,
    }),
    [endSessionDrag, folders, foldered.folderIdBySessionId, handleMoveSession]
  );

  /**
   * Drop handling for one target. A target only takes the drag when dropping there would change
   * something, so a row's own folder never lights up under it.
   */
  const sessionDropZone = (
    targetId: string,
    accepts: (sessionId: string) => boolean,
    onDrop: (sessionId: string) => void
  ) => {
    if (draggedSessionId === null || !accepts(draggedSessionId)) {
      return { active: false, handlers: {} };
    }
    return {
      active: dropTargetId === targetId,
      handlers: {
        onDragOver: (event: DragEvent<HTMLElement>) => {
          if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (dropTargetId !== targetId) setDropTargetId(targetId);
        },
        onDragLeave: (event: DragEvent<HTMLElement>) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDropTargetId((current) => (current === targetId ? null : current));
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          event.preventDefault();
          const sessionId = event.dataTransfer.getData(SESSION_DRAG_TYPE) || draggedSessionId;
          endSessionDrag();
          if (sessionId && accepts(sessionId)) onDrop(sessionId);
        },
      },
    };
  };
  const filesInto = (folderId: string | null) => (sessionId: string) =>
    (foldered.folderIdBySessionId.get(sessionId) ?? null) !== folderId;

  const handleFolderDialogSubmit = async (name: string) => {
    if (!folderDialog) return;
    if (folderDialog.mode === "rename") {
      await renameFolder(folderDialog.folder.id, name);
      return;
    }
    const folder = await createFolder(name);
    if (folderDialog.fileSessionId) {
      handleMoveSession(folderDialog.fileSessionId, folder.id);
    }
  };

  const handleConfirmDeleteFolder = () => {
    const folder = folderPendingDelete;
    setFolderPendingDelete(null);
    if (!folder) return;
    deleteFolder(folder.id).catch((cause: unknown) => {
      toast.error(cause instanceof Error ? cause.message : "Failed to delete folder");
    });
  };
  const activeTeamName = teams.find((team) => team.id === activeTeamId)?.name;
  const attentionScopeLabel =
    [
      sessionCreatorFilter === "mine" ? "Mine" : null,
      activeTeamName ??
        (scope === "workspace" ? "Workspace" : scope === "all" ? "All teams" : null),
    ]
      .filter(Boolean)
      .join(" · ") || undefined;

  // Archiving is one click, so it is offered back for a few seconds instead of confirmed first.
  // The row leaves at once and the request runs behind it: a failed request, or an undo, puts the
  // row back. Archiving the session on screen leaves nothing to show, so fall back to the home
  // page, and return to it if the row comes back before anything else has been opened.
  const handleArchiveSession = useCallback(
    (sessionId: string) => {
      hideSession(sessionId);
      const wasOnScreen = currentSessionId === sessionId;
      if (wasOnScreen) {
        router.push("/");
      }
      const restore = () => {
        showSession(sessionId);
        if (wasOnScreen && window.location.pathname === "/") {
          router.push(`/session/${sessionId}`);
        }
      };
      let undone = false;
      const toastId = toast("Session archived", {
        duration: ARCHIVE_UNDO_WINDOW_MS,
        action: {
          label: "Undo",
          onClick: () => {
            undone = true;
            restore();
            void archived.then(async (didArchive) => {
              // A request that never archived leaves nothing to undo.
              if (!didArchive) return;
              if (await unarchiveSession(sessionId)) {
                void refreshSnapshot();
              } else {
                hideSession(sessionId);
              }
            });
          },
        },
      });
      const archived = archiveSession(sessionId).then(async (didArchive) => {
        if (!didArchive) {
          toast.dismiss(toastId);
          if (!undone) restore();
          return false;
        }
        if (!undone) await handleSessionArchived(sessionId);
        return true;
      });
    },
    [currentSessionId, handleSessionArchived, hideSession, refreshSnapshot, router, showSession]
  );

  // Environment provenance for the cards, resolved once for the whole list.
  // Names are looked up so a deleted environment (or one still loading)
  // simply drops the chip instead of showing a raw id.
  const { environments } = useEnvironments({ teamId: activeTeamId });
  const environmentNamesById = useMemo(
    () => new Map(environments.map((environment) => [environment.id, environment.name])),
    [environments]
  );

  const hasSessionListError = sessionsError;
  const emptyMessage =
    sessionCreatorFilter === "mine" ? "No sessions started by you" : "No sessions yet";

  const handleNavigationSelect = useCallback(() => {
    if (isMobile) {
      onSessionSelect?.();
    }
  }, [isMobile, onSessionSelect]);
  const SettingsDestinationIcon = SETTINGS_DESTINATION.icon;

  const setGroupExpanded = (groupId: string, nextExpanded: boolean) => {
    setExpandedGroups((previous) => ({ ...previous, [groupId]: nextExpanded }));
    try {
      localStorage.setItem(
        `${SESSION_GROUP_EXPANDED_STORAGE_KEY_PREFIX}${groupId}`,
        String(nextExpanded)
      );
    } catch {
      // Continue with the in-memory preference when storage is unavailable.
    }
  };

  const renderSessionGroup = (
    groupId: SessionGroupId | `${typeof FOLDER_GROUP_ID_PREFIX}${string}`,
    title: string,
    groupSessions: SessionItem[],
    {
      pagination = NO_PAGINATION,
      emphasize = false,
      headerAction,
      icon,
      emptyLabel,
      dropFolderId,
    }: {
      pagination?: SessionGroupPagination;
      emphasize?: boolean;
      headerAction?: ReactNode;
      icon?: ReactNode;
      /** Shown when the group has no rows; without it an empty group is hidden. */
      emptyLabel?: string;
      /** Rows dropped on the group are filed into this folder, or out of any with `null`. */
      dropFolderId?: string | null;
    } = {}
  ) => {
    if (
      groupSessions.length === 0 &&
      !pagination.error &&
      !pagination.hasMore &&
      emptyLabel === undefined
    ) {
      return null;
    }

    const headingId = `session-group-${groupId.replace(":", "-")}`;
    const contentId = `${headingId}-content`;
    const expanded = expandedGroups[groupId] ?? true;
    const dropZone =
      dropFolderId === undefined
        ? { active: false, handlers: {} }
        : sessionDropZone(groupId, filesInto(dropFolderId), (sessionId) => {
            handleMoveSession(sessionId, dropFolderId);
            // Show where the row went.
            if (dropFolderId !== null && !expanded) setGroupExpanded(groupId, true);
          });

    return (
      <section
        aria-labelledby={headingId}
        data-drop-target={dropZone.active ? "" : undefined}
        className={`rounded-md transition-colors ${
          dropZone.active ? "bg-accent/10 ring-1 ring-inset ring-accent/60" : ""
        }`}
        {...dropZone.handlers}
      >
        <div className="group relative mt-1">
          <h2 id={headingId}>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={contentId}
              className={`flex h-7 w-full items-center gap-1.5 pl-4 pr-2 text-left text-[10px] font-semibold uppercase tracking-[0.075em] transition-colors hover:text-foreground ${
                emphasize ? "text-foreground" : "text-secondary-foreground"
              } ${headerAction ? "pr-12" : ""}`}
              onClick={() => setGroupExpanded(groupId, !expanded)}
            >
              <span aria-hidden="true">
                <ChevronRightIcon
                  className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150 ${
                    expanded ? "rotate-90" : ""
                  }`}
                />
              </span>
              {icon}
              <span className="truncate">{title}</span>
            </button>
          </h2>
          {headerAction && (
            <div className="absolute inset-y-0 right-2 flex items-center">{headerAction}</div>
          )}
        </div>
        <Collapse id={contentId} open={expanded}>
          {
            <>
              {groupSessions.map((session) => (
                <SessionWithChildren
                  key={session.id}
                  session={session}
                  environmentName={
                    session.environmentId
                      ? environmentNamesById.get(session.environmentId)
                      : undefined
                  }
                  childrenMap={childrenMap}
                  hasUnreadDescendants={unreadDescendantRootIds.has(session.id)}
                  currentSessionId={currentSessionId}
                  isMobile={isMobile}
                  onArchive={handleArchiveSession}
                  onSessionSelect={onSessionSelect}
                  onMarkLatestMessageRead={handleMarkLatestMessageRead}
                  onMarkHierarchyRead={handleMarkHierarchyRead}
                  folderMenu={folderMenu}
                />
              ))}
              {groupSessions.length === 0 && emptyLabel !== undefined && (
                <div className="px-4 py-2 pl-9 text-xs text-muted-foreground">{emptyLabel}</div>
              )}
              {Boolean(pagination.error) && (
                <div className="mx-3 my-1 flex items-center justify-between gap-2 px-1 py-2 text-xs text-destructive">
                  <span>Unable to load {title.toLowerCase()}</span>
                  <Button variant="ghost" size="sm" onClick={() => void pagination.retry()}>
                    Retry
                  </Button>
                </div>
              )}
              {pagination.hasMore && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mx-3 my-1 w-[calc(100%-1.5rem)] text-xs text-muted-foreground"
                  disabled={pagination.loadingMore}
                  onClick={pagination.loadMore}
                >
                  {pagination.loadingMore ? "Loading..." : `Load more ${title.toLowerCase()}`}
                </Button>
              )}
            </>
          }
        </Collapse>
      </section>
    );
  };

  const newFolderDropZone = sessionDropZone(
    "new-folder",
    () => true,
    (sessionId) => setFolderDialog({ mode: "create", fileSessionId: sessionId })
  );

  return (
    <aside
      className={
        isDrawer
          ? "flex h-dvh w-72 flex-col border-r border-border-muted bg-shell-sidebar"
          : "flex h-full w-full flex-col"
      }
    >
      {isDrawer && (
        <div className="flex h-11 shrink-0 items-center justify-between px-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggle}
            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            title={`Toggle sidebar (${labels["toggle-sidebar"]})`}
            aria-label={`Toggle sidebar (${labels["toggle-sidebar"]})`}
          >
            <SidebarIcon className="w-4 h-4" />
          </Button>
          <Link
            href={SETTINGS_DESTINATION.href}
            onClick={handleNavigationSelect}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
              pathname === SETTINGS_DESTINATION.href
                ? "text-foreground bg-muted"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
            title={SETTINGS_DESTINATION.label}
          >
            <SettingsDestinationIcon className="w-4 h-4" />
          </Link>
        </div>
      )}

      <div className={`flex flex-col gap-px px-2 pb-2 ${isDrawer ? "" : "pt-2"}`}>
        {hasPermission("sessions.create") && (
          <button
            type="button"
            onClick={onNewSession}
            title={`New session (${labels["new-session"]})`}
            aria-label={`New session (${labels["new-session"]})`}
            className="mb-1 flex h-7 items-center gap-2 rounded-md bg-muted px-1.5 text-[13px] font-medium text-muted-foreground transition hover:bg-foreground/10 hover:text-foreground"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-sm bg-foreground/10">
              <PlusIcon className="h-3 w-3" />
            </span>
            New session
            <ShortcutHint label={labels["new-session"]} />
          </button>
        )}
        <button
          type="button"
          onClick={onSearchSessions}
          title={`Quick search recent sessions (${labels["open-command-menu"]})`}
          aria-label={`Quick search recent sessions (${labels["open-command-menu"]})`}
          className="flex h-7 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <SearchIcon className="h-3.5 w-3.5" />
          Search
          <ShortcutHint label={labels["open-command-menu"]} />
        </button>
        {isDrawer &&
          PRIMARY_APP_DESTINATIONS.filter((destination) =>
            hasPermission(destination.requiredPermission)
          ).map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href === "/sessions" ? buildSessionsHref(teamQuery) : href}
              onClick={handleNavigationSelect}
              aria-current={
                pathname === href || pathname?.startsWith(`${href}/`) ? "page" : undefined
              }
              className={`flex h-7 items-center gap-2 rounded-md px-2 text-[13px] transition ${
                pathname === href || pathname?.startsWith(`${href}/`)
                  ? "text-foreground bg-muted"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </Link>
          ))}
      </div>

      <div className="px-3 pb-1 empty:hidden">
        <TeamSwitcher onNavigate={handleNavigationSelect} />
      </div>

      <div className="px-2 py-2">
        <ToggleGroup
          type="single"
          value={sessionCreatorFilter ?? ""}
          onValueChange={(value) => {
            if (value === "all" || value === "mine") {
              setSessionCreatorFilter(value);
            }
          }}
          className="flex justify-start gap-0.5"
          aria-label="Session owner filter"
        >
          <ToggleGroupItem
            value="all"
            className="h-6 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground data-[state=on]:bg-foreground/10 data-[state=on]:text-foreground"
          >
            All
          </ToggleGroupItem>
          <ToggleGroupItem
            value="mine"
            className="h-6 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground data-[state=on]:bg-foreground/10 data-[state=on]:text-foreground"
          >
            Mine
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {/* Session List */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <SessionListSkeleton />
        ) : (
          <>
            {needsAttention.length === 0 &&
            inProgress.length === 0 &&
            finished.length === 0 &&
            reviews.length === 0 ? (
              hasSessionListError ? (
                <div className="flex items-center justify-between gap-2 px-4 py-8 text-sm text-destructive">
                  <span>Unable to load sessions</span>
                  <Button variant="ghost" size="sm" onClick={() => void refreshSnapshot()}>
                    Retry
                  </Button>
                </div>
              ) : (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {emptyMessage}
                </div>
              )
            ) : (
              <>
                {renderSessionGroup("needs-attention", "Needs attention", needsAttention, {
                  pagination: sectionPagination.needsAttention,
                  emphasize: true,
                  // Rows can come from the stored selection before memberships confirm the
                  // scope this confirmation names.
                  headerAction: needsAttention.length > 0 && !loadingTeams && (
                    <MarkAllReadButton
                      count={sectionPagination.needsAttention.hasMore ? null : attentionUnreadCount}
                      scopeLabel={attentionScopeLabel}
                      onConfirm={handleMarkAllAttentionRead}
                    />
                  ),
                })}
                {foldered.folderGroups.map(({ folder, sessions: folderSessions }) => (
                  <div key={folder.id}>
                    {renderSessionGroup(
                      `${FOLDER_GROUP_ID_PREFIX}${folder.id}`,
                      folder.name,
                      folderSessions,
                      {
                        icon: (
                          <FolderIcon
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          />
                        ),
                        emptyLabel: "No sessions",
                        dropFolderId: folder.id,
                        headerAction: (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                aria-label={`Folder actions for ${folder.name}`}
                                className="flex h-6 w-6 items-center justify-center text-muted-foreground opacity-0 transition hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100"
                              >
                                <MoreIcon className="h-4 w-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => setFolderDialog({ mode: "rename", folder })}
                              >
                                Rename
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setFolderPendingDelete(folder)}>
                                Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ),
                      }
                    )}
                  </div>
                ))}
                {renderSessionGroup("in-progress", "In progress", foldered.inProgress, {
                  pagination: sectionPagination.inProgress,
                  dropFolderId: null,
                })}
                {renderSessionGroup("recent", "Recent", foldered.finished, {
                  pagination: sectionPagination.finished,
                  dropFolderId: null,
                })}
                {/* GitHub PR reviews sit apart so their volume doesn't bury other work. */}
                {renderSessionGroup("reviews", "Reviews", foldered.reviews, {
                  pagination: sectionPagination.reviews,
                  dropFolderId: null,
                })}
              </>
            )}

            {hasPermission("sessions.read") && (
              <Link
                href={buildSessionsHref({ ...teamQuery, lifecycle: "archived" })}
                onClick={handleNavigationSelect}
                className="mt-1 flex h-7 items-center gap-1.5 pl-4 pr-2 text-[10px] font-semibold uppercase tracking-[0.075em] text-secondary-foreground transition hover:text-foreground"
              >
                <ChevronRightIcon className="h-3 w-3" />
                Archived
              </Link>
            )}
            <button
              type="button"
              onClick={() => setFolderDialog({ mode: "create" })}
              data-drop-target={newFolderDropZone.active ? "" : undefined}
              className={`flex h-7 w-full items-center gap-1.5 rounded-md pl-4 pr-2 text-left text-[10px] font-semibold uppercase tracking-[0.075em] text-secondary-foreground transition hover:text-foreground ${
                newFolderDropZone.active
                  ? "bg-accent/10 text-foreground ring-1 ring-inset ring-accent/60"
                  : ""
              }`}
              {...newFolderDropZone.handlers}
            >
              <PlusIcon className="h-3 w-3" />
              New folder
            </button>
          </>
        )}
      </div>

      {isDrawer && (
        <div className="flex items-center gap-1 border-t border-border-muted px-2 py-1.5">
          <div className="min-w-0 flex-1">
            <UserMenu user={authSession?.user} />
          </div>
          <ClaudeUsageIndicator side="top" />
        </div>
      )}

      <SessionFolderNameDialog
        open={folderDialog !== null}
        onOpenChange={(open) => {
          if (!open) setFolderDialog(null);
        }}
        title={folderDialog?.mode === "rename" ? "Rename folder" : "New folder"}
        description={
          folderDialog?.mode === "rename"
            ? "Folders are private to you."
            : folderDialog?.fileSessionId
              ? "Create a private folder and move this session into it."
              : "Create a private folder to organize your sidebar."
        }
        actionLabel={folderDialog?.mode === "rename" ? "Rename" : "Create"}
        initialName={folderDialog?.mode === "rename" ? folderDialog.folder.name : ""}
        onSubmit={handleFolderDialogSubmit}
      />
      <ConfirmationDialog
        open={folderPendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setFolderPendingDelete(null);
        }}
        title="Delete folder"
        description={`Delete "${folderPendingDelete?.name ?? ""}"? Its sessions move back to their usual groups.`}
        actionLabel="Delete"
        onConfirm={handleConfirmDeleteFolder}
      />
    </aside>
  );
}
