import { describe, expect, it, vi } from "vitest";
import {
  ANTHROPIC_MESSAGES_URL,
  ANTHROPIC_OAUTH_BETA_HEADER,
  ANTHROPIC_OAUTH_USAGE_URL,
  ANTHROPIC_RATE_LIMIT_PROBE_MODEL,
  fetchAnthropicRateLimitUsage,
  fetchAnthropicUsage,
  parseAnthropicRateLimitHeaders,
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

const RESET_SECONDS = 1_800_003_600;

function rateLimitHeaders(values: Record<string, string>): Headers {
  return new Headers(
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [`anthropic-ratelimit-unified-${name}`, value])
    )
  );
}

describe("parseAnthropicRateLimitHeaders", () => {
  it("reads fractions as percents and epoch seconds as milliseconds", () => {
    expect(
      parseAnthropicRateLimitHeaders(
        rateLimitHeaders({
          "5h-utilization": "0.42",
          "5h-reset": String(RESET_SECONDS),
          "7d-utilization": "0.075",
          "7d-reset": String(RESET_SECONDS + 86_400),
        })
      )
    ).toEqual({
      fiveHour: { percent: 42, resetsAt: RESET_SECONDS * 1000 },
      sevenDay: { percent: 7.5, resetsAt: (RESET_SECONDS + 86_400) * 1000 },
    });
  });

  it("accepts percents, millisecond and ISO resets, and clamps", () => {
    expect(
      parseAnthropicRateLimitHeaders(
        rateLimitHeaders({
          "5h-utilization": "63",
          "5h-reset": String(RESET_SECONDS * 1000),
          "7d-utilization": "140%",
          "7d-reset": "2026-12-11T18:00:00Z",
        })
      )
    ).toEqual({
      fiveHour: { percent: 63, resetsAt: RESET_SECONDS * 1000 },
      sevenDay: { percent: 100, resetsAt: Date.parse("2026-12-11T18:00:00Z") },
    });
  });

  it("treats a missing or unparseable window as unavailable, and none as null", () => {
    expect(
      parseAnthropicRateLimitHeaders(
        rateLimitHeaders({ "5h-utilization": "1", "5h-reset": "soon", "7d-utilization": "lots" })
      )
    ).toEqual({ fiveHour: { percent: 100, resetsAt: null }, sevenDay: null });
    expect(parseAnthropicRateLimitHeaders(rateLimitHeaders({ "7d-reset": "1" }))).toBeNull();
    expect(parseAnthropicRateLimitHeaders(new Headers())).toBeNull();
  });
});

describe("fetchAnthropicRateLimitUsage", () => {
  const FULL = {
    "5h-utilization": "0.5",
    "5h-reset": String(RESET_SECONDS),
    "7d-utilization": "0.25",
    "7d-reset": String(RESET_SECONDS),
  };

  function respond(status: number, headers: Record<string, string> = {}) {
    return vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ type: "message" }), {
        status,
        headers: rateLimitHeaders(headers),
      })
    );
  }

  it("makes a one-token Messages request with the OAuth token and reads the headers", async () => {
    const fetchImpl = respond(200, FULL);
    await expect(fetchAnthropicRateLimitUsage("sk-ant-oat-secret", fetchImpl)).resolves.toEqual({
      kind: "ok",
      usage: {
        fiveHour: { percent: 50, resetsAt: RESET_SECONDS * 1000 },
        sevenDay: { percent: 25, resetsAt: RESET_SECONDS * 1000 },
      },
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(ANTHROPIC_MESSAGES_URL);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer sk-ant-oat-secret",
      "anthropic-beta": ANTHROPIC_OAUTH_BETA_HEADER,
      "anthropic-version": "2023-06-01",
    });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ model: ANTHROPIC_RATE_LIMIT_PROBE_MODEL, max_tokens: 1 });
    expect(String(init?.body)).not.toContain("sk-ant-oat-secret");
  });

  it("reports an upstream error when the headers are missing", async () => {
    await expect(fetchAnthropicRateLimitUsage("token", respond(200))).resolves.toEqual({
      kind: "upstream_error",
      status: 200,
    });
  });

  it("reads a 429 that carries the headers, and reports one without them as rate limited", async () => {
    await expect(
      fetchAnthropicRateLimitUsage("token", respond(429, { ...FULL, "5h-utilization": "1.0" }))
    ).resolves.toMatchObject({ kind: "ok", usage: { fiveHour: { percent: 100 } } });
    await expect(fetchAnthropicRateLimitUsage("token", respond(429))).resolves.toEqual({
      kind: "rate_limited",
    });
  });

  it.each([
    [401, "unauthorized"],
    [403, "insufficient_scope"],
  ] as const)("maps HTTP %i to %s even with headers", async (status, kind) => {
    const result = await fetchAnthropicRateLimitUsage("token", respond(status, FULL));
    expect(result).toEqual({ kind });
  });

  it("treats a network failure as an upstream error", async () => {
    const failing = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network"));
    await expect(fetchAnthropicRateLimitUsage("token", failing)).resolves.toEqual({
      kind: "upstream_error",
    });
  });
});
