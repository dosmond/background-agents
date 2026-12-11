/**
 * Subscription usage for the deployment's Claude account.
 *
 * Read-only end to end: the account and credential are read from D1, the
 * token is taken as stored (the broker's write-free `peekAccess`), and the
 * provider's answer is cached in memory per account and credential version.
 * Nothing here writes to D1 or KV, so polling it costs no storage writes.
 */

import type {
  ProviderUsageResponse,
  ProviderUsageUnavailableReason,
} from "@open-inspect/shared/types/provider-usage";
import {
  ModelProviderAccountBrokerError,
  type ModelProviderAccountBroker,
} from "../auth/model-provider-account-broker";
import type {
  ModelProviderAccount,
  ModelProviderAccountStore,
} from "../db/model-provider-accounts";
import type { ProviderDefaultStore } from "../db/provider-account-defaults";
import { createLogger } from "../logger";
import type { AnthropicUsageFetchResult } from "./anthropic-usage";

const logger = createLogger("model-provider-usage");

/** How long a successful reading is reused. */
export const USAGE_CACHE_TTL_MS = 60_000;
/** A rate-limited answer backs off longer, so polling never keeps the limit hit. */
export const USAGE_RATE_LIMITED_CACHE_TTL_MS = 5 * 60_000;
/**
 * A refused token stays refused for its credential version; the cache key
 * includes the version, so a reconnect is seen immediately.
 */
export const USAGE_REFUSED_CACHE_TTL_MS = 30 * 60_000;
/** Bounds memory; a single-tenant deployment has a handful of accounts. */
const USAGE_CACHE_MAX_ENTRIES = 64;

interface CacheEntry {
  value: ProviderUsageResponse;
  expiresAt: number;
}

/**
 * Per-isolate TTL cache with in-flight coalescing: concurrent requests for
 * the same key share one upstream call.
 */
export class ProviderUsageCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<CacheEntry>>();

  async getOrLoad(
    key: string,
    now: number,
    load: () => Promise<CacheEntry>
  ): Promise<ProviderUsageResponse> {
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > now) return cached.value;
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = load().finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    const entry = await pending;
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > USAGE_CACHE_MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return entry.value;
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }
}

export interface ProviderUsageServiceDependencies {
  accounts: Pick<ModelProviderAccountStore, "getById" | "list">;
  defaults: Pick<ProviderDefaultStore, "get">;
  broker: Pick<ModelProviderAccountBroker, "peekAccess">;
  cache: ProviderUsageCache;
  fetchUsage: (accessToken: string) => Promise<AnthropicUsageFetchResult>;
  now: () => number;
}

function unavailable(reason: ProviderUsageUnavailableReason): ProviderUsageResponse {
  return { status: "unavailable", provider: "anthropic", reason };
}

export class ProviderUsageService {
  constructor(private readonly deps: ProviderUsageServiceDependencies) {}

  async anthropicUsage(): Promise<ProviderUsageResponse> {
    const selection = await this.selectAccount();
    if (selection.kind !== "account") return unavailable(selection.reason);
    const account = selection.account;

    let access;
    try {
      access = await this.deps.broker.peekAccess(account.id, "anthropic");
    } catch (cause) {
      if (cause instanceof ModelProviderAccountBrokerError) {
        return unavailable(
          cause.code === "account_not_found" || cause.code === "account_archived"
            ? "not_connected"
            : "reconnect_required"
        );
      }
      throw cause;
    }
    // A Claude token never refreshes; one that would need it is at its end of life.
    if (!access) return unavailable("reconnect_required");

    const token = access.accessToken;
    return this.deps.cache.getOrLoad(
      `anthropic:${account.id}:${access.credentialVersion}`,
      this.deps.now(),
      async () => {
        const result = await this.deps.fetchUsage(token);
        const now = this.deps.now();
        switch (result.kind) {
          case "ok":
            return {
              value: {
                status: "available",
                provider: "anthropic",
                fiveHour: result.usage.fiveHour,
                sevenDay: result.usage.sevenDay,
                fetchedAt: now,
              },
              expiresAt: now + USAGE_CACHE_TTL_MS,
            };
          case "rate_limited":
            return {
              value: unavailable("rate_limited"),
              expiresAt: now + USAGE_RATE_LIMITED_CACHE_TTL_MS,
            };
          case "unauthorized":
          case "insufficient_scope":
            logger.info("provider_usage.refused", {
              event: "provider_usage.refused",
              provider: "anthropic",
              provider_account_id: account.id,
              reason: result.kind,
            });
            return {
              value: unavailable(
                result.kind === "unauthorized" ? "reconnect_required" : "insufficient_scope"
              ),
              expiresAt: now + USAGE_REFUSED_CACHE_TTL_MS,
            };
          case "upstream_error":
            logger.warn("provider_usage.upstream_error", {
              event: "provider_usage.upstream_error",
              provider: "anthropic",
              provider_account_id: account.id,
              status: result.status ?? null,
            });
            return { value: unavailable("upstream_error"), expiresAt: now + USAGE_CACHE_TTL_MS };
        }
      }
    );
  }

  /**
   * The provider default when it is an active subscription account, otherwise
   * the first active one. With none active, an account awaiting reconnection
   * is reported as such rather than as "not connected".
   */
  private async selectAccount(): Promise<
    | { kind: "account"; account: ModelProviderAccount }
    | { kind: "none"; reason: ProviderUsageUnavailableReason }
  > {
    const providerDefault = await this.deps.defaults.get("anthropic");
    if (providerDefault) {
      const account = await this.deps.accounts.getById(providerDefault.providerAccountId);
      if (account && account.provider === "anthropic" && isActive(account)) {
        return { kind: "account", account };
      }
    }
    const accounts = await this.deps.accounts.list("anthropic");
    const active = accounts.find(isActive);
    if (active) return { kind: "account", account: active };
    return {
      kind: "none",
      reason: accounts.some((account) => account.status === "reconnect_required")
        ? "reconnect_required"
        : "not_connected",
    };
  }
}

function isActive(account: ModelProviderAccount): boolean {
  return account.status === "active" && account.archivedAt === null;
}
