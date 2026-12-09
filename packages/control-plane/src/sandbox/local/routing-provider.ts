import type { SandboxBackend } from "@open-inspect/shared/types/session-api";
import type {
  CreateSandboxConfig,
  CreateSandboxResult,
  SandboxProvider,
  SandboxProviderCapabilities,
} from "../provider";

/** The optional operations, which callers detect by presence (`if (!provider.takeSnapshot)`). */
const OPTIONAL_OPERATIONS = [
  "pendingSandboxAllocation",
  "resolveSandbox",
  "isUnknownStartupError",
  "restoreFromSnapshot",
  "resumeSandbox",
  "takeSnapshot",
  "stopSandbox",
] as const satisfies ReadonlyArray<keyof SandboxProvider>;

type OptionalOperation = (typeof OPTIONAL_OPERATIONS)[number];

/**
 * Sends each call to the provider for where this session's sandbox runs: the deployment's
 * provider, or the owner's computer. The choice is read on every call because the session row
 * that records it is written at init, after this object is built.
 *
 * An optional operation is present only when the current provider has it, so presence checks
 * give the right answer for this session. Each is an ordinary own property that can also be
 * assigned, which replaces it for both providers (tests stub operations this way).
 */
export class SandboxBackendRoutingProvider implements SandboxProvider {
  declare pendingSandboxAllocation: SandboxProvider["pendingSandboxAllocation"];
  declare resolveSandbox: SandboxProvider["resolveSandbox"];
  declare isUnknownStartupError: SandboxProvider["isUnknownStartupError"];
  declare restoreFromSnapshot: SandboxProvider["restoreFromSnapshot"];
  declare resumeSandbox: SandboxProvider["resumeSandbox"];
  declare takeSnapshot: SandboxProvider["takeSnapshot"];
  declare stopSandbox: SandboxProvider["stopSandbox"];

  constructor(
    private readonly cloud: SandboxProvider,
    private readonly local: SandboxProvider,
    private readonly backend: () => SandboxBackend
  ) {
    const replaced = new Map<OptionalOperation, unknown>();
    for (const operation of OPTIONAL_OPERATIONS) {
      Object.defineProperty(this, operation, {
        configurable: true,
        enumerable: true,
        get: () => {
          if (replaced.has(operation)) return replaced.get(operation);
          const provider = this.current();
          const method = provider[operation] as ((...args: never[]) => unknown) | undefined;
          return method?.bind(provider);
        },
        set: (value: unknown) => {
          replaced.set(operation, value);
        },
      });
    }
  }

  private current(): SandboxProvider {
    return this.backend() === "local" ? this.local : this.cloud;
  }

  /** The cloud provider's name, which keys sandbox settings; local sessions accept the same ones. */
  get name(): string {
    return this.cloud.name;
  }

  get capabilities(): SandboxProviderCapabilities {
    return this.current().capabilities;
  }

  createSandbox(config: CreateSandboxConfig): Promise<CreateSandboxResult> {
    return this.current().createSandbox(config);
  }
}
