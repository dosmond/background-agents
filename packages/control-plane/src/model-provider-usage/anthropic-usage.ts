/**
 * Claude subscription usage: the five-hour and weekly windows Claude Code
 * shows in its own usage view.
 *
 * Two sources, both read with the subscription's OAuth token:
 * - the usage endpoint, undocumented, read the way Claude Code reads it (an
 *   OAuth bearer token plus the OAuth beta header). It needs a profile scope
 *   that a `claude setup-token` token (inference-only) does not carry.
 * - the unified rate-limit headers on a Messages response, which any token
 *   that may run inference receives. One tiny request is made to get them.
 *
 * Both are parsed defensively: anything missing or odd becomes "no window",
 * never an error.
 */

import { z } from "zod";
import type { ProviderUsageWindow } from "@open-inspect/shared/types/provider-usage";
import { ANTHROPIC_EXCHANGE_USER_AGENT } from "../auth/anthropic";
import { ANTHROPIC_API_BASE_URL, ANTHROPIC_API_VERSION } from "../classification/clients";

export const ANTHROPIC_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const ANTHROPIC_OAUTH_BETA_HEADER = "oauth-2025-04-20";
export const ANTHROPIC_USAGE_TIMEOUT_MS = 10_000;
export const ANTHROPIC_MESSAGES_URL = `${ANTHROPIC_API_BASE_URL}/v1/messages`;
/** The cheapest current model: the probe only needs the response headers. */
export const ANTHROPIC_RATE_LIMIT_PROBE_MODEL = "claude-haiku-5-5";
/**
 * Anthropic accepts a subscription OAuth token on the Messages API only for
 * Claude Code's requests, which it recognizes by this system prompt.
 */
export const CLAUDE_CODE_SYSTEM_PROMPT =
  "You are Claude Code, Anthropic's official CLI for Claude.";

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

/** Unified rate-limit headers, per window, as subscription responses carry them. */
const RATE_LIMIT_HEADERS = {
  fiveHour: {
    utilization: "anthropic-ratelimit-unified-5h-utilization",
    reset: "anthropic-ratelimit-unified-5h-reset",
  },
  sevenDay: {
    utilization: "anthropic-ratelimit-unified-7d-utilization",
    reset: "anthropic-ratelimit-unified-7d-reset",
  },
} as const;

/** Epoch seconds below this read as seconds; at or above it, as milliseconds (year 33658+). */
const EPOCH_MILLISECONDS_THRESHOLD = 1e12;

/**
 * A utilization header as a percent. The header is a 0-1 fraction; a value
 * above 1 is taken as already being a percent. Clamped to 0-100.
 */
function parseUtilizationHeader(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const number = Number(value.trim().replace(/%$/, ""));
  if (!Number.isFinite(number)) return null;
  // Rounded to hundredths so a fraction such as 0.07 does not read as 7.000000000000001.
  const percent = Math.round((number <= 1 ? number * 100 : number) * 100) / 100;
  return Math.min(100, Math.max(0, percent));
}

/** A reset header (epoch seconds; milliseconds or an ISO date accepted) as epoch milliseconds. */
function parseResetHeader(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const trimmed = value.trim();
  const number = Number(trimmed);
  if (Number.isFinite(number)) {
    if (number <= 0) return null;
    return Math.round(number < EPOCH_MILLISECONDS_THRESHOLD ? number * 1000 : number);
  }
  return parseResetsAt(trimmed);
}

function parseHeaderWindow(
  headers: Headers,
  names: { utilization: string; reset: string }
): ProviderUsageWindow | null {
  const percent = parseUtilizationHeader(headers.get(names.utilization));
  if (percent === null) return null;
  return { percent, resetsAt: parseResetHeader(headers.get(names.reset)) };
}

/**
 * Read the five-hour and weekly windows from unified rate-limit headers. A
 * window whose utilization header is missing or unparseable is null; when
 * neither window is present the result is null.
 */
export function parseAnthropicRateLimitHeaders(headers: Headers): AnthropicUsage | null {
  const fiveHour = parseHeaderWindow(headers, RATE_LIMIT_HEADERS.fiveHour);
  const sevenDay = parseHeaderWindow(headers, RATE_LIMIT_HEADERS.sevenDay);
  return fiveHour || sevenDay ? { fiveHour, sevenDay } : null;
}

/**
 * Read usage from the rate-limit headers of a one-token Messages request made
 * with the account's OAuth token. The body is never read: only the status and
 * headers matter, and the token appears only in the Authorization header.
 *
 * A 429 that still carries the headers is a reading (a window is full), not a
 * failure.
 */
export async function fetchAnthropicRateLimitUsage(
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<AnthropicUsageFetchResult> {
  let response: Response;
  try {
    response = await fetchImpl(ANTHROPIC_MESSAGES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "anthropic-beta": ANTHROPIC_OAUTH_BETA_HEADER,
        "anthropic-version": ANTHROPIC_API_VERSION,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": ANTHROPIC_EXCHANGE_USER_AGENT,
      },
      body: JSON.stringify({
        model: ANTHROPIC_RATE_LIMIT_PROBE_MODEL,
        max_tokens: 1,
        system: CLAUDE_CODE_SYSTEM_PROMPT,
        messages: [{ role: "user", content: "hi" }],
      }),
      signal: AbortSignal.timeout(ANTHROPIC_USAGE_TIMEOUT_MS),
    });
  } catch {
    return { kind: "upstream_error" };
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) return { kind: "insufficient_scope" };
  const usage = parseAnthropicRateLimitHeaders(response.headers);
  if (usage) return { kind: "ok", usage };
  if (response.status === 429) return { kind: "rate_limited" };
  return { kind: "upstream_error", status: response.status };
}
