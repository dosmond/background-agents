import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMockAlarmScheduler,
  createMockBroadcaster,
  createMockIdGenerator,
  createMockProvider,
  createMockSandbox,
  createMockSession,
  createMockStorage,
  createMockWebSocketManager,
  createTestConfig,
  createTestLifecycleManager,
  createUnmanagedShutdown,
} from "./test-helpers";

describe("retryFailedStart", () => {
  afterEach(() => vi.restoreAllMocks());

  function harness(sandbox: Parameters<typeof createMockSandbox>[0]) {
    const storage = createMockStorage(createMockSession(), createMockSandbox(sandbox));
    const provider = createMockProvider();
    const manager = createTestLifecycleManager(
      provider,
      storage,
      storage,
      createMockBroadcaster(),
      createMockWebSocketManager(),
      createMockAlarmScheduler(),
      createMockIdGenerator(),
      createUnmanagedShutdown(),
      createTestConfig()
    );
    return { manager, storage, provider };
  }

  it("clears the failure streak and starts a fresh sandbox after a failed start", async () => {
    const { manager, storage, provider } = harness({
      status: "failed",
      spawn_failure_count: 99,
      last_spawn_failure: Date.now(),
    });

    const result = await manager.retryFailedStart();

    expect(storage.resetCircuitBreaker).toHaveBeenCalled();
    expect(provider.createSandbox).toHaveBeenCalledOnce();
    expect(result.retried).toBe(true);
  });

  it("starts again when a start never connected and outlived the connect watchdog", async () => {
    const config = createTestConfig();
    const { manager, provider } = harness({
      status: "connecting",
      last_heartbeat: null,
      created_at: Date.now() - config.spawn.spawningTimeoutMs - 1,
    });

    expect((await manager.retryFailedStart()).retried).toBe(true);
    expect(provider.createSandbox).toHaveBeenCalledOnce();
  });

  it("waits for a start that connected once to reconnect, rather than replacing it", async () => {
    const config = createTestConfig();
    const { manager, provider } = harness({
      status: "connecting",
      last_heartbeat: Date.now() - 60_000,
      created_at: Date.now() - config.spawn.spawningTimeoutMs - 1,
    });

    expect((await manager.retryFailedStart()).retried).toBe(false);
    expect(provider.createSandbox).not.toHaveBeenCalled();
  });

  it.each(["ready", "spawning", "connecting"] as const)(
    "leaves a %s sandbox that is still within its window alone",
    async (status) => {
      const { manager, provider, storage } = harness({ status, created_at: Date.now() });

      expect(await manager.retryFailedStart()).toEqual({ retried: false, sandboxStatus: status });
      expect(provider.createSandbox).not.toHaveBeenCalled();
      expect(storage.resetCircuitBreaker).not.toHaveBeenCalled();
    }
  );
});
