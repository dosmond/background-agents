import { describe, expect, it } from "vitest";
import { providerUsageResponseSchema } from "./provider-usage";

describe("providerUsageResponseSchema", () => {
  it("accepts available usage with either window missing", () => {
    expect(
      providerUsageResponseSchema.safeParse({
        status: "available",
        provider: "anthropic",
        fiveHour: { percent: 42.5, resetsAt: 1_800_000_000_000 },
        sevenDay: null,
        fetchedAt: 1_700_000_000_000,
      }).success
    ).toBe(true);
  });

  it("accepts a known source and rejects an unknown one", () => {
    const base = {
      status: "available",
      provider: "anthropic",
      fiveHour: null,
      sevenDay: null,
      fetchedAt: 1,
    };
    for (const source of ["usage_api", "rate_limit_headers"]) {
      expect(providerUsageResponseSchema.safeParse({ ...base, source }).success).toBe(true);
    }
    expect(providerUsageResponseSchema.safeParse({ ...base, source: "guess" }).success).toBe(false);
  });

  it("accepts an unavailable reason and rejects unknown ones", () => {
    expect(
      providerUsageResponseSchema.safeParse({
        status: "unavailable",
        provider: "anthropic",
        reason: "not_connected",
      }).success
    ).toBe(true);
    expect(
      providerUsageResponseSchema.safeParse({
        status: "unavailable",
        provider: "anthropic",
        reason: "mystery",
      }).success
    ).toBe(false);
  });

  it("rejects percentages outside 0-100 and extra fields such as tokens", () => {
    const base = { status: "available", provider: "anthropic", sevenDay: null, fetchedAt: 1 };
    expect(
      providerUsageResponseSchema.safeParse({
        ...base,
        fiveHour: { percent: 101, resetsAt: null },
      }).success
    ).toBe(false);
    expect(
      providerUsageResponseSchema.safeParse({ ...base, fiveHour: null, token: "secret" }).success
    ).toBe(false);
  });
});
