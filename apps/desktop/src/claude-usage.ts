/**
 * Claude subscription usage read on this computer, from the Claude Code sign-in
 * stored here: the macOS Keychain item Claude Code writes, or
 * `~/.claude/.credentials.json` elsewhere (or under CLAUDE_CONFIG_DIR).
 *
 * That sign-in may read Anthropic's usage endpoint, which a cloud connection's
 * inference-only token may not. The token is read for each request and sent only
 * to Anthropic; it is never refreshed (that would sign Claude Code out), stored,
 * logged, or handed to a page. Pages get percentages and reset times.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const ANTHROPIC_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const ANTHROPIC_OAUTH_BETA_HEADER = "oauth-2025-04-20";
export const CLAUDE_CODE_KEYCHAIN_SERVICE = "Claude Code-credentials";
export const CLAUDE_USAGE_TIMEOUT_MS = 10_000;
export const KEYCHAIN_READ_TIMEOUT_MS = 5_000;
/**
 * Readings are reused this long, however often pages ask. Anthropic rate-limits the usage
 * endpoint per sign-in, and other tools on the computer (Claude Code, Paradev) read it too.
 */
export const CLAUDE_USAGE_CACHE_MS = 3 * 60_000;
/** The first wait after Anthropic answers 429; each further 429 doubles it. */
export const CLAUDE_USAGE_RATE_LIMIT_BACKOFF_MS = 5 * 60_000;
/** The longest wait between attempts while rate-limited. */
export const CLAUDE_USAGE_MAX_BACKOFF_MS = 30 * 60_000;

export interface UsageWindow {
  /** Percent of the window used, 0-100. */
  percent: number;
  /** Epoch milliseconds, or null when Anthropic gives none. */
  resetsAt: number | null;
}

/** A weekly window counting only one model's use. */
export interface ModelUsageWindow extends UsageWindow {
  model: string;
}

/** The same shape the control plane's usage route returns, so the web app shows either. */
export type ClaudeUsageResult =
  | {
      status: "available";
      provider: "anthropic";
      fiveHour: UsageWindow | null;
      sevenDay: UsageWindow | null;
      modelWeekly: ModelUsageWindow[];
      source: "usage_api";
      fetchedAt: number;
    }
  | {
      status: "unavailable";
      provider: "anthropic";
      reason: "not_connected" | "reconnect_required" | "rate_limited" | "upstream_error";
    };

function unavailable(
  reason: Extract<ClaudeUsageResult, { status: "unavailable" }>["reason"]
): ClaudeUsageResult {
  return { status: "unavailable", provider: "anthropic", reason };
}

/** The access token in Claude Code's stored credentials, if it has one that hasn't expired. */
export function parseClaudeCodeCredentials(
  raw: string | undefined,
  now: number
): { accessToken: string } | { expired: true } | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const oauth = (value as { claudeAiOauth?: unknown } | null)?.claudeAiOauth;
  if (!oauth || typeof oauth !== "object") return null;
  const { accessToken, expiresAt } = oauth as { accessToken?: unknown; expiresAt?: unknown };
  if (typeof accessToken !== "string" || accessToken.length === 0) return null;
  if (typeof expiresAt === "number" && expiresAt <= now) return { expired: true };
  return { accessToken };
}

function toWindow(percentValue: unknown, resetsAt: unknown): UsageWindow | null {
  if (typeof percentValue !== "number" || !Number.isFinite(percentValue)) return null;
  const resetMs = typeof resetsAt === "string" ? Date.parse(resetsAt) : NaN;
  return {
    percent: Math.min(100, Math.max(0, percentValue)),
    resetsAt: Number.isFinite(resetMs) && resetMs >= 0 ? resetMs : null,
  };
}

function parseWindow(value: unknown): UsageWindow | null {
  if (!value || typeof value !== "object") return null;
  const { utilization, resets_at: resetsAt } = value as {
    utilization?: unknown;
    resets_at?: unknown;
  };
  return toWindow(utilization, resetsAt);
}

/** Model-scoped weekly limits from `limits` (kind `weekly_scoped`), such as Fable's. */
function parseModelWeekly(limits: unknown): ModelUsageWindow[] {
  if (!Array.isArray(limits)) return [];
  const windows: ModelUsageWindow[] = [];
  for (const entry of limits) {
    if (!entry || typeof entry !== "object") continue;
    const { kind, percent, resets_at: resetsAt, scope } = entry as Record<string, unknown>;
    if (kind !== "weekly_scoped") continue;
    const model = (scope as { model?: { display_name?: unknown } } | null)?.model?.display_name;
    if (typeof model !== "string" || model.length === 0 || model.length > 100) continue;
    const window = toWindow(percent, resetsAt);
    if (window) windows.push({ model, ...window });
  }
  return windows.slice(0, 20);
}

/** The windows from the usage response; null when the body isn't an object. */
export function parseUsageBody(body: unknown): {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
  modelWeekly: ModelUsageWindow[];
} | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { five_hour: fiveHour, seven_day: sevenDay, limits } = body as Record<string, unknown>;
  return {
    fiveHour: parseWindow(fiveHour),
    sevenDay: parseWindow(sevenDay),
    modelWeekly: parseModelWeekly(limits),
  };
}

function readKeychain(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      "security",
      [
        "find-generic-password",
        "-a",
        os.userInfo().username,
        "-w",
        "-s",
        CLAUDE_CODE_KEYCHAIN_SERVICE,
      ],
      { encoding: "utf-8", timeout: KEYCHAIN_READ_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => resolve(error ? undefined : stdout.trim() || undefined)
    );
  });
}

/** Claude Code's stored credentials: its config directory's file first, then the macOS Keychain. */
export async function readClaudeCodeCredentials(): Promise<string | undefined> {
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude");
  try {
    return await readFile(path.join(configDir, ".credentials.json"), "utf-8");
  } catch {
    // Missing file: Claude Code on macOS keeps the sign-in in the Keychain.
  }
  return process.platform === "darwin" ? readKeychain() : undefined;
}

export interface ClaudeUsageDeps {
  readCredentials: () => Promise<string | undefined>;
  fetchImpl: typeof fetch;
  now: () => number;
}

export async function fetchClaudeUsage(deps: ClaudeUsageDeps): Promise<ClaudeUsageResult> {
  const credentials = parseClaudeCodeCredentials(await deps.readCredentials(), deps.now());
  if (!credentials) return unavailable("not_connected");
  // Claude Code refreshes its own token the next time it runs; refreshing here would rotate it.
  if ("expired" in credentials) return unavailable("reconnect_required");

  let response: Response;
  try {
    response = await deps.fetchImpl(ANTHROPIC_OAUTH_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        "anthropic-beta": ANTHROPIC_OAUTH_BETA_HEADER,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(CLAUDE_USAGE_TIMEOUT_MS),
    });
  } catch {
    return unavailable("upstream_error");
  }
  if (response.status === 401 || response.status === 403) return unavailable("reconnect_required");
  if (response.status === 429) return unavailable("rate_limited");
  if (!response.ok) return unavailable("upstream_error");
  const usage = parseUsageBody(await response.json().catch(() => null));
  if (!usage) return unavailable("upstream_error");
  return {
    status: "available",
    provider: "anthropic",
    ...usage,
    source: "usage_api",
    fetchedAt: deps.now(),
  };
}

/**
 * One reading per CLAUDE_USAGE_CACHE_MS, shared by every page that asks. While Anthropic is
 * rate-limiting or failing, the last good reading (with its own `fetchedAt`) is returned and
 * attempts back off from CLAUDE_USAGE_RATE_LIMIT_BACKOFF_MS up to CLAUDE_USAGE_MAX_BACKOFF_MS.
 */
export function createClaudeUsageReader(deps: ClaudeUsageDeps): () => Promise<ClaudeUsageResult> {
  let cached: { value: ClaudeUsageResult; expiresAt: number } | null = null;
  let lastAvailable: ClaudeUsageResult | null = null;
  let backoffMs = 0;
  let inFlight: Promise<ClaudeUsageResult> | null = null;

  function settle(result: ClaudeUsageResult): ClaudeUsageResult {
    const now = deps.now();
    if (result.status === "available") {
      lastAvailable = result;
      backoffMs = 0;
      cached = { value: result, expiresAt: now + CLAUDE_USAGE_CACHE_MS };
      return result;
    }
    const transient = result.reason === "rate_limited" || result.reason === "upstream_error";
    if (result.reason === "rate_limited") {
      backoffMs = backoffMs
        ? Math.min(backoffMs * 2, CLAUDE_USAGE_MAX_BACKOFF_MS)
        : CLAUDE_USAGE_RATE_LIMIT_BACKOFF_MS;
    }
    const value = transient && lastAvailable ? lastAvailable : result;
    cached = { value, expiresAt: now + Math.max(backoffMs, CLAUDE_USAGE_CACHE_MS) };
    return value;
  }

  return () => {
    if (cached && cached.expiresAt > deps.now()) return Promise.resolve(cached.value);
    inFlight ??= fetchClaudeUsage(deps)
      .then(settle)
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
