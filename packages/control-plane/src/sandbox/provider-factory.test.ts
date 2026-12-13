import { describe, expect, it } from "vitest";
import { createTestEnv } from "../router.test-support";
import type { Env } from "../types";
import { createSandboxProviderFromEnv } from "./provider-factory";

function createEnv(overrides: Partial<Env>): Env {
  return createTestEnv({ TOKEN_ENCRYPTION_KEY: "test-token-key", ...overrides });
}

describe("createSandboxProviderFromEnv", () => {
  it.each(["modal", "modal-vm"] as const)("requires Modal credentials for %s", (backend) => {
    const env = createEnv({ MODAL_API_SECRET: undefined, MODAL_WORKSPACE: undefined });

    expect(() => createSandboxProviderFromEnv(env, backend)).toThrow(
      `MODAL_API_SECRET and MODAL_WORKSPACE are required when SANDBOX_PROVIDER=${backend}`
    );
  });

  it.each(["modal", "modal-vm"] as const)("builds the %s provider", (backend) => {
    const env = createEnv({ MODAL_API_SECRET: "secret", MODAL_WORKSPACE: "workspace" });

    expect(createSandboxProviderFromEnv(env, backend).name).toBe(backend);
  });

  it("selects the backend from SANDBOX_PROVIDER", () => {
    const env = createEnv({
      MODAL_API_SECRET: "secret",
      MODAL_WORKSPACE: "workspace",
      SANDBOX_PROVIDER: "modal-vm",
    });

    expect(createSandboxProviderFromEnv(env).name).toBe("modal-vm");
  });
});
