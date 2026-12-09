"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MOBILE_BREAKPOINT, useMediaQuerySnapshot } from "@/hooks/use-media-query";
import { supportsRepoImages } from "@/lib/sandbox-provider";
import { SettingsViewportProvider } from "@/components/settings/settings-viewport-context";
import { SettingsNav } from "@/components/settings/settings-nav";
import { AppFrame, AppTitleBar } from "@/components/app-shell";
import { ActiveTeamProvider } from "@/hooks/use-active-team";
import { resolveSettingsCategory } from "@/components/settings/settings-registry";
import { useCurrentUserAuthorization } from "@/hooks/use-current-user-authorization";
import { useMeTeams } from "@/hooks/use-teams";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  SettingsNavigationGuardProvider,
  useConfirmSettingsNavigation,
} from "./settings-navigation-guard";

/**
 * Hosts responsive settings content and redirects routes whose category is unavailable to the current user.
 */
export function SettingsShell({ children }: { children: React.ReactNode }) {
  return (
    <SettingsNavigationGuardProvider>
      <SettingsShellContent>{children}</SettingsShellContent>
    </SettingsNavigationGuardProvider>
  );
}

function SettingsShellContent({ children }: { children: React.ReactNode }) {
  const confirmNavigation = useConfirmSettingsNavigation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isMobile = useMediaQuerySnapshot(MOBILE_BREAKPOINT);
  const isHydrated = isMobile !== undefined;
  const tab = searchParams.get("tab");
  const { hasPermission, loading } = useCurrentUserAuthorization();
  const { teams, loading: teamsLoading, error: teamsError } = useMeTeams();
  const canEditTeam = teams.some((team) => team.capabilities?.canEditMetadata === true);
  const requestedCategory = pathname.startsWith("/settings/integrations/")
    ? "integrations"
    : pathname.startsWith("/settings/teams/")
      ? "teams"
      : tab;
  const activeCategory = resolveSettingsCategory(
    requestedCategory,
    supportsRepoImages(),
    hasPermission,
    canEditTeam
  );
  const categoryRedirectRequired =
    requestedCategory !== null && activeCategory !== requestedCategory;
  const teamLookupFailed =
    requestedCategory === "teams" && !!teamsError && !hasPermission("workspace.members.manage");

  useEffect(() => {
    if (
      isHydrated &&
      !loading &&
      !(requestedCategory === "teams" && teamsLoading) &&
      !teamLookupFailed &&
      categoryRedirectRequired
    ) {
      router.replace(`/settings?tab=${activeCategory}`);
    }
  }, [
    activeCategory,
    categoryRedirectRequired,
    isHydrated,
    loading,
    requestedCategory,
    teamLookupFailed,
    teamsLoading,
    router,
  ]);

  if (teamLookupFailed) {
    return (
      <main className="h-dvh bg-background p-6">
        <ErrorBanner>Failed to load teams.</ErrorBanner>
      </main>
    );
  }

  if (
    !isHydrated ||
    loading ||
    (requestedCategory === "teams" && teamsLoading) ||
    categoryRedirectRequired
  ) {
    return <main className="h-dvh overflow-hidden bg-background" aria-busy="true" />;
  }

  if (isMobile) {
    return (
      <SettingsViewportProvider value={true}>
        <main className="h-dvh overflow-hidden">{children}</main>
      </SettingsViewportProvider>
    );
  }

  return (
    <SettingsViewportProvider value={false}>
      <ActiveTeamProvider>
        <AppFrame
          titleBar={<AppTitleBar />}
          onNavigate={(event) => {
            if (!confirmNavigation()) event.preventDefault();
          }}
          panel={
            <SettingsNav
              activeCategory={activeCategory}
              onSelect={(category) => {
                if (category !== activeCategory && !confirmNavigation()) return;
                router.push(`/settings?tab=${category}`);
              }}
            />
          }
        >
          <div className="h-full overflow-y-auto px-8 py-10 lg:px-12">
            <div className="mx-auto max-w-3xl">{children}</div>
          </div>
        </AppFrame>
      </ActiveTeamProvider>
    </SettingsViewportProvider>
  );
}
