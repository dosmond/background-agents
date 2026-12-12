import useSWR from "swr";
import {
  providerUsageResponseSchema,
  type ProviderUsageResponse,
} from "@open-inspect/shared/types/provider-usage";
import { useCurrentUserAuthorization } from "@/hooks/use-current-user-authorization";
import { browserApiFetch, type BrowserApiPath } from "@/lib/browser-api-fetch";

export const CLAUDE_USAGE_KEY: BrowserApiPath = "/api/model-provider-usage/anthropic";
/** The control plane caches readings for about this long, so polling faster gains nothing. */
export const CLAUDE_USAGE_REFRESH_INTERVAL_MS = 60_000;

/** Asks the desktop app for this computer's Claude usage (see `claudeUsage` in its preload). */
export const DESKTOP_CLAUDE_USAGE_KEY = "desktop:claude-usage";

type DesktopUsageBridge = { claudeUsage?: () => Promise<unknown> };

function desktopUsageBridge(): DesktopUsageBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { desktop?: DesktopUsageBridge }).desktop;
}

/**
 * The desktop app's reading, from the Claude Code sign-in on that computer, which may
 * read usage that a cloud connection's token may not. Null when there is none to show.
 */
async function readDesktopClaudeUsage(): Promise<ProviderUsageResponse | null> {
  try {
    const parsed = providerUsageResponseSchema.safeParse(
      await desktopUsageBridge()?.claudeUsage?.()
    );
    return parsed.success && parsed.data.status === "available" ? parsed.data : null;
  } catch {
    return null;
  }
}

async function fetchClaudeUsage(path: BrowserApiPath): Promise<ProviderUsageResponse> {
  const response = await browserApiFetch(path);
  if (!response.ok) throw new Error(`Claude usage request failed (${response.status})`);
  const parsed = providerUsageResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error("Invalid Claude usage response");
  return parsed.data;
}

/**
 * The connected Claude subscription's five-hour and weekly usage. Polls once a
 * minute while the tab is visible (SWR pauses hidden tabs). In the desktop app,
 * the Claude Code sign-in on that computer is asked first; otherwise, or when it
 * has nothing, the control plane is, for users who may read provider accounts.
 */
export function useClaudeUsage(): ProviderUsageResponse | undefined {
  const { hasPermission } = useCurrentUserAuthorization();
  const canReadServer = hasPermission("provider_accounts.read");
  const hasDesktop = Boolean(desktopUsageBridge()?.claudeUsage);
  const { data } = useSWR(
    hasDesktop || canReadServer ? [DESKTOP_CLAUDE_USAGE_KEY, hasDesktop, canReadServer] : null,
    async (): Promise<ProviderUsageResponse | undefined> => {
      const local = hasDesktop ? await readDesktopClaudeUsage() : null;
      if (local) return local;
      return canReadServer ? fetchClaudeUsage(CLAUDE_USAGE_KEY) : undefined;
    },
    {
      refreshInterval: CLAUDE_USAGE_REFRESH_INTERVAL_MS,
      refreshWhenHidden: false,
      shouldRetryOnError: false,
      keepPreviousData: true,
    }
  );
  return data;
}
