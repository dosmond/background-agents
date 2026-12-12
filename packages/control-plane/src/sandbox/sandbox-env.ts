import type { HarnessId } from "@open-inspect/shared/harnesses";
import type { RuntimeMcpServerConfig } from "@open-inspect/shared/types/integrations";
import type { SourceControlProviderName } from "../source-control";
import {
  DEFAULT_SANDBOX_TIMEOUT_SECONDS,
  type CreateSandboxConfig,
  type RestoreConfig,
  type SessionRepositoryInfo,
} from "./provider";
import { resolveSandboxPortPlan, type SandboxPortPlan } from "./providers/port-resolution";

/**
 * Shared assembly for the sandbox environment contract.
 *
 * The runtime decodes the `SESSION_CONFIG` env var into a single canonical
 * shape (see the Python `SessionConfig` in
 * `packages/sandbox-runtime/src/sandbox_runtime/types.py`). This module is the
 * single source of truth for the shape so providers serialize it instead of
 * reassembling ad-hoc objects.
 *
 * The runtime reads `session_id`, `branch`, `provider`, `model`, and
 * `mcp_servers` from this payload; `repo_owner` / `repo_name` are included to
 * mirror the full contract.
 */

/** Snake_case wire twin of {@link SessionRepositoryInfo} (runtime SessionRepositoryConfig). */
export interface SessionRepositoryConfigPayload {
  repo_owner: string;
  repo_name: string;
  branch: string;
  base_sha?: string;
}

/** Canonical `SESSION_CONFIG` payload handed to the sandbox runtime. */
export interface SessionConfigPayload {
  session_id: string;
  repo_owner: string | null;
  repo_name: string | null;
  /** Agent harness the runtime must boot. */
  harness: HarnessId;
  provider: string;
  model: string;
  /** Omitted from the serialized payload when undefined. */
  mcp_servers?: RuntimeMcpServerConfig[];
  /** Omitted from the serialized payload when undefined. */
  branch?: string | null;
  /** Ordered member list; only present for multi-repo sessions. */
  repositories?: SessionRepositoryConfigPayload[];
  /**
   * Ask the runtime to connect its bridge before the repository boot and to
   * report boot phases over it. Always true from this control plane, which
   * treats the runtime's `ready` event, not the socket, as readiness. A
   * runtime that predates the flag ignores it and boots in its old order.
   */
  bridge_early_connect: true;
}

/** Provider-agnostic inputs needed to assemble a {@link SessionConfigPayload}. */
export interface SessionConfigInput {
  sessionId: string;
  repoOwner: string | null;
  repoName: string | null;
  harness: HarnessId;
  provider: string;
  model: string;
  mcpServers?: RuntimeMcpServerConfig[];
  branch?: string | null;
  repositories?: SessionRepositoryInfo[];
}

/**
 * Build the canonical `SESSION_CONFIG` payload from provider inputs.
 *
 * `mcp_servers` is always set (left undefined when absent) so `JSON.stringify`
 * omits it — matching how the runtime treats an absent key and an empty list
 * identically. `branch` is only omitted when undefined; null is serialized to
 * explicitly represent a no-repository session.
 */
export function buildSessionConfig(input: SessionConfigInput): SessionConfigPayload {
  const payload: SessionConfigPayload = {
    session_id: input.sessionId,
    repo_owner: input.repoOwner,
    repo_name: input.repoName,
    harness: input.harness,
    provider: input.provider,
    model: input.model,
    mcp_servers: input.mcpServers,
    bridge_early_connect: true,
  };
  if (input.branch !== undefined) {
    payload.branch = input.branch;
  }
  if (input.repositories?.length) {
    payload.repositories = input.repositories.map(toRepositoryConfigPayload);
  }
  return payload;
}

export function toRepositoryConfigPayload(
  repository: SessionRepositoryInfo
): SessionRepositoryConfigPayload {
  return {
    repo_owner: repository.repoOwner,
    repo_name: repository.repoName,
    branch: repository.baseBranch,
    ...(repository.baseSha ? { base_sha: repository.baseSha } : {}),
  };
}

/** `SESSION_CONFIG` env var carrying the serialized {@link SessionConfigPayload}. */
const SESSION_CONFIG_ENV_VAR = "SESSION_CONFIG";
/** Build-mode marker checked as `=== "true"` by the runtime entrypoint. */
export const IMAGE_BUILD_MODE_ENV_VAR = "IMAGE_BUILD_MODE";

/**
 * Marker (`=== "true"`) that holds a freshly created build sandbox dormant:
 * the baked entrypoint composes nothing until the control plane launches the
 * build on it. Mirrors `DEFERRED_START_ENV_VAR` in
 * `sandbox_runtime/image_build_context_start.py`.
 */
export const DEFERRED_START_ENV_VAR = "OI_DEFERRED_START";

/**
 * Control-plane-owned boot controls: every env var `BootMode.from_env`
 * (sandbox_runtime/runtime_config.py) reads to decide how the runtime boots,
 * plus the deferred-start marker that decides whether it boots at all.
 * Providers set these themselves when the mode applies, so they are stripped
 * from the user layer. Keep in sync with that enum and the launcher module.
 */
export const BOOT_MODE_ENV_KEYS = [
  IMAGE_BUILD_MODE_ENV_VAR,
  "RESTORED_FROM_SNAPSHOT",
  "FROM_REPO_IMAGE",
  "REPO_IMAGE_SHA",
  DEFERRED_START_ENV_VAR,
] as const;

/** Host/username pair git pairs with the brokered clone token in the sandbox. */
export interface ScmCloneIdentity {
  /** `VCS_HOST` — hostname the credential helper and clone URLs target. */
  readonly host: string;
  /** `VCS_CLONE_USERNAME` — username git sends alongside the brokered token. */
  readonly cloneUsername: string;
  /** Hosts an SCM credential secret may be released to (clone host + API host). */
  readonly secretHosts: readonly string[];
}

const SCM_CLONE_IDENTITIES: Record<SourceControlProviderName, ScmCloneIdentity> = {
  github: {
    host: "github.com",
    cloneUsername: "x-access-token",
    secretHosts: ["github.com", "api.github.com"],
  },
  gitlab: {
    host: "gitlab.com",
    cloneUsername: "oauth2",
    secretHosts: ["gitlab.com", "api.gitlab.com"],
  },
  bitbucket: {
    host: "bitbucket.org",
    cloneUsername: "x-token-auth",
    secretHosts: ["bitbucket.org", "api.bitbucket.org"],
  },
};

/** Clone identity for an SCM provider (full github/gitlab/bitbucket mapping). */
export function scmCloneIdentity(scmProvider: SourceControlProviderName): ScmCloneIdentity {
  return SCM_CLONE_IDENTITIES[scmProvider];
}

/** Provider-specific inputs to {@link buildSandboxEnvVars}. */
export interface SandboxEnvVarsOptions {
  /** Resolved clone identity — {@link scmCloneIdentity} of the configured SCM provider. */
  scmIdentity: ScmCloneIdentity;
  /**
   * Precomputed code-server password (derivation is provider-specific and
   * async). Providers derive it only when `codeServerEnabled`.
   */
  codeServerPassword?: string;
  /** Precomputed VNC password, present only when VNC is enabled. */
  vncPassword?: string;
  /** Reuse the provider's validated plan when it also exposes service ports. */
  portPlan?: SandboxPortPlan;
  /** Override terminal state inherited from a captured provider image when disabled. */
  emitDisabledTerminalEnv?: boolean;
}

/**
 * Build the per-session env map delivered to a sandbox runtime the control
 * plane launches directly (the local provider).
 *
 * User env vars (repo secrets) come first, system vars are overlaid so they
 * can't be shadowed. Provider-specific additions (platform paths, image-mode
 * markers, cache-dir overrides) are applied by the caller after this returns;
 * they must not collide with the system keys set here.
 */
export function buildSandboxEnvVars(
  config: CreateSandboxConfig | RestoreConfig,
  options: SandboxEnvVarsOptions
): Record<string, string> {
  const envVars: Record<string, string> = { ...(config.userEnvVars ?? {}) };
  delete envVars.CODE_SERVER_PORT;
  delete envVars.CODE_SERVER_PASSWORD;
  delete envVars.VNC_PASSWORD;
  delete envVars.NOVNC_PORT;
  delete envVars.TERMINAL_ENABLED;
  delete envVars.TTYD_PROXY_PORT;
  // Boot mode is the control plane's to decide. These are applied by the caller
  // after this returns (only when the corresponding mode is real), so unlike the
  // system keys below they are not overlaid and a repo secret of the same name
  // would otherwise survive into BootMode.from_env — letting a session claim it
  // booted from a repo image, a snapshot, or an image build when it did not.
  for (const marker of BOOT_MODE_ENV_KEYS) delete envVars[marker];

  const sessionConfig = buildSessionConfig(config);
  const portPlan =
    options.portPlan ??
    resolveSandboxPortPlan(
      {
        codeServer: config.codeServerEnabled === true,
        terminal: config.sandboxSettings?.terminalEnabled === true,
        vnc: config.vncEnabled === true,
      },
      config.sandboxSettings
    );

  Object.assign(envVars, {
    PYTHONUNBUFFERED: "1",
    SANDBOX_ID: config.sandboxId,
    CONTROL_PLANE_URL: config.controlPlaneUrl,
    SANDBOX_AUTH_TOKEN: config.sandboxAuthToken,
    SANDBOX_TIMEOUT_SECONDS: String(config.timeoutSeconds ?? DEFAULT_SANDBOX_TIMEOUT_SECONDS),
    REPO_OWNER: config.repoOwner ?? "",
    REPO_NAME: config.repoName ?? "",
    [SESSION_CONFIG_ENV_VAR]: JSON.stringify(sessionConfig),
  });

  if (portPlan.codeServerPort !== undefined) {
    envVars.CODE_SERVER_PORT = String(portPlan.codeServerPort);
  }

  if (options.codeServerPassword) {
    envVars.CODE_SERVER_PASSWORD = options.codeServerPassword;
  }

  if (portPlan.vncPort !== undefined && options.vncPassword) {
    envVars.VNC_PASSWORD = options.vncPassword;
    envVars.NOVNC_PORT = String(portPlan.vncPort);
  }

  if (portPlan.terminalPort !== undefined) {
    envVars.TERMINAL_ENABLED = "true";
    envVars.TTYD_PROXY_PORT = String(portPlan.terminalPort);
  } else if (options.emitDisabledTerminalEnv) {
    envVars.TERMINAL_ENABLED = "";
  }

  if (config.agentSlackNotifyEnabled) {
    envVars.AGENT_SLACK_NOTIFY_ENABLED = "true";
  }

  envVars.VCS_HOST = options.scmIdentity.host;
  envVars.VCS_CLONE_USERNAME = options.scmIdentity.cloneUsername;

  // Note: this builder never sets VCS_CLONE_TOKEN / GITHUB_TOKEN /
  // GITHUB_APP_TOKEN as system vars. Git operations in the sandbox
  // authenticate per-request via the system git credential helper, which hits
  // /sessions/:id/scm-credentials. Embedding a system token in env would
  // silently fail once the token expires (immediately so, for GitHub App
  // installation tokens) — exactly the failure that broke long-running and
  // resumed sessions before brokered credentials landed. User-defined secrets
  // are passed through verbatim, though, so a user-supplied VCS_CLONE_TOKEN
  // survives.

  return envVars;
}
