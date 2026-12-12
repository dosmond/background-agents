import { describe, expect, it, vi } from "vitest";

import {
  ANTHROPIC_OAUTH_USAGE_URL,
  CLAUDE_USAGE_CACHE_MS,
  CLAUDE_USAGE_MAX_BACKOFF_MS,
  CLAUDE_USAGE_RATE_LIMIT_BACKOFF_MS,
  createClaudeUsageReader,
  fetchClaudeUsage,
  parseClaudeCodeCredentials,
  parseUsageBody,
} from "./claude-usage";

const NOW = 1_800_000_000_000;
const CREDENTIALS = JSON.stringify({
  claudeAiOauth: { accessToken: "tok", refreshToken: "ref", expiresAt: NOW + 86_400_000 },
});
const BODY = {
  five_hour: { utilization: 8, resets_at: "2027-01-15T10:00:00Z" },
  seven_day: { utilization: 28.5, resets_at: null },
  seven_day_opus: null,
  limits: [
    { kind: "session", percent: 8, resets_at: "2027-01-15T10:00:00Z", scope: null },
    {
      kind: "weekly_scoped",
      percent: 3,
      resets_at: "2027-01-20T16:00:00Z",
      scope: { model: { id: null, display_name: "Fable" }, surface: null },
    },
    { kind: "weekly_scoped", percent: 1, scope: { model: null } },
  ],
};

function deps(fetchImpl: typeof fetch, raw: string | null = CREDENTIALS) {
  return { readCredentials: async () => raw ?? undefined, fetchImpl, now: () => NOW };
}

describe("parseClaudeCodeCredentials", () => {
  it("takes the access token, and notices an expired one", () => {
    expect(parseClaudeCodeCredentials(CREDENTIALS, NOW)).toEqual({ accessToken: "tok" });
    expect(parseClaudeCodeCredentials(CREDENTIALS, NOW + 86_400_001)).toEqual({ expired: true });
    expect(parseClaudeCodeCredentials(undefined, NOW)).toBeNull();
    expect(parseClaudeCodeCredentials("not json", NOW)).toBeNull();
    expect(parseClaudeCodeCredentials("{}", NOW)).toBeNull();
  });
});

describe("parseUsageBody", () => {
  it("reads both windows and ignores malformed ones", () => {
    expect(parseUsageBody(BODY)).toEqual({
      fiveHour: { percent: 8, resetsAt: Date.parse("2027-01-15T10:00:00Z") },
      sevenDay: { percent: 28.5, resetsAt: null },
      modelWeekly: [{ model: "Fable", percent: 3, resetsAt: Date.parse("2027-01-20T16:00:00Z") }],
    });
    expect(parseUsageBody({ five_hour: { utilization: "x" }, limits: "x" })).toEqual({
      fiveHour: null,
      sevenDay: null,
      modelWeekly: [],
    });
    expect(parseUsageBody([])).toBeNull();
  });
});

describe("fetchClaudeUsage", () => {
  it("asks Anthropic with the stored token and returns only the numbers", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(BODY));
    const result = await fetchClaudeUsage(deps(fetchImpl));
    expect(result).toMatchObject({ status: "available", fetchedAt: NOW, source: "usage_api" });
    expect(JSON.stringify(result)).not.toContain("tok");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(ANTHROPIC_OAUTH_USAGE_URL);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("reports a missing or expired sign-in without calling Anthropic", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await fetchClaudeUsage(deps(fetchImpl, null))).toMatchObject({
      reason: "not_connected",
    });
    const expired = JSON.stringify({ claudeAiOauth: { accessToken: "t", expiresAt: NOW - 1 } });
    expect(await fetchClaudeUsage(deps(fetchImpl, expired))).toMatchObject({
      reason: "reconnect_required",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps Anthropic's refusals", async () => {
    const respond = (status: number) =>
      fetchClaudeUsage(deps(vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status }))));
    expect(await respond(401)).toMatchObject({ reason: "reconnect_required" });
    expect(await respond(429)).toMatchObject({ reason: "rate_limited" });
    expect(await respond(500)).toMatchObject({ reason: "upstream_error" });
  });
});

describe("createClaudeUsageReader", () => {
  it("reuses a reading within the cache window", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(BODY));
    const read = createClaudeUsageReader(deps(fetchImpl));
    await Promise.all([read(), read()]);
    await read();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps the last reading and backs off while rate-limited", async () => {
    let now = NOW;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(BODY))
      .mockResolvedValue(new Response("", { status: 429 }));
    const read = createClaudeUsageReader({ ...deps(fetchImpl), now: () => now });
    const first = await read();
    expect(first.status).toBe("available");

    now += CLAUDE_USAGE_CACHE_MS;
    expect(await read()).toBe(first);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // Inside the first backoff: no new request.
    now += CLAUDE_USAGE_RATE_LIMIT_BACKOFF_MS - 1;
    await read();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    now += 1;
    expect(await read()).toBe(first);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    // Backoff doubles, capped.
    now += CLAUDE_USAGE_RATE_LIMIT_BACKOFF_MS * 2 - 1;
    await read();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 5; i++) {
      now += CLAUDE_USAGE_MAX_BACKOFF_MS;
      await read();
    }
    now += CLAUDE_USAGE_MAX_BACKOFF_MS - 1;
    const calls = fetchImpl.mock.calls.length;
    await read();
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
  });

  it("reports rate limiting when there is no reading to fall back on", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 429 }));
    const read = createClaudeUsageReader(deps(fetchImpl));
    expect(await read()).toMatchObject({ status: "unavailable", reason: "rate_limited" });
  });
});
