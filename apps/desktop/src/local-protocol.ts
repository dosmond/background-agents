/**
 * What the control plane sends a computer that runs sessions, and the environment the sandbox
 * runtime gets here. Pure, so it is tested without Electron; see docs/LOCAL_SANDBOXES.md.
 */

import path from "node:path";

export type HostCommand =
  | {
      kind: "launch";
      id: string;
      sessionId: string;
      sandboxId: string;
      bootstrapUrl: string;
      bootstrapToken: string;
    }
  | { kind: "stop"; id: string; sessionId: string; sandboxId: string };

/** How long a check-in response may take. */
export const CHECK_IN_TIMEOUT_MS = 15_000;
/** How often an enabled computer checks in; well inside the server's online window. */
export const CHECK_IN_INTERVAL_MS = 5_000;
/** After the server refuses the token, check again this rarely until it is replaced. */
export const REFUSED_CHECK_IN_INTERVAL_MS = 60_000;
/** How often the computer asks which of its sessions are closed, to remove their folders. */
export const CLOSED_SESSIONS_SWEEP_INTERVAL_MS = 10 * 60_000;
/** Sessions per closed-sessions request; the control plane's CLOSED_SESSIONS_MAX_IDS bounds it. */
export const CLOSED_SESSIONS_BATCH_SIZE = 90;

/** The closed sessions in a closed-sessions response; anything malformed is dropped. */
export function parseClosedSessions(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const closed = (body as { closed?: unknown }).closed;
  return Array.isArray(closed) ? closed.filter(isText) : [];
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The commands in a check-in response; anything malformed is dropped, never half-run. */
export function parseCheckIn(body: unknown): HostCommand[] {
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { commands?: unknown }).commands)
  )
    return [];
  const commands: HostCommand[] = [];
  for (const raw of (body as { commands: unknown[] }).commands) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (!isText(item.id) || !isText(item.sessionId) || !isText(item.sandboxId)) continue;
    const base = { id: item.id, sessionId: item.sessionId, sandboxId: item.sandboxId };
    if (item.kind === "stop") commands.push({ kind: "stop", ...base });
    else if (item.kind === "launch" && isText(item.bootstrapUrl) && isText(item.bootstrapToken))
      commands.push({
        kind: "launch",
        ...base,
        bootstrapUrl: item.bootstrapUrl,
        bootstrapToken: item.bootstrapToken,
      });
  }
  return commands;
}

/** https, or plain http only to this machine (a local preview). */
export function isSafeControlPlaneUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

/**
 * Whether a launch's bootstrap URL is this deployment's own redemption endpoint for that session.
 * The token goes nowhere else, even if a response were tampered with.
 */
export function isOwnBootstrapUrl(
  bootstrapUrl: string,
  controlPlaneUrl: string,
  sessionId: string
): boolean {
  try {
    const url = new URL(bootstrapUrl);
    const controlPlane = new URL(controlPlaneUrl);
    return (
      url.origin === controlPlane.origin &&
      (url.protocol === "https:" || url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.pathname === `/sessions/${encodeURIComponent(sessionId)}/sandbox-bootstrap` &&
      !url.search
    );
  } catch {
    return false;
  }
}

export interface SessionEnvironment {
  sandboxId: string;
  env: Record<string, string>;
}

/** The redeemed session environment, or null if the response is not one. */
export function parseSessionEnvironment(body: unknown): SessionEnvironment | null {
  if (!body || typeof body !== "object") return null;
  const { sandboxId, env } = body as { sandboxId?: unknown; env?: unknown };
  if (!isText(sandboxId) || !env || typeof env !== "object" || Array.isArray(env)) return null;
  const entries = Object.entries(env as Record<string, unknown>);
  if (!entries.every(([, value]) => typeof value === "string")) return null;
  return { sandboxId, env: Object.fromEntries(entries) as Record<string, string> };
}

/** The runtime's lifetime, from the environment the control plane set it. */
export function lifetimeMs(env: Record<string, string>): number | null {
  const seconds = Number(env.SANDBOX_TIMEOUT_SECONDS);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/** The folders a session gets on this computer, all under its own directory. */
export interface SessionFolders {
  root: string;
  workspace: string;
  home: string;
  secrets: string;
  bin: string;
  state: string;
}

export function sessionFolders(sessionsDir: string, sessionId: string): SessionFolders {
  // Session ids are hex, but never let one name a path outside the sessions directory.
  const safeId = sessionId.replace(/[^A-Za-z0-9_-]/g, "_");
  const root = path.join(sessionsDir, safeId);
  return {
    root,
    workspace: path.join(root, "workspace"),
    home: path.join(root, "home"),
    secrets: path.join(root, "secrets"),
    bin: path.join(root, "bin"),
    state: path.join(root, "state"),
  };
}

/** Where git, Python and the agents' tools are on a Mac, since apps start with a bare PATH. */
const SYSTEM_PATH = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
];

/** Ports this session's agent services listen on, on 127.0.0.1, chosen free per session. */
export interface SessionPorts {
  opencode: number;
  noopLlm: number;
}

/**
 * The runtime's environment: the session's own, with the image-only locations replaced by the
 * session's folders.
 */
export function runtimeEnvironment(
  session: Record<string, string>,
  folders: SessionFolders,
  venvBin: string,
  ports: SessionPorts
): Record<string, string> {
  return {
    ...session,
    OPENINSPECT_OPENCODE_PORT: String(ports.opencode),
    OPENINSPECT_NOOP_LLM_PORT: String(ports.noopLlm),
    OPENINSPECT_LOCAL_SANDBOX: "true",
    OPENINSPECT_WORKSPACE_DIR: folders.workspace,
    OPENINSPECT_SECRETS_DIR: folders.secrets,
    OPENINSPECT_BIN_INSTALL_DIR: folders.bin,
    OPENINSPECT_STATE_DIR: folders.state,
    OI_BOOT_COMPLETE_MARKER: path.join(folders.state, "boot-complete"),
    OI_SCM_CRED_CACHE_DIR: path.join(folders.secrets, "scm"),
    RESTORED_FROM_SNAPSHOT: "false",
    // git on a Mac ships a system config that adds the login Keychain as a credential helper;
    // without this, session tokens would be read from and stored into the owner's Keychain.
    GIT_CONFIG_NOSYSTEM: "1",
    HOME: folders.home,
    PATH: [folders.bin, venvBin, ...SYSTEM_PATH].join(":"),
  };
}

/** Your own environment on this Mac, for sessions with full access. */
export interface UserEnvironment {
  /** Your home folder: the agent reads your ~/.claude, ~/.gitconfig and tool logins from it. */
  home: string;
  /** Your login shell's PATH, so the agent finds what your terminal finds. */
  path: string;
  /** Your installed `claude`, which uses your own Claude login; null to use the bundled one. */
  claudeBin: string | null;
  /**
   * Who you are to the tools: `claude` finds its login in the Keychain by your account name, and
   * the runtime itself starts with only the session's own variables.
   */
  variables: Record<string, string>;
}

/** The variables of yours a full-access agent gets, besides HOME and PATH. */
export const USER_VARIABLE_NAMES = ["USER", "LOGNAME", "SHELL", "TMPDIR", "LANG"] as const;

export function userVariables(environ: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    USER_VARIABLE_NAMES.flatMap((name) => {
      const value = environ[name];
      return value ? [[name, value]] : [];
    })
  );
}

/**
 * What a full-access session adds to the runtime's environment. The runtime keeps its own files
 * in the session's folders; only the agent process it starts gets these (harness/claude_env.py).
 */
export function fullAccessEnvironment(user: UserEnvironment): Record<string, string> {
  return {
    OPENINSPECT_LOCAL_FULL_ACCESS: "1",
    OPENINSPECT_USER_HOME: user.home,
    OPENINSPECT_USER_PATH: user.path,
    OPENINSPECT_USER_ENV: JSON.stringify(user.variables),
    ...(user.claudeBin ? { OPENINSPECT_USER_CLAUDE_BIN: user.claudeBin } : {}),
  };
}

const LOGIN_SHELL_MARKER = "__DANSTACK_ENV__";

/** The command a login shell runs to report its PATH and `claude`; see parseLoginShellOutput. */
export function loginShellProbe(): string {
  return `printf '%s\\n%s\\n%s\\n' '${LOGIN_SHELL_MARKER}' "$PATH" "$(command -v claude 2>/dev/null)"`;
}

/** Reads the probe's output, ignoring anything the shell's startup files printed before it. */
export function parseLoginShellOutput(
  output: string
): { path: string; claudeBin: string | null } | null {
  const lines = output.split("\n");
  const at = lines.lastIndexOf(LOGIN_SHELL_MARKER);
  if (at < 0 || !lines[at + 1]) return null;
  const claude = lines[at + 2]?.trim() ?? "";
  return { path: lines[at + 1].trim(), claudeBin: claude.startsWith("/") ? claude : null };
}
