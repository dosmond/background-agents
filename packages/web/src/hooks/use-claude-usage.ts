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

async function fetchClaudeUsage(path: BrowserApiPath): Promise<ProviderUsageResponse> {
  const response = await browserApiFetch(path);
  if (!response.ok) throw new Error(`Claude usage request failed (${response.status})`);
  const parsed = providerUsageResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error("Invalid Claude usage response");
  return parsed.data;
}

/**
 * The connected Claude subscription's five-hour and weekly usage. Polls once a
 * minute while the tab is visible (SWR pauses hidden tabs) and only for users
 * who may read provider accounts.
 */
export function useClaudeUsage(): ProviderUsageResponse | undefined {
  const { hasPermission } = useCurrentUserAuthorization();
  const { data } = useSWR(
    hasPermission("provider_accounts.read") ? CLAUDE_USAGE_KEY : null,
    fetchClaudeUsage,
    {
      refreshInterval: CLAUDE_USAGE_REFRESH_INTERVAL_MS,
      refreshWhenHidden: false,
      shouldRetryOnError: false,
      keepPreviousData: true,
    }
  );
  return data;
}
