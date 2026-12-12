import { describe, expect, it } from "vitest";
import { createTestEnv } from "../router.test-support";
import type { Env } from "../types";
import { ModalImageBuildAdapter } from "./modal-adapter";
import { createImageBuildAdapterFactory } from "./provider-factory";

function createEnv(overrides: Partial<Env>): Env {
  return createTestEnv({ TOKEN_ENCRYPTION_KEY: "test-token-key", ...overrides });
}

describe("createImageBuildAdapterFactory", () => {
  it.each(["modal", "modal-vm"] as const)("builds the Modal adapter for %s", (provider) => {
    const factory = createImageBuildAdapterFactory(
      createEnv({ MODAL_API_SECRET: "secret", MODAL_WORKSPACE: "workspace" })
    );

    expect(factory.create(provider)).toBeInstanceOf(ModalImageBuildAdapter);
  });

  it("requires Modal credentials", () => {
    const factory = createImageBuildAdapterFactory(
      createEnv({ MODAL_API_SECRET: undefined, MODAL_WORKSPACE: undefined })
    );

    expect(() => factory.create("modal")).toThrow("MODAL_API_SECRET and MODAL_WORKSPACE");
  });
});
