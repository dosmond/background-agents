import { createModalClient } from "./client";
import { resolveSandboxBackendName, type SandboxBackendName } from "./provider-name";
import { createModalProvider, type ModalSandboxProvider } from "./providers/modal-provider";
import { resolveScmProviderFromEnv } from "../source-control";
import type { Env } from "../types";

export function createSandboxProviderFromEnv(
  env: Env,
  backend: SandboxBackendName = resolveSandboxBackendName(env.SANDBOX_PROVIDER)
): ModalSandboxProvider {
  if (!env.MODAL_API_SECRET || !env.MODAL_WORKSPACE) {
    throw new Error(
      `MODAL_API_SECRET and MODAL_WORKSPACE are required when SANDBOX_PROVIDER=${backend}`
    );
  }

  const client = createModalClient(
    env.MODAL_API_SECRET,
    env.MODAL_WORKSPACE,
    env.MODAL_ENVIRONMENT_WEB_SUFFIX,
    env.MODAL_API_URL
  );

  return createModalProvider(client, backend, resolveScmProviderFromEnv(env.SCM_PROVIDER));
}
