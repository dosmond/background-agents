/**
 * `GET /model-provider-usage/:provider`: how much of the connected
 * subscription's rate-limit windows has been used. Only `anthropic` (Claude
 * subscriptions) is supported. The response carries percentages and reset
 * times, never a token. Reads only: see `ProviderUsageService`.
 *
 * Personal access tokens are accepted so the native apps can show the same
 * rings; the route still requires `provider_accounts.read`, which a grant
 * can withhold.
 */

import { Hono } from "hono";
import { usageProviderIdSchema } from "@open-inspect/shared/types/provider-usage";
import { modelProviderAccountAdapterRegistry } from "../auth/model-provider-account-default-adapters";
import { ModelProviderAccountBroker } from "../auth/model-provider-account-broker";
import { D1ModelProviderAccountAtomicWriter } from "../db/model-provider-account-atomic-writer";
import { ModelProviderAccountStore } from "../db/model-provider-accounts";
import { ProviderCredentialStore } from "../db/provider-account-credentials";
import { ProviderDefaultStore } from "../db/provider-account-defaults";
import { createLogger } from "../logger";
import {
  fetchAnthropicRateLimitUsage,
  fetchAnthropicUsage,
} from "../model-provider-usage/anthropic-usage";
import { ProviderUsageCache, ProviderUsageService } from "../model-provider-usage/service";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import { error, json, requirePermission, SCM_AGNOSTIC_HUMAN_USER_ROUTE } from "./shared";

const logger = createLogger("router:model-provider-usage");

/** Shared by every request this isolate serves. */
const usageCache = new ProviderUsageCache();

export const modelProviderUsageRoutes = new Hono<ControlPlaneHonoEnv>();

modelProviderUsageRoutes.get(
  "/model-provider-usage/:provider",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    cacheControl: "private, no-store",
    authorization: requirePermission("provider_accounts.read"),
    personalAccessTokens: "accept",
  }),
  (c) =>
    dispatch(c, async (_request, env, params, ctx) => {
      const provider = usageProviderIdSchema.safeParse(params.provider);
      if (!provider.success) return error("Usage is not available for this provider", 404);

      const accounts = new ModelProviderAccountStore(ctx.db);
      const service = new ProviderUsageService({
        accounts,
        defaults: new ProviderDefaultStore(ctx.db),
        broker: new ModelProviderAccountBroker(
          {
            accounts,
            credentials: new ProviderCredentialStore(ctx.db, env.PROVIDER_ACCOUNTS_ENCRYPTION_KEY),
            // peekAccess never writes; the broker's constructor still requires a writer.
            atomicWriter: new D1ModelProviderAccountAtomicWriter(
              ctx.db,
              env.PROVIDER_ACCOUNTS_ENCRYPTION_KEY
            ),
          },
          modelProviderAccountAdapterRegistry
        ),
        cache: usageCache,
        fetchUsage: (token) => fetchAnthropicUsage(token),
        fetchRateLimitUsage: (token) => fetchAnthropicRateLimitUsage(token),
        now: () => Date.now(),
      });
      try {
        return json(await service.anthropicUsage());
      } catch (cause) {
        logger.error("provider_usage.failed", {
          event: "provider_usage.failed",
          request_id: ctx.request_id,
          trace_id: ctx.trace_id,
          error: cause instanceof Error ? cause : String(cause),
        });
        return error("Provider usage unavailable", 503);
      }
    })
);
