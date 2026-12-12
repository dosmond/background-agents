"use client";

import Link from "next/link";
import { useState, useCallback, useEffect, useRef, type TouchEvent } from "react";
import { pullRequestSummaryDisplay } from "@/lib/pr-summary";
import { PullRequestStateIcon } from "@/components/pr-state-icon";
import { formatRelativeTime } from "@/lib/time";
import {
  MoreIcon,
  ArchiveIcon,
  BranchIcon,
  BoxIcon,
  CheckIcon,
  FolderIcon,
  PlusIcon,
} from "@/components/ui/icons";
import { formatSessionRepositoriesLabel } from "@/lib/repo-label";
import { useSessionRename } from "@/hooks/use-session-rename";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { SessionItem } from "@/hooks/use-sidebar-sessions";
import { buildSessionHref } from "@/lib/session-list";
import type { SessionFolder } from "@open-inspect/shared/types/session-folders";

/** The viewer's personal folders, offered from a session row's actions menu. */
export interface SessionFolderMenu {
  folders: readonly SessionFolder[];
  folderIdBySessionId: ReadonlyMap<string, string>;
  /** Files the session into a folder, or back into the default groups with `null`. */
  onMove: (sessionId: string, folderId: string | null) => void;
  /** Asks for a new folder's name, then files the session into it. */
  onMoveToNewFolder: (sessionId: string) => void;
  /** The row is being dragged toward a folder, and when that drag ends. */
  onDragStart?: (sessionId: string) => void;
  onDragEnd?: () => void;
}

/** Carries a dragged sidebar row's session ID to the folder it is dropped on. */
export const SESSION_DRAG_TYPE = "application/x-open-inspect-session";

const MOBILE_LONG_PRESS_MS = 450;
const MOBILE_LONG_PRESS_MOVE_THRESHOLD_PX = 10;

/**
 * Displays a session with lifecycle controls from its server-computed capabilities.
 */
export function SessionListItem({
  session,
  environmentName,
  isActive,
  isMobile,
  hasUnreadDescendants = false,
  onArchive,
  onSessionSelect,
  onMarkLatestMessageRead,
  onMarkHierarchyRead,
  folderMenu,
}: {
  session: SessionItem;
  environmentName?: string;
  isActive: boolean;
  isMobile: boolean;
  /** Whether any session nested under this one in the list is unread. */
  hasUnreadDescendants?: boolean;
  /** Archives the session; the list owns the request, so the row hands off at once. */
  onArchive: (sessionId: string) => void;
  onSessionSelect?: () => void;
  onMarkLatestMessageRead: (sessionId: string) => Promise<void>;
  /** Marks this session and every session nested under it as read. */
  onMarkHierarchyRead?: (rootSessionId: string) => Promise<void>;
  folderMenu?: SessionFolderMenu;
}) {
  const canManageLifecycle = session.capabilities?.canManageLifecycle ?? false;
  const canRead = session.capabilities?.canRead === true;
  const canMarkRead = canRead && session.readState.unread;
  // Only offered when it reaches beyond what "Mark as read" covers.
  const canMarkHierarchyRead = canRead && onMarkHierarchyRead !== undefined && hasUnreadDescendants;
  const hasUnread = session.readState.unread || canMarkHierarchyRead;
  // Filing needs only read access: folders are the viewer's own organization.
  const canFile = canRead && folderMenu !== undefined;
  const currentFolderId = folderMenu?.folderIdBySessionId.get(session.id) ?? null;
  // Rows are dragged into folders with a pointer; touch keeps the actions menu.
  const canDrag = canFile && !isMobile;
  const hasActions = canManageLifecycle || canMarkRead || canMarkHierarchyRead || canFile;
  const showHoverArchive = canManageLifecycle && !isMobile;
  const timestamp = session.updatedAt || session.createdAt;
  const relativeTime = formatRelativeTime(timestamp);
  const repoInfo = formatSessionRepositoriesLabel(
    session.repoOwner,
    session.repoName,
    session.repositories
  );
  const prDisplay = pullRequestSummaryDisplay(session.pullRequestSummary);
  const { optimisticTitle, renameSession } = useSessionRename({
    sessionId: session.id,
    currentTitle: session.title,
  });
  const displayTitle = optimisticTitle ?? session.title ?? repoInfo;
  // Orphan child (parent filtered out) — show a subtle badge
  const isOrphanChild = session.parentSessionId && session.spawnSource === "agent";
  const [isRenaming, setIsRenaming] = useState(false);
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const [isMarkingRead, setIsMarkingRead] = useState(false);
  const [title, setTitle] = useState(displayTitle);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const isStartingRenameRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isRenaming) {
      setTitle(displayTitle);
    }
  }, [displayTitle, isRenaming]);

  const handleStartRename = () => {
    if (!canManageLifecycle) return;
    isStartingRenameRef.current = true;
    setIsActionsOpen(false);
    setTitle(displayTitle);
    setIsRenaming(true);
  };

  useEffect(() => {
    if (!isRenaming) return;

    const timeout = window.setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [isRenaming]);

  const handleCancelRename = () => {
    setTitle(displayTitle);
    setIsRenaming(false);
  };

  // One click: the sidebar offers an undo toast instead of asking first.
  const handleArchive = () => {
    if (!canManageLifecycle) return;
    setIsActionsOpen(false);
    onArchive(session.id);
  };

  const handleMarkRead = async (markRead: (sessionId: string) => Promise<void>) => {
    if (isMarkingRead) return;
    setIsActionsOpen(false);
    setIsMarkingRead(true);
    try {
      await markRead(session.id);
    } catch (error) {
      console.error("Failed to mark session read", error);
    } finally {
      setIsMarkingRead(false);
    }
  };

  const handleRenameSubmit = async () => {
    const trimmed = title.trim();

    if (!trimmed || trimmed === displayTitle) {
      setIsRenaming(false);
      return;
    }

    setIsRenaming(false);

    const success = await renameSession(trimmed);
    if (!success) {
      setIsRenaming(true);
    }
  };

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const handleTouchStart = useCallback(
    (event: TouchEvent<HTMLAnchorElement>) => {
      if (!isMobile) return;

      const touch = event.touches[0];
      if (!touch) return;

      longPressTriggeredRef.current = false;
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      clearLongPressTimer();
      longPressTimerRef.current = window.setTimeout(() => {
        if (!hasActions) return;
        longPressTriggeredRef.current = true;
        setIsActionsOpen(true);
      }, MOBILE_LONG_PRESS_MS);
    },
    [clearLongPressTimer, hasActions, isMobile]
  );

  const handleTouchMove = useCallback(
    (event: TouchEvent<HTMLAnchorElement>) => {
      if (!isMobile) return;

      const start = touchStartRef.current;
      const touch = event.touches[0];
      if (!start || !touch) return;

      const deltaX = touch.clientX - start.x;
      const deltaY = touch.clientY - start.y;
      if (Math.hypot(deltaX, deltaY) > MOBILE_LONG_PRESS_MOVE_THRESHOLD_PX) {
        clearLongPressTimer();
      }
    },
    [clearLongPressTimer, isMobile]
  );

  const handleTouchEnd = useCallback(() => {
    clearLongPressTimer();
    touchStartRef.current = null;
  }, [clearLongPressTimer]);

  useEffect(() => {
    return () => clearLongPressTimer();
  }, [clearLongPressTimer]);

  return (
    <div
      className={`group relative mx-2 block rounded-md px-2 py-1.5 transition ${
        isActive ? "bg-accent-muted" : "hover:bg-muted"
      }`}
    >
      {isRenaming ? (
        <>
          <input
            ref={renameInputRef}
            autoFocus
            aria-label="Session title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={handleRenameSubmit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                handleCancelRename();
              }
            }}
            className="w-full text-[13px] leading-tight bg-transparent text-foreground outline-hidden focus:ring-inset focus:ring-ring pr-8"
          />
          <div className="flex items-center gap-1 mt-0.5 text-[11px] text-muted-foreground">
            <span>{relativeTime}</span>
            <span>·</span>
            <span className="truncate">{repoInfo}</span>
          </div>
        </>
      ) : (
        <Link
          href={buildSessionHref(session)}
          onClick={(event) => {
            if (longPressTriggeredRef.current) {
              event.preventDefault();
              longPressTriggeredRef.current = false;
              return;
            }
            if (isMobile) {
              onSessionSelect?.();
            }
          }}
          onContextMenu={(event) => {
            if (isMobile) {
              event.preventDefault();
            }
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          draggable={canDrag}
          onDragStart={(event) => {
            if (!canDrag) {
              event.preventDefault();
              return;
            }
            event.dataTransfer.setData(SESSION_DRAG_TYPE, session.id);
            event.dataTransfer.effectAllowed = "move";
            folderMenu?.onDragStart?.(session.id);
          }}
          onDragEnd={() => folderMenu?.onDragEnd?.()}
          className={`block ${
            !showHoverArchive
              ? "pr-8"
              : isActionsOpen
                ? "pr-14"
                : "pr-8 group-hover:pr-14 group-focus-within:pr-14"
          }`}
        >
          <div className="flex items-center gap-1.5 text-[13px] leading-tight text-foreground">
            {session.readState.unread && (
              <>
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span className="sr-only">Unread</span>
              </>
            )}
            {prDisplay && <PullRequestStateIcon state={prDisplay.state} label={prDisplay.label} />}
            <span className={`truncate ${session.readState.unread ? "font-semibold" : ""}`}>
              {displayTitle}
            </span>
            {session.status === "failed" && (
              <span className="shrink-0 text-xs font-medium text-destructive">Failed</span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5 text-[11px] text-muted-foreground">
            <span>{relativeTime}</span>
            <span>·</span>
            <span className="truncate">{repoInfo}</span>
            {environmentName && (
              <>
                <span>·</span>
                <BoxIcon className="w-3 h-3 shrink-0" />
                <span className="truncate">{environmentName}</span>
              </>
            )}
            {isOrphanChild && (
              <>
                <span>·</span>
                <span className="text-accent">sub-task</span>
              </>
            )}
            {session.baseBranch && session.baseBranch !== "main" && (
              <>
                <span>·</span>
                <BranchIcon className="w-3 h-3 shrink-0" />
                <span className="truncate">{session.baseBranch}</span>
              </>
            )}
          </div>
        </Link>
      )}

      {hasActions && (
        <div className="absolute inset-y-0 right-2 flex items-center">
          {showHoverArchive && !isRenaming && (
            <button
              type="button"
              aria-label="Archive session"
              title="Archive"
              onClick={handleArchive}
              className={`h-6 w-6 items-center justify-center text-muted-foreground transition hover:bg-muted hover:text-foreground ${
                isActionsOpen ? "flex" : "hidden group-hover:flex group-focus-within:flex"
              }`}
            >
              <ArchiveIcon className="w-4 h-4" />
            </button>
          )}
          <DropdownMenu open={isActionsOpen} onOpenChange={setIsActionsOpen}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Session actions"
                aria-hidden={isMobile && !hasUnread ? "true" : undefined}
                tabIndex={isMobile && !hasUnread ? -1 : undefined}
                className={`items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition data-[state=open]:opacity-100 ${
                  isMobile
                    ? hasUnread
                      ? "flex h-10 w-10"
                      : "pointer-events-none flex h-6 w-6 opacity-0"
                    : "flex h-6 w-6 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                }`}
              >
                <MoreIcon className="w-4 h-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(event) => {
                if (isStartingRenameRef.current) {
                  event.preventDefault();
                  isStartingRenameRef.current = false;
                }
              }}
            >
              {canManageLifecycle && (
                <DropdownMenuItem onSelect={handleStartRename}>Rename</DropdownMenuItem>
              )}
              {canMarkRead && (
                <DropdownMenuItem
                  onSelect={() => void handleMarkRead(onMarkLatestMessageRead)}
                  disabled={isMarkingRead}
                >
                  Mark as read
                </DropdownMenuItem>
              )}
              {canMarkHierarchyRead && (
                <DropdownMenuItem
                  onSelect={() => void handleMarkRead(onMarkHierarchyRead)}
                  disabled={isMarkingRead}
                >
                  Mark all as read
                </DropdownMenuItem>
              )}
              {canFile && folderMenu && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <FolderIcon className="w-4 h-4" />
                    Move to folder
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {folderMenu.folders.map((folder) => (
                      <DropdownMenuItem
                        key={folder.id}
                        disabled={folder.id === currentFolderId}
                        onSelect={() => folderMenu.onMove(session.id, folder.id)}
                      >
                        {folder.id === currentFolderId ? (
                          <CheckIcon className="w-4 h-4" />
                        ) : (
                          <FolderIcon className="w-4 h-4" />
                        )}
                        <span className="truncate">{folder.name}</span>
                      </DropdownMenuItem>
                    ))}
                    {folderMenu.folders.length > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={() => folderMenu.onMoveToNewFolder(session.id)}>
                      <PlusIcon className="w-4 h-4" />
                      New folder…
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {canFile && folderMenu && currentFolderId && (
                <DropdownMenuItem onSelect={() => folderMenu.onMove(session.id, null)}>
                  Remove from folder
                </DropdownMenuItem>
              )}
              {canManageLifecycle && (
                <DropdownMenuItem onSelect={handleArchive}>
                  <ArchiveIcon className="w-4 h-4" />
                  Archive
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}

export function ChildSessionListItem({
  session,
  isActive,
  isMobile,
  onSessionSelect,
  depth,
  onMarkLatestMessageRead,
}: {
  session: SessionItem;
  isActive: boolean;
  isMobile: boolean;
  onSessionSelect?: () => void;
  depth: number;
  onMarkLatestMessageRead: (sessionId: string) => Promise<void>;
}) {
  const [isMarkingLatestRead, setIsMarkingLatestRead] = useState(false);
  const canMarkRead = session.capabilities?.canRead === true && session.readState.unread;
  const timestamp = session.updatedAt || session.createdAt;
  const relativeTime = formatRelativeTime(timestamp);
  const prDisplay = pullRequestSummaryDisplay(session.pullRequestSummary);
  const displayTitle = session.title || "Sub-task";
  const paddingLeftRem = 1.25 + Math.max(depth - 1, 0) * 1;
  const handleMarkLatestMessageRead = async () => {
    if (!canMarkRead || isMarkingLatestRead) return;
    setIsMarkingLatestRead(true);
    try {
      await onMarkLatestMessageRead(session.id);
    } catch (error) {
      console.error("Failed to mark session read", error);
    } finally {
      setIsMarkingLatestRead(false);
    }
  };
  return (
    <div className="group relative">
      <Link
        href={buildSessionHref(session)}
        onClick={() => {
          if (isMobile) onSessionSelect?.();
        }}
        className={`mx-2 block rounded-md py-1 pr-9 transition ${
          isActive ? "bg-accent-muted" : "hover:bg-muted"
        }`}
        style={{ paddingLeft: `${paddingLeftRem}rem` }}
      >
        <div className="flex items-center gap-1.5 text-xs">
          {session.readState.unread && (
            <>
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <span className="sr-only">Unread</span>
            </>
          )}
          <span className="shrink-0 text-muted-foreground">{relativeTime}</span>
          {prDisplay && <PullRequestStateIcon state={prDisplay.state} label={prDisplay.label} />}
          <span
            className={`truncate text-foreground ${session.readState.unread ? "font-semibold" : "font-medium"}`}
          >
            {displayTitle}
          </span>
          {session.status === "failed" && (
            <span className="shrink-0 font-medium text-destructive">Failed</span>
          )}
        </div>
      </Link>
      {canMarkRead && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Session actions"
              className={`absolute inset-y-0 right-0 my-auto h-10 w-10 items-center justify-center text-muted-foreground ${
                isMobile
                  ? "flex"
                  : "invisible flex opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 data-[state=open]:visible data-[state=open]:opacity-100"
              }`}
            >
              <MoreIcon className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={handleMarkLatestMessageRead} disabled={isMarkingLatestRead}>
              Mark as read
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
