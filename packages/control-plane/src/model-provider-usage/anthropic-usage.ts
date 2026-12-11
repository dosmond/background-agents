/**
 * Claude subscription usage: the five-hour and weekly windows Claude Code
 * shows in its own usage view.
 *
 * The endpoint is undocumented. It is read the way Claude Code reads it (an
 * OAuth bearer token plus the OAuth beta header) and parsed defensively:
 * anything missing or odd becomes "no window", never an error.
 */

import { z } from "zod";
import type { ProviderUsageWindow } from "@open-inspect/shared/types/provider-usage";
import { ANTHROPIC_EXCHANGE_USER_AGENT } from "../auth/anthropic";

export const ANTHROPIC_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const ANTHROPIC_OAUTH_BETA_HEADER = "oauth-2025-04-20";
export const ANTHROPIC_USAGE_TIMEOUT_MS = 10_000;

export interface AnthropicUsage {
  fiveHour: ProviderUsageWindow | null;
  sevenDay: ProviderUsageWindow | null;
}

export type AnthropicUsageFetchResult =
  | { kind: "ok"; usage: AnthropicUsage }
  | { kind: "unauthorized" }
  | { kind: "insufficient_scope" }
  | { kind: "rate_limited" }
  | { kind: "upstream_error"; status?: number };

/** Each window is checked on its own, so one malformed window does not hide the other. */
const usageBodySchema = z.object({
  five_hour: z.unknown().optional(),
  seven_day: z.unknown().optional(),
});

const windowSchema = z.object({
  utilization: z.unknown().optional(),
  resets_at: z.unknown().optional(),
});

function parseWindow(value: unknown): ProviderUsageWindow | null {
  const parsed = windowSchema.safeParse(value);
  if (!parsed.success) return null;
  const { utilization, resets_at: resetsAt } = parsed.data;
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return null;
  return {
    percent: Math.min(100, Math.max(0, utilization)),
    resetsAt: parseResetsAt(resetsAt),
  };
}

function parseResetsAt(value: unknown): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/**
 * Read `five_hour` and `seven_day` from the usage response body. Returns null
 * when the body is not an object at all; a missing, null, or malformed window
 * is reported as null. Unknown keys (such as `seven_day_opus`) are ignored.
 */
export function parseAnthropicUsageResponse(body: unknown): AnthropicUsage | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const parsed = usageBodySchema.safeParse(body);
  if (!parsed.success) return null;
  return {
    fiveHour: parseWindow(parsed.data.five_hour),
    sevenDay: parseWindow(parsed.data.seven_day),
  };
}

/**
 * Fetch usage with the account's OAuth access token. The token is sent only
 * in the Authorization header and never appears in a result or log.
 */
export async function fetchAnthropicUsage(
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<AnthropicUsageFetchResult> {
  let response: Response;
  try {
    response = await fetchImpl(ANTHROPIC_OAUTH_USAGE_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "anthropic-beta": ANTHROPIC_OAUTH_BETA_HEADER,
        Accept: "application/json",
        "User-Agent": ANTHROPIC_EXCHANGE_USER_AGENT,
      },
      signal: AbortSignal.timeout(ANTHROPIC_USAGE_TIMEOUT_MS),
    });
  } catch {
    return { kind: "upstream_error" };
  }
  if (response.status === 401) return { kind: "unauthorized" };
  // A token without the profile scope (a Claude setup token is inference-only) is refused with 403.
  if (response.status === 403) return { kind: "insufficient_scope" };
  if (response.status === 429) return { kind: "rate_limited" };
  if (!response.ok) return { kind: "upstream_error", status: response.status };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: "upstream_error", status: response.status };
  }
  const usage = parseAnthropicUsageResponse(body);
  return usage ? { kind: "ok", usage } : { kind: "upstream_error", status: response.status };
}
