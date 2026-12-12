import { describe, expect, it, vi } from "vitest";

import {
  ANTHROPIC_OAUTH_USAGE_URL,
  createClaudeUsageReader,
  fetchClaudeUsage,
  parseClaudeCodeCredentials,
  parseUsageBody,
} from "./claude-usage";

const NOW = 1_800_000_000_000;
const CREDENTIALS = JSON.stringify({
  claudeAiOauth: { accessToken: "tok", refreshToken: "ref", expiresAt: NOW + 60_000 },
});
const BODY = {
  five_hour: { utilization: 8, resets_at: "2027-01-15T10:00:00Z" },
  seven_day: { utilization: 28.5, resets_at: null },
  seven_day_opus: null,
};

function deps(fetchImpl: typeof fetch, raw: string | null = CREDENTIALS) {
  return { readCredentials: async () => raw ?? undefined, fetchImpl, now: () => NOW };
}

describe("parseClaudeCodeCredentials", () => {
  it("takes the access token, and notices an expired one", () => {
    expect(parseClaudeCodeCredentials(CREDENTIALS, NOW)).toEqual({ accessToken: "tok" });
    expect(parseClaudeCodeCredentials(CREDENTIALS, NOW + 120_000)).toEqual({ expired: true });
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
    });
    expect(parseUsageBody({ five_hour: { utilization: "x" } })).toEqual({
      fiveHour: null,
      sevenDay: null,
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
});
