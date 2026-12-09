import type { SqlDatabase } from "../../db/sql-database";
import { createLogger } from "../../logger";
import type { SourceControlProviderName } from "../../source-control";
import {
  generateSandboxBootstrapToken,
  SANDBOX_BOOTSTRAP_TOKEN_TTL_MS,
  type SandboxBootstrapStore,
} from "../bootstrap";
import {
  DEFAULT_SANDBOX_TIMEOUT_SECONDS,
  SandboxProviderError,
  type CreateSandboxConfig,
  type CreateSandboxResult,
  type SandboxProvider,
  type SandboxProviderCapabilities,
  type StopConfig,
  type StopResult,
} from "../provider";
import {
  buildSandboxEnvVars,
  DEFERRED_START_ENV_VAR,
  IMAGE_BUILD_MODE_ENV_VAR,
  scmCloneIdentity,
} from "../sandbox-env";
import { resolveSandboxPortPlan } from "../providers/port-resolution";
import { LocalSandboxHostStore } from "./host-store";

const log = createLogger("local-provider");

const BOOTSTRAP_PATH_SUFFIX = "/sandbox-bootstrap";
const MS_PER_SECOND = 1000;

/** Tells the runtime it runs on a person's computer rather than in a sandbox image. */
export const LOCAL_SANDBOX_ENV_VAR = "OPENINSPECT_LOCAL_SANDBOX";

export interface LocalSandboxProviderDeps {
  hosts: Pick<LocalSandboxHostStore, "isOnline" | "enqueue">;
  /** The session's canonical owner, whose computer runs it. */
  ownerOf: (sessionId: string) => Promise<string | null>;
  bootstrapStore: SandboxBootstrapStore;
  scmProvider: SourceControlProviderName;
  /** The desktop app stops the runtime at the lifetime's end, so any timeout is honored. */
  supportsSandboxTimeout: boolean;
  now?: () => number;
  newId?: () => string;
}

export const LOCAL_HOST_OFFLINE_MESSAGE =
  "Your computer is offline. Open the desktop app and turn on running sessions on this computer.";

/**
 * Runs a session's sandbox on its owner's computer, through the desktop app.
 *
 * The control plane cannot reach the computer, so a launch is a request the desktop app collects
 * when it next checks in (`LocalSandboxHostStore`). Like an EC2 instance, the computer then
 * redeems a one-time bootstrap token for the session's environment and starts the runtime, which
 * connects back over the session WebSocket as any sandbox does. There are no snapshots: a stopped
 * session starts afresh the next time it is prompted.
 */
export class LocalSandboxProvider implements SandboxProvider {
  readonly name = "local";

  readonly capabilities: SandboxProviderCapabilities;

  private readonly hosts: LocalSandboxProviderDeps["hosts"];
  private readonly ownerOf: LocalSandboxProviderDeps["ownerOf"];
  private readonly bootstrapStore: SandboxBootstrapStore;
  private readonly scmProvider: SourceControlProviderName;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(deps: LocalSandboxProviderDeps) {
    this.hosts = deps.hosts;
    this.ownerOf = deps.ownerOf;
    this.bootstrapStore = deps.bootstrapStore;
    this.scmProvider = deps.scmProvider;
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.capabilities = {
      supportsSandboxTimeout: deps.supportsSandboxTimeout,
      supportsSnapshots: false,
      supportsRestore: false,
      supportsPersistentResume: false,
      supportsExplicitStop: true,
    };
  }

  async createSandbox(config: CreateSandboxConfig): Promise<CreateSandboxResult> {
    const ownerUserId = await this.ownerOf(config.sessionId);
    if (!ownerUserId) {
      throw new SandboxProviderError("This session has no owner to run it", "permanent");
    }
    if (!(await this.hosts.isOnline(ownerUserId))) {
      throw new SandboxProviderError(LOCAL_HOST_OFFLINE_MESSAGE, "permanent");
    }

    const bootstrapUrl = `${config.controlPlaneUrl.replace(/\/+$/, "")}/sessions/${encodeURIComponent(
      config.sessionId
    )}${BOOTSTRAP_PATH_SUFFIX}`;
    const token = generateSandboxBootstrapToken();
    // Stored before the request is queued: the computer redeems it as soon as it collects it.
    await this.bootstrapStore.put(
      { sandboxId: config.sandboxId, env: this.buildEnvVars(config) },
      token,
      this.now() + SANDBOX_BOOTSTRAP_TOKEN_TTL_MS
    );
    try {
      await this.hosts.enqueue(ownerUserId, {
        kind: "launch",
        id: this.newId(),
        sessionId: config.sessionId,
        sandboxId: config.sandboxId,
        bootstrapUrl,
        bootstrapToken: token,
      });
    } catch (error) {
      throw SandboxProviderError.fromFetchError(
        `Failed to queue the launch on your computer: ${String(error)}`,
        error
      );
    }
    log.info("local.launch_queued", {
      session_id: config.sessionId,
      sandbox_id: config.sandboxId,
    });

    const createdAt = this.now();
    const startAtMs = config.generationCreatedAtMs ?? createdAt;
    return {
      sandboxId: config.sandboxId,
      providerObjectId: config.sandboxId,
      createdAt,
      lifetime: {
        kind: "finite",
        expiresAtMs:
          startAtMs + (config.timeoutSeconds ?? DEFAULT_SANDBOX_TIMEOUT_SECONDS) * MS_PER_SECOND,
        observedAtMs: createdAt,
        source: "conservative_start_bound",
      },
    };
  }

  /**
   * Asks the computer to stop the runtime. The runtime normally exits on its own first, through
   * the session's shutdown handshake; this is the backstop. An offline computer stops nothing,
   * but its runtime cannot outlive the session's lifetime either.
   */
  async stopSandbox(config: StopConfig): Promise<StopResult> {
    const ownerUserId = await this.ownerOf(config.sessionId);
    if (!ownerUserId) return { success: true };
    await this.hosts.enqueue(ownerUserId, {
      kind: "stop",
      id: this.newId(),
      sessionId: config.sessionId,
      sandboxId: config.providerObjectId,
    });
    return { success: true };
  }

  private buildEnvVars(config: CreateSandboxConfig): Record<string, string> {
    const envVars = buildSandboxEnvVars(config, {
      scmIdentity: scmCloneIdentity(this.scmProvider),
      portPlan: resolveSandboxPortPlan({ codeServer: false, terminal: false, vnc: false }, {}),
      emitDisabledTerminalEnv: true,
    });
    Object.assign(envVars, {
      [DEFERRED_START_ENV_VAR]: "false",
      [IMAGE_BUILD_MODE_ENV_VAR]: "false",
      RESTORED_FROM_SNAPSHOT: "false",
      FROM_REPO_IMAGE: "false",
      [LOCAL_SANDBOX_ENV_VAR]: "true",
    });
    return envVars;
  }
}

/** The provider over the global database: hosts and session owners both live in D1. */
export function createLocalSandboxProvider(
  db: SqlDatabase,
  deps: Omit<LocalSandboxProviderDeps, "hosts" | "ownerOf">
): LocalSandboxProvider {
  return new LocalSandboxProvider({
    ...deps,
    hosts: new LocalSandboxHostStore(db, deps.now),
    ownerOf: async (sessionId) => {
      const row = await db
        .prepare(`SELECT user_id FROM sessions WHERE id = ?`)
        .bind(sessionId)
        .first<{ user_id: string | null }>();
      return row?.user_id ?? null;
    },
  });
}
