"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType, ReactNode } from "react";
import { PRIMARY_APP_DESTINATIONS, SETTINGS_DESTINATION } from "@/components/app-destinations";
import { UserMenu } from "@/components/sidebar-user-menu";
import { ClaudeUsageIndicator } from "@/components/usage-rings";
import { HomeIcon, PlusIcon, SearchIcon, SidebarIcon } from "@/components/ui/icons";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useCurrentUserAuthorization } from "@/hooks/use-current-user-authorization";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useActiveTeam } from "@/hooks/use-active-team";
import { useAuthSession } from "@/lib/auth-session";
import { buildSessionsHref, SESSIONS_PATH } from "@/lib/session-discovery";

/** Width of the navigation rail; the title bar lines its first control up with it. */
export const NAVIGATION_RAIL_WIDTH_PX = 52;

function isCurrent(pathname: string | null, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || Boolean(pathname?.startsWith(`${href}/`));
}

const RAIL_BUTTON_CLASS =
  "relative flex size-9 items-center justify-center rounded-[10px] outline-hidden transition-colors focus-visible:ring-1 focus-visible:ring-ring";

function railButtonClass(active: boolean): string {
  return `${RAIL_BUTTON_CLASS} ${
    active
      ? "bg-foreground/10 text-foreground"
      : "text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
  }`;
}

/** Called before a rail link navigates; `event.preventDefault()` keeps the page. */
type RailNavigationGuard = (event: { preventDefault: () => void }) => void;

function RailLink({
  href,
  label,
  icon: Icon,
  active,
  onNavigate,
}: {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  active: boolean;
  onNavigate?: RailNavigationGuard;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href}
          aria-label={label}
          aria-current={active ? "page" : undefined}
          onNavigate={onNavigate}
          className={railButtonClass(active)}
        >
          <Icon className="size-[18px]" />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The thin column of app sections at the window's left edge, with settings and the
 * signed-in account at its foot. Sessions themselves live in the sidebar beside it.
 */
export function AppRail({ onNavigate }: { onNavigate?: RailNavigationGuard }) {
  const pathname = usePathname();
  const { hasPermission } = useCurrentUserAuthorization();
  const { data: authSession } = useAuthSession();
  const { activeTeamId, scope } = useActiveTeam();
  const teamQuery = { teamIds: activeTeamId ? [activeTeamId] : undefined, scope };

  return (
    <TooltipProvider delayDuration={300}>
      <nav
        aria-label="Sections"
        className="flex min-h-0 shrink-0 flex-col items-center gap-1.5 overflow-y-auto pt-1 pb-2"
        style={{ width: NAVIGATION_RAIL_WIDTH_PX }}
      >
        <RailLink
          href="/"
          label="Home"
          icon={HomeIcon}
          active={isCurrent(pathname, "/")}
          onNavigate={onNavigate}
        />
        {PRIMARY_APP_DESTINATIONS.filter((destination) =>
          hasPermission(destination.requiredPermission)
        ).map(({ href, label, icon }) => (
          <RailLink
            key={href}
            href={href === SESSIONS_PATH ? buildSessionsHref(teamQuery) : href}
            label={label}
            icon={icon}
            active={isCurrent(pathname, href)}
            onNavigate={onNavigate}
          />
        ))}
        <div className="mt-auto flex flex-col items-center gap-1.5">
          <ClaudeUsageIndicator side="right" />
          <RailLink
            href={SETTINGS_DESTINATION.href}
            label={SETTINGS_DESTINATION.label}
            icon={SETTINGS_DESTINATION.icon}
            active={isCurrent(pathname, SETTINGS_DESTINATION.href)}
            onNavigate={onNavigate}
          />
          <UserMenu user={authSession?.user} compact />
        </div>
      </nav>
    </TooltipProvider>
  );
}

interface AppTitleBarProps {
  isSidebarOpen?: boolean;
  /** Omitted where there is no sessions sidebar to toggle, such as settings. */
  onToggleSidebar?: () => void;
  onSearchSessions?: () => void;
  onNewSession?: () => void;
}

/**
 * The window-wide bar above the rail, sidebar and page. In the desktop app it holds the
 * window controls and drags the window; the session actions appear here while the
 * sidebar is closed.
 */
export function AppTitleBar({
  isSidebarOpen = true,
  onToggleSidebar,
  onSearchSessions,
  onNewSession,
}: AppTitleBarProps) {
  const { labels } = useKeyboardShortcuts();
  const toggleLabel = `${isSidebarOpen ? "Close" : "Open"} sidebar (${labels["toggle-sidebar"]})`;
  const iconButtonClass =
    "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground";

  return (
    <div data-window-drag className="flex h-11 shrink-0 items-center gap-0.5 pr-2">
      {/* Lines the toggle up with the rail; the desktop app widens it past its window controls. */}
      <div data-window-inset aria-hidden="true" className="h-full w-3 shrink-0" />
      {onToggleSidebar && (
        <button
          type="button"
          onClick={onToggleSidebar}
          className={iconButtonClass}
          title={toggleLabel}
          aria-label={toggleLabel}
        >
          <SidebarIcon className="size-4" />
        </button>
      )}
      {!isSidebarOpen && (
        <>
          {onSearchSessions && (
            <button
              type="button"
              onClick={onSearchSessions}
              className={iconButtonClass}
              title={`Quick search recent sessions (${labels["open-command-menu"]})`}
              aria-label={`Quick search recent sessions (${labels["open-command-menu"]})`}
            >
              <SearchIcon className="size-4" />
            </button>
          )}
          {onNewSession && (
            <button
              type="button"
              onClick={onNewSession}
              className={iconButtonClass}
              title={`New session (${labels["new-session"]})`}
              aria-label={`New session (${labels["new-session"]})`}
            >
              <PlusIcon className="size-4" />
            </button>
          )}
        </>
      )}
      <div className="h-full flex-1" />
    </div>
  );
}

interface AppFrameProps {
  titleBar: ReactNode;
  /** The column beside the rail: sessions in the app, categories in settings. */
  panel?: ReactNode;
  /** Whether the panel is showing; it slides shut when false. Defaults to open. */
  isPanelOpen?: boolean;
  /** Runs before a rail link leaves the page, so a page with unsaved edits can stay. */
  onNavigate?: RailNavigationGuard;
  children: ReactNode;
}

/**
 * The app window on wider screens: a frame holding the title bar, the section rail, an
 * optional panel and the page as a card, like desktop editors.
 */
export function AppFrame({
  titleBar,
  panel,
  isPanelOpen = true,
  onNavigate,
  children,
}: AppFrameProps) {
  const showsPanel = Boolean(panel) && isPanelOpen;
  return (
    // `relative` keeps absolutely positioned content inside the frame's clip, so nothing a page
    // draws can make the document taller than the window and scroll the whole app.
    <div className="relative flex h-dvh flex-col overflow-hidden bg-shell-frame">
      {titleBar}
      <div className="flex min-h-0 flex-1">
        <AppRail onNavigate={onNavigate} />
        {panel && (
          <div
            data-testid="app-frame-panel"
            inert={!isPanelOpen}
            aria-hidden={!isPanelOpen}
            className={`mb-1.5 shrink-0 overflow-hidden transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              isPanelOpen ? "w-64" : "w-0"
            }`}
          >
            <div className="h-full w-64 overflow-hidden rounded-l-[10px] border-y border-l border-border-muted bg-shell-sidebar">
              {panel}
            </div>
          </div>
        )}
        <main
          className={`mr-1.5 mb-1.5 min-w-0 flex-1 overflow-hidden rounded-[10px] border border-border-muted bg-background transition-[border-radius] duration-300 ${
            showsPanel ? "rounded-l-none" : ""
          }`}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
