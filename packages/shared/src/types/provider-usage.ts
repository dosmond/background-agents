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

/** A weekly window that counts only one model's use, such as Fable's. */
export const providerModelUsageWindowSchema = providerUsageWindowSchema.extend({
  /** The model's display name, as the provider gives it. */
  model: z.string().min(1).max(100),
});
export type ProviderModelUsageWindow = z.infer<typeof providerModelUsageWindowSchema>;

/**
 * Why usage could not be shown. `not_connected`: no active subscription account.
 * `reconnect_required`: the account's credential has expired or was rejected.
 * `insufficient_scope`: the stored token may read neither the usage endpoint nor
 * the rate-limit headers. `rate_limited` / `upstream_error`: the provider did not answer usefully.
 */
export const providerUsageUnavailableReasonSchema = z.enum([
  "not_connected",
  "reconnect_required",
  "insufficient_scope",
  "rate_limited",
  "upstream_error",
]);
export type ProviderUsageUnavailableReason = z.infer<typeof providerUsageUnavailableReasonSchema>;

/**
 * Where a reading came from. `usage_api`: the provider's usage endpoint.
 * `rate_limit_headers`: the rate-limit headers of a minimal inference request,
 * used when the stored token may not read the usage endpoint.
 */
export const providerUsageSourceSchema = z.enum(["usage_api", "rate_limit_headers"]);
export type ProviderUsageSource = z.infer<typeof providerUsageSourceSchema>;

export const providerUsageResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("available"),
    provider: usageProviderIdSchema,
    /** The rolling five-hour session window; null when the provider reports none. */
    fiveHour: providerUsageWindowSchema.nullable(),
    /** The seven-day (weekly) window; null when the provider reports none. */
    sevenDay: providerUsageWindowSchema.nullable(),
    /** Weekly windows for single models; absent when the source reports none. */
    modelWeekly: z.array(providerModelUsageWindowSchema).max(20).optional(),
    /** Where the numbers came from; absent from older control planes. */
    source: providerUsageSourceSchema.optional(),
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
