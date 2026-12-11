import { describe, expect, it, vi } from "vitest";
import {
  ANTHROPIC_OAUTH_BETA_HEADER,
  ANTHROPIC_OAUTH_USAGE_URL,
  fetchAnthropicUsage,
  parseAnthropicUsageResponse,
} from "./anthropic-usage";

const RESET = "2026-12-11T18:00:00.000Z";

describe("parseAnthropicUsageResponse", () => {
  it("reads both windows and ignores unknown keys", () => {
    expect(
      parseAnthropicUsageResponse({
        five_hour: { utilization: 37.5, resets_at: RESET },
        seven_day: { utilization: 12, resets_at: null },
        seven_day_opus: { utilization: 90, resets_at: RESET },
        extra_usage: { is_enabled: false },
      })
    ).toEqual({
      fiveHour: { percent: 37.5, resetsAt: Date.parse(RESET) },
      sevenDay: { percent: 12, resetsAt: null },
    });
  });

  it("reports a missing, null, or malformed window as null without hiding the other", () => {
    expect(parseAnthropicUsageResponse({ five_hour: null, seven_day: { utilization: 5 } })).toEqual(
      { fiveHour: null, sevenDay: { percent: 5, resetsAt: null } }
    );
    expect(parseAnthropicUsageResponse({})).toEqual({ fiveHour: null, sevenDay: null });
    expect(
      parseAnthropicUsageResponse({
        five_hour: { utilization: "37" },
        seven_day: { utilization: Number.NaN },
      })
    ).toEqual({ fiveHour: null, sevenDay: null });
    expect(parseAnthropicUsageResponse({ five_hour: "high", seven_day: [1, 2] })).toEqual({
      fiveHour: null,
      sevenDay: null,
    });
  });

  it("clamps utilization to 0-100 and drops an unparseable reset time", () => {
    expect(
      parseAnthropicUsageResponse({
        five_hour: { utilization: 140, resets_at: "soon" },
        seven_day: { utilization: -3, resets_at: 1234 },
      })
    ).toEqual({
      fiveHour: { percent: 100, resetsAt: null },
      sevenDay: { percent: 0, resetsAt: null },
    });
  });

  it("returns null for a body that is not an object", () => {
    expect(parseAnthropicUsageResponse(null)).toBeNull();
    expect(parseAnthropicUsageResponse("ok")).toBeNull();
    expect(parseAnthropicUsageResponse([])).toBeNull();
  });
});

describe("fetchAnthropicUsage", () => {
  function respond(status: number, body?: unknown) {
    return vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(body === undefined ? "not json" : JSON.stringify(body), { status })
      );
  }

  it("sends the bearer token and OAuth beta header", async () => {
    const fetchImpl = respond(200, { five_hour: { utilization: 1, resets_at: RESET } });
    await expect(fetchAnthropicUsage("sk-ant-oat-secret", fetchImpl)).resolves.toEqual({
      kind: "ok",
      usage: { fiveHour: { percent: 1, resetsAt: Date.parse(RESET) }, sevenDay: null },
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(ANTHROPIC_OAUTH_USAGE_URL);
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer sk-ant-oat-secret",
      "anthropic-beta": ANTHROPIC_OAUTH_BETA_HEADER,
    });
  });

  it.each([
    [401, "unauthorized"],
    [403, "insufficient_scope"],
    [429, "rate_limited"],
    [500, "upstream_error"],
  ] as const)("maps HTTP %i to %s", async (status, kind) => {
    const result = await fetchAnthropicUsage("token", respond(status, { error: "x" }));
    expect(result.kind).toBe(kind);
  });

  it("treats a network failure, non-JSON, or non-object body as an upstream error", async () => {
    const failing = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network"));
    await expect(fetchAnthropicUsage("token", failing)).resolves.toEqual({
      kind: "upstream_error",
    });
    await expect(fetchAnthropicUsage("token", respond(200))).resolves.toMatchObject({
      kind: "upstream_error",
    });
    await expect(fetchAnthropicUsage("token", respond(200, [1]))).resolves.toMatchObject({
      kind: "upstream_error",
    });
  });

  it("never puts the token in a result", async () => {
    for (const status of [200, 401, 403, 429, 500]) {
      const result = await fetchAnthropicUsage("sk-ant-oat-secret", respond(status, {}));
      expect(JSON.stringify(result)).not.toContain("sk-ant-oat-secret");
    }
  });
});
