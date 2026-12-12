import {
  HARNESS_IDS,
  type HarnessCompatibilityError,
  type HarnessId,
} from "@open-inspect/shared/harnesses";
import type { ModelProviderId, ProviderConnection } from "@open-inspect/shared/model-providers";
import { HarnessAdmissionError, validateHarnessExecution } from "../harness-admission";
import type { SqlDatabase } from "../db/sql-database";
import type { Logger } from "../logger";

/**
 * Why a prompt's model cannot run. `provider_not_connected` (the code session creation uses) means
 * its provider is not connected and names it in `provider`; anything else the harness or the
 * provider's authentication refuses is `HARNESS_MODEL_INCOMPATIBLE`. The message is written for
 * people and can be shown as is.
 */
export interface PromptModelRefusal {
  code: "provider_not_connected" | "HARNESS_MODEL_INCOMPATIBLE";
  message: string;
  provider?: ModelProviderId;
}

/** The refusal for a compatibility error, keeping a disconnected provider distinguishable. */
export function promptModelRefusal(
  cause: Pick<HarnessCompatibilityError, "code" | "message" | "provider">
): PromptModelRefusal {
  return cause.code === "provider_not_connected"
    ? {
        code: "provider_not_connected",
        message: cause.message,
        ...(cause.provider ? { provider: cause.provider } : {}),
      }
    : { code: "HARNESS_MODEL_INCOMPATIBLE", message: cause.message };
}

export interface PromptModelCheckDeps {
  db: SqlDatabase;
  getHarness: () => HarnessId;
  /** Usually cached (`createProviderConnectionsCache`): this runs on every enqueue and dispatch. */
  readProviderConnections: () => Promise<ProviderConnection[]>;
  /** The deployment's enabled harnesses; usually cached like the connections. */
  readEnabledHarnesses: () => Promise<readonly HarnessId[]>;
  providerAuthenticationError: (model: string) => Promise<string | null>;
  log: Pick<Logger, "warn">;
}

/**
 * The per-prompt model check a session runs at enqueue and dispatch. Returns why the model
 * cannot run, or null.
 *
 * It also refuses a model whose provider was disconnected after the session started. When the
 * connection status cannot be read it is treated as unknown and that check is skipped, rather
 * than failing the prompt: admission checked the connection when the session (or the prompt's
 * model override) was accepted, and credentials are resolved fresh when the sandbox starts, so a
 * provider that really is gone still fails there. A transient D1 error therefore neither fails
 * the prompt nor throws out of the queue and strands it.
 *
 * A harness the deployment has turned off refuses the prompt. When the enabled harnesses cannot
 * be read the check is skipped for the same reason: session creation already checked them.
 */
export function createPromptModelCheck(
  deps: PromptModelCheckDeps
): (model: string) => Promise<PromptModelRefusal | null> {
  return async (model) => {
    let providerConnections: ProviderConnection[] | undefined;
    try {
      providerConnections = await deps.readProviderConnections();
    } catch (error) {
      deps.log.warn("provider_connections.unavailable", {
        event: "provider_connections.unavailable",
        model,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    let enabledHarnesses: readonly HarnessId[];
    try {
      enabledHarnesses = await deps.readEnabledHarnesses();
    } catch (error) {
      deps.log.warn("enabled_harnesses.unavailable", {
        event: "enabled_harnesses.unavailable",
        error: error instanceof Error ? error.message : String(error),
      });
      enabledHarnesses = HARNESS_IDS;
    }
    try {
      await validateHarnessExecution(
        deps.db,
        { harness: deps.getHarness(), model },
        undefined,
        providerConnections,
        enabledHarnesses
      );
    } catch (error) {
      if (error instanceof HarnessAdmissionError) {
        return promptModelRefusal({
          // A disabled harness reports as incompatible; its message says the agent is turned off.
          code: error.code === "provider_not_connected" ? error.code : "model",
          message: error.message,
          provider: error.provider,
        });
      }
      throw error;
    }
    // No client-facing code tells a missing credential apart from an incompatible model.
    const authenticationError = await deps.providerAuthenticationError(model);
    return authenticationError
      ? { code: "HARNESS_MODEL_INCOMPATIBLE", message: authenticationError }
      : null;
  };
}
