import { z } from "zod";

/**
 * Subscription usage for a connected provider account, as the control plane
 * reports it at `GET /model-provider-usage/:provider`. Only Anthropic (Claude
 * subscriptions) reports usage today.
 */

/** Providers whose subscription usage the control plane can report. */
export const USAGE_PROVIDER_IDS = ["anthropic"] as const;
export const usageProviderIdSchema = z.enum(USAGE_PROVIDER_IDS);
export type UsageProviderId = z.infer<typeof usageProviderIdSchema>;

/** One rate-limit window: how much of it is used, and when it starts over. */
export const providerUsageWindowSchema = z.strictObject({
  /** Percent of the window's allowance used, clamped to 0-100. */
  percent: z.number().min(0).max(100),
  /** When the window resets, in milliseconds since the epoch; null when the provider gives none. */
  resetsAt: z.number().int().nonnegative().nullable(),
});
export type ProviderUsageWindow = z.infer<typeof providerUsageWindowSchema>;

/**
 * Why usage could not be shown. `not_connected`: no active subscription account.
 * `reconnect_required`: the account's credential has expired or was rejected.
 * `insufficient_scope`: the stored token may not read usage (Claude setup tokens are
 * inference-only). `rate_limited` / `upstream_error`: the provider did not answer usefully.
 */
export const providerUsageUnavailableReasonSchema = z.enum([
  "not_connected",
  "reconnect_required",
  "insufficient_scope",
  "rate_limited",
  "upstream_error",
]);
export type ProviderUsageUnavailableReason = z.infer<typeof providerUsageUnavailableReasonSchema>;

export const providerUsageResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("available"),
    provider: usageProviderIdSchema,
    /** The rolling five-hour session window; null when the provider reports none. */
    fiveHour: providerUsageWindowSchema.nullable(),
    /** The seven-day (weekly) window; null when the provider reports none. */
    sevenDay: providerUsageWindowSchema.nullable(),
    /** When the control plane read these numbers from the provider, in epoch milliseconds. */
    fetchedAt: z.number().int().nonnegative(),
  }),
  z.strictObject({
    status: z.literal("unavailable"),
    provider: usageProviderIdSchema,
    reason: providerUsageUnavailableReasonSchema,
  }),
]);
export type ProviderUsageResponse = z.infer<typeof providerUsageResponseSchema>;
