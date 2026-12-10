import { describe, expect, it, vi } from "vitest";
import type { SandboxBootstrapRecord, SandboxBootstrapStore } from "../bootstrap";
import { SandboxProviderError, type CreateSandboxConfig, type SandboxProvider } from "../provider";
import type { LocalSandboxCommand } from "./host-store";
import {
  LOCAL_HOST_OFFLINE_MESSAGE,
  LOCAL_SANDBOX_ENV_VAR,
  LocalSandboxProvider,
} from "./local-provider";
import { localSandboxRefusal } from "./admission";
import { SandboxBackendRoutingProvider } from "./routing-provider";

const NOW = 1_700_000_000_000;

const createConfig: CreateSandboxConfig = {
  sessionId: "session-1",
  sandboxId: "sandbox-1",
  repoOwner: "acme",
  repoName: "web-app",
  controlPlaneUrl: "https://control.example.com/",
  sandboxAuthToken: "sandbox-auth-secret",
  harness: "claude",
  provider: "anthropic",
  model: "claude-sonnet-4-5",
  userEnvVars: { MY_SECRET: "repo-secret" },
  timeoutSeconds: 3600,
  generationCreatedAtMs: NOW - 1000,
};

function setup(options: { online?: boolean; owner?: string | null } = {}) {
  const queued: Array<{ userId: string; command: LocalSandboxCommand }> = [];
  const puts: Array<{ record: SandboxBootstrapRecord; token: string; expiresAtMs: number }> = [];
  const bootstrapStore: SandboxBootstrapStore = {
    put: vi.fn(async (record, token, expiresAtMs) => {
      puts.push({ record, token, expiresAtMs });
    }),
    consume: vi.fn(async () => null),
  };
  const provider = new LocalSandboxProvider({
    hosts: {
      isOnline: vi.fn(async () => options.online ?? true),
      enqueue: vi.fn(async (userId: string, command: LocalSandboxCommand) => {
        queued.push({ userId, command });
      }),
    },
    ownerOf: vi.fn(async () => (options.owner === undefined ? "owner-1" : options.owner)),
    bootstrapStore,
    scmProvider: "github",
    supportsSandboxTimeout: true,
    now: () => NOW,
    newId: () => "command-1",
  });
  return { provider, queued, puts };
}

describe("LocalSandboxProvider.createSandbox", () => {
  it("stores the environment behind a bootstrap token and queues the launch for the owner", async () => {
    const { provider, queued, puts } = setup();

    const result = await provider.createSandbox(createConfig);

    expect(puts).toHaveLength(1);
    expect(puts[0].record.sandboxId).toBe("sandbox-1");
    expect(puts[0].record.env).toMatchObject({
      SANDBOX_AUTH_TOKEN: "sandbox-auth-secret",
      [LOCAL_SANDBOX_ENV_VAR]: "true",
    });
    expect(queued).toEqual([
      {
        userId: "owner-1",
        command: {
          kind: "launch",
          id: "command-1",
          sessionId: "session-1",
          sandboxId: "sandbox-1",
          bootstrapUrl: "https://control.example.com/sessions/session-1/sandbox-bootstrap",
          bootstrapToken: puts[0].token,
        },
      },
    ]);
    expect(result).toMatchObject({
      sandboxId: "sandbox-1",
      providerObjectId: "sandbox-1",
      lifetime: { kind: "finite", expiresAtMs: NOW - 1000 + 3600 * 1000 },
    });
  });

  it("fails permanently, without storing an environment, when the owner's computer is offline", async () => {
    const { provider, queued, puts } = setup({ online: false });

    const error = await provider.createSandbox(createConfig).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(SandboxProviderError);
    expect(error).toMatchObject({ errorType: "permanent", message: LOCAL_HOST_OFFLINE_MESSAGE });
    expect(puts).toEqual([]);
    expect(queued).toEqual([]);
  });

  it("fails permanently when the session has no owner", async () => {
    const { provider, queued } = setup({ owner: null });

    await expect(provider.createSandbox(createConfig)).rejects.toMatchObject({
      errorType: "permanent",
    });
    expect(queued).toEqual([]);
  });
});

describe("LocalSandboxProvider.stopSandbox", () => {
  it("queues a stop for the owner's computer", async () => {
    const { provider, queued } = setup();

    await expect(
      provider.stopSandbox({
        providerObjectId: "sandbox-1",
        sessionId: "session-1",
        reason: "inactivity",
        intent: "destroy",
      })
    ).resolves.toEqual({ success: true });
    expect(queued).toEqual([
      {
        userId: "owner-1",
        command: { kind: "stop", id: "command-1", sessionId: "session-1", sandboxId: "sandbox-1" },
      },
    ]);
  });
});

describe("SandboxBackendRoutingProvider", () => {
  function cloudProvider(): SandboxProvider {
    return {
      name: "modal",
      capabilities: {
        supportsSandboxTimeout: true,
        supportsSnapshots: true,
        supportsRestore: true,
      },
      createSandbox: vi.fn(async () => ({
        sandboxId: "cloud",
        createdAt: NOW,
        lifetime: { kind: "finite", expiresAtMs: NOW, observedAtMs: NOW, source: "provider" },
      })),
      takeSnapshot: vi.fn(async () => ({ success: true, imageId: "image" })),
    } as SandboxProvider;
  }

  it("routes each call by the session's current backend", async () => {
    let backend: "cloud" | "local" = "cloud";
    const cloud = cloudProvider();
    const { provider: local, queued } = setup();
    const routed = new SandboxBackendRoutingProvider(cloud, local, () => backend);

    expect(routed.name).toBe("modal");
    expect(routed.capabilities.supportsSnapshots).toBe(true);
    expect(routed.takeSnapshot).toBeDefined();
    await routed.createSandbox(createConfig);
    expect(cloud.createSandbox).toHaveBeenCalledTimes(1);

    backend = "local";
    expect(routed.name).toBe("modal");
    expect(routed.capabilities.supportsSnapshots).toBe(false);
    expect(routed.takeSnapshot).toBeUndefined();
    expect(routed.stopSandbox).toBeDefined();
    await routed.createSandbox(createConfig);
    expect(cloud.createSandbox).toHaveBeenCalledTimes(1);
    expect(queued).toHaveLength(1);
  });
});

describe("localSandboxRefusal", () => {
  const allowed = {
    spawnSource: undefined,
    ownerUserId: "owner-1",
    harness: "claude" as const,
    permissions: ["sessions.local_start" as const],
  };

  it("admits a person's own session with sandbox access", () => {
    expect(localSandboxRefusal(allowed)).toBeNull();
    expect(localSandboxRefusal({ ...allowed, spawnSource: "user", harness: undefined })).toBeNull();
  });

  it("requires permission to start sessions on a computer", () => {
    expect(localSandboxRefusal({ ...allowed, permissions: ["sessions.create"] })).toMatchObject({
      status: 403,
      code: "local_start_not_allowed",
    });
    expect(
      localSandboxRefusal({ ...allowed, permissions: ["sessions.sandbox_access"] })
    ).toBeNull();
  });

  it("refuses sessions nobody started by hand, owner-less sessions, and unsupported agents", () => {
    expect(localSandboxRefusal({ ...allowed, spawnSource: "automation" })?.status).toBe(400);
    expect(localSandboxRefusal({ ...allowed, ownerUserId: null })?.status).toBe(400);
    expect(localSandboxRefusal({ ...allowed, harness: "codex" })?.status).toBe(400);
  });
});
