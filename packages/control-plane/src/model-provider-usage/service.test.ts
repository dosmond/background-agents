import { describe, expect, it, vi } from "vitest";
import {
  ModelProviderAccountBrokerError,
  type ProviderAccess,
} from "../auth/model-provider-account-broker";
import type { ModelProviderAccount } from "../db/model-provider-accounts";
import type { ProviderDefault } from "../db/provider-account-defaults";
import type { AnthropicUsageFetchResult } from "./anthropic-usage";
import {
  ProviderUsageCache,
  ProviderUsageService,
  USAGE_CACHE_TTL_MS,
  USAGE_RATE_LIMITED_CACHE_TTL_MS,
} from "./service";

const NOW = 1_800_000_000_000;
const TOKEN = "sk-ant-oat-secret-token";

function account(overrides: Partial<ModelProviderAccount> = {}): ModelProviderAccount {
  return {
    id: "account-1",
    provider: "anthropic",
    displayName: "Claude",
    externalAccountId: null,
    status: "active",
    createdBy: null,
    updatedBy: null,
    lastVerifiedAt: null,
    lastUsedAt: null,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
    ...overrides,
  };
}

function access(credentialVersion = 1): ProviderAccess {
  return { accessToken: TOKEN, credentialVersion, expiresAt: NOW + 86_400_000 };
}

const OK: AnthropicUsageFetchResult = {
  kind: "ok",
  usage: { fiveHour: { percent: 40, resetsAt: NOW + 3_600_000 }, sevenDay: null },
};

function setup(
  options: {
    accounts?: ModelProviderAccount[];
    providerDefault?: Pick<ProviderDefault, "providerAccountId"> | null;
    peek?: () => Promise<ProviderAccess | null>;
    fetchUsage?: (token: string) => Promise<AnthropicUsageFetchResult>;
    cache?: ProviderUsageCache;
  } = {}
) {
  const accounts = options.accounts ?? [account()];
  let now = NOW;
  const fetchUsage = vi.fn(options.fetchUsage ?? (async () => OK));
  const peekAccess = vi.fn(options.peek ?? (async () => access()));
  const service = new ProviderUsageService({
    accounts: {
      getById: vi.fn(
        async (id: string) => accounts.find((candidate) => candidate.id === id) ?? null
      ),
      list: vi.fn(async () => accounts.filter((candidate) => candidate.archivedAt === null)),
    },
    defaults: {
      get: vi.fn(async () => (options.providerDefault ?? null) as ProviderDefault | null),
    },
    broker: { peekAccess },
    cache: options.cache ?? new ProviderUsageCache(),
    fetchUsage,
    now: () => now,
  });
  return {
    service,
    fetchUsage,
    peekAccess,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("ProviderUsageService", () => {
  it("returns both windows for the active account, without the token", async () => {
    const { service, fetchUsage } = setup();
    const result = await service.anthropicUsage();
    expect(result).toEqual({
      status: "available",
      provider: "anthropic",
      fiveHour: { percent: 40, resetsAt: NOW + 3_600_000 },
      sevenDay: null,
      fetchedAt: NOW,
    });
    expect(fetchUsage).toHaveBeenCalledWith(TOKEN);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it("reports not_connected with no account, and reconnect_required for a fenced one", async () => {
    await expect(setup({ accounts: [] }).service.anthropicUsage()).resolves.toEqual({
      status: "unavailable",
      provider: "anthropic",
      reason: "not_connected",
    });
    await expect(
      setup({ accounts: [account({ status: "reconnect_required" })] }).service.anthropicUsage()
    ).resolves.toMatchObject({ reason: "reconnect_required" });
    await expect(
      setup({ accounts: [account({ status: "disabled" })] }).service.anthropicUsage()
    ).resolves.toMatchObject({ reason: "not_connected" });
  });

  it("prefers the provider default and falls back to the first active account", async () => {
    const accounts = [account({ id: "first" }), account({ id: "chosen" })];
    const withDefault = setup({ accounts, providerDefault: { providerAccountId: "chosen" } });
    await withDefault.service.anthropicUsage();
    expect(withDefault.peekAccess).toHaveBeenCalledWith("chosen", "anthropic");

    // A default naming an API key (not a subscription account) is not found by getById.
    const apiKeyDefault = setup({ accounts, providerDefault: { providerAccountId: "api-key" } });
    await apiKeyDefault.service.anthropicUsage();
    expect(apiKeyDefault.peekAccess).toHaveBeenCalledWith("first", "anthropic");
  });

  it("maps an unusable credential to reconnect_required without calling the provider", async () => {
    const expiring = setup({ peek: async () => null });
    await expect(expiring.service.anthropicUsage()).resolves.toMatchObject({
      reason: "reconnect_required",
    });
    expect(expiring.fetchUsage).not.toHaveBeenCalled();

    const invalid = setup({
      peek: async () => {
        throw new ModelProviderAccountBrokerError("credential_invalid", "bad");
      },
    });
    await expect(invalid.service.anthropicUsage()).resolves.toMatchObject({
      reason: "reconnect_required",
    });
  });

  it.each([
    [{ kind: "unauthorized" }, "reconnect_required"],
    [{ kind: "insufficient_scope" }, "insufficient_scope"],
    [{ kind: "rate_limited" }, "rate_limited"],
    [{ kind: "upstream_error", status: 502 }, "upstream_error"],
  ] as const)("maps %o to %s", async (fetched, reason) => {
    const { service } = setup({ fetchUsage: async () => fetched });
    await expect(service.anthropicUsage()).resolves.toEqual({
      status: "unavailable",
      provider: "anthropic",
      reason,
    });
  });

  it("reuses a reading for the cache TTL, then fetches again", async () => {
    const { service, fetchUsage, advance } = setup();
    await service.anthropicUsage();
    advance(USAGE_CACHE_TTL_MS - 1);
    await service.anthropicUsage();
    expect(fetchUsage).toHaveBeenCalledTimes(1);
    advance(1);
    await expect(service.anthropicUsage()).resolves.toMatchObject({
      fetchedAt: NOW + USAGE_CACHE_TTL_MS,
    });
    expect(fetchUsage).toHaveBeenCalledTimes(2);
  });

  it("backs off longer after a rate limit", async () => {
    const { service, fetchUsage, advance } = setup({
      fetchUsage: async () => ({ kind: "rate_limited" }),
    });
    await service.anthropicUsage();
    advance(USAGE_RATE_LIMITED_CACHE_TTL_MS - 1);
    await service.anthropicUsage();
    expect(fetchUsage).toHaveBeenCalledTimes(1);
  });

  it("reads again as soon as the credential version changes", async () => {
    const cache = new ProviderUsageCache();
    let version = 1;
    const { service, fetchUsage } = setup({ cache, peek: async () => access(version) });
    await service.anthropicUsage();
    version = 2;
    await service.anthropicUsage();
    expect(fetchUsage).toHaveBeenCalledTimes(2);
  });

  it("shares one upstream call between concurrent requests", async () => {
    let release: (result: AnthropicUsageFetchResult) => void = () => {};
    const { service, fetchUsage } = setup({
      fetchUsage: () => new Promise((resolve) => (release = resolve)),
    });
    const first = service.anthropicUsage();
    const second = service.anthropicUsage();
    await vi.waitFor(() => expect(fetchUsage).toHaveBeenCalledTimes(1));
    release(OK);
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(fetchUsage).toHaveBeenCalledTimes(1);
  });

  it("does not cache a thrown fetch", async () => {
    let calls = 0;
    const { service } = setup({
      fetchUsage: async () => {
        calls += 1;
        if (calls === 1) throw new Error("boom");
        return OK;
      },
    });
    await expect(service.anthropicUsage()).rejects.toThrow("boom");
    await expect(service.anthropicUsage()).resolves.toMatchObject({ status: "available" });
  });
});
