import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanD1TablesWithoutProviders } from "./cleanup";
import { serviceFetch } from "./helpers";

const SETUP_TOKEN = "sk-ant-oat01-integration-usage-token";
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

function usageFetch() {
  return serviceFetch("https://test.local/model-provider-usage/anthropic", { method: "GET" });
}

async function connectClaude(displayName = "Claude Max"): Promise<string> {
  const response = await serviceFetch("https://test.local/model-provider-accounts", {
    method: "POST",
    body: JSON.stringify({ provider: "anthropic", displayName, setupToken: SETUP_TOKEN }),
  });
  expect(response.status).toBe(201);
  return (await response.json<{ account: { id: string } }>()).account.id;
}

/** Rows changed on the D1 database since it opened, including the Worker's writes. */
async function totalChanges(): Promise<number> {
  const row = await env.DB.prepare("SELECT total_changes() AS n").first<{ n: number }>();
  return row?.n ?? 0;
}

describe("GET /model-provider-usage/:provider", () => {
  beforeEach(cleanD1TablesWithoutProviders);
  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanD1TablesWithoutProviders();
  });

  it("requires a signed-in user and is private/no-store", async () => {
    const anonymous = await SELF.fetch("https://test.local/model-provider-usage/anthropic");
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("refuses providers that report no usage", async () => {
    const response = await serviceFetch("https://test.local/model-provider-usage/openai", {
      method: "GET",
    });
    expect(response.status).toBe(404);
  });

  it("reports not_connected without a Claude subscription account", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const response = await usageFetch();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "unavailable",
      provider: "anthropic",
      reason: "not_connected",
    });
    expect(fetchSpy).not.toHaveBeenCalledWith(USAGE_URL, expect.anything());
  });

  it("reads usage with the stored token, caches it, and writes nothing", async () => {
    const beforeConnect = await totalChanges();
    await connectClaude();
    // The counter sees the Worker's writes, so an unchanged count below means no writes.
    expect(await totalChanges()).toBeGreaterThan(beforeConnect);
    const upstream = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(USAGE_URL);
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${SETUP_TOKEN}`);
      expect(new Headers(init?.headers).get("anthropic-beta")).toBe("oauth-2025-04-20");
      return Response.json({
        five_hour: { utilization: 62, resets_at: "2026-12-11T20:00:00Z" },
        seven_day: { utilization: 18.5, resets_at: null },
        seven_day_opus: null,
      });
    });
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      String(input instanceof Request ? input.url : input) === USAGE_URL
        ? upstream(input, init)
        : realFetch(input, init)
    );

    const before = await totalChanges();
    const first = await usageFetch();
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("private, no-store");
    const text = await first.text();
    expect(text).not.toContain(SETUP_TOKEN);
    expect(JSON.parse(text)).toMatchObject({
      status: "available",
      provider: "anthropic",
      fiveHour: { percent: 62, resetsAt: Date.parse("2026-12-11T20:00:00Z") },
      sevenDay: { percent: 18.5, resetsAt: null },
    });

    const second = await usageFetch();
    expect(second.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(await totalChanges()).toBe(before);
  });

  it("reports insufficient_scope when the provider refuses the token", async () => {
    await connectClaude("Scoped");
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      String(input instanceof Request ? input.url : input) === USAGE_URL
        ? Promise.resolve(
            Response.json(
              { error: { type: "permission_error", message: "scope" } },
              { status: 403 }
            )
          )
        : realFetch(input, init)
    );
    const response = await usageFetch();
    await expect(response.json()).resolves.toEqual({
      status: "unavailable",
      provider: "anthropic",
      reason: "insufficient_scope",
    });
  });
});
