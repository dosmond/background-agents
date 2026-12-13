/**
 * The sandbox runtime on this computer: a private virtualenv with packages/sandbox-runtime
 * installed, and one process per session started from it.
 */

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:net";
import { promisify } from "node:util";

import type { RunningRuntime, RuntimeRecord } from "./local-host";
import { installOpenCode, type OpenCodePackage } from "./local-opencode";
import {
  loginShellProbe,
  parseLoginShellOutput,
  userVariables,
  sessionFolders,
  type SessionFolders,
  type SessionPorts,
  type UserEnvironment,
} from "./local-protocol";

/** A port free on 127.0.0.1 right now (the OS picks it). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("no port"))
      );
    });
  });
}

export async function allocatePorts(): Promise<SessionPorts> {
  const opencode = await freePort();
  let noopLlm = await freePort();
  while (noopLlm === opencode) noopLlm = await freePort();
  return { opencode, noopLlm };
}

const run = promisify(execFile);

/** The runtime needs Python 3.12 or newer (packages/sandbox-runtime/pyproject.toml). */
const MIN_PYTHON = [3, 12] as const;
const PYTHON_CANDIDATES = [
  "/opt/homebrew/bin/python3",
  "/usr/local/bin/python3",
  "/opt/homebrew/bin/python3.13",
  "/opt/homebrew/bin/python3.12",
  "/usr/bin/python3",
];
/** Installing pulls the runtime's dependencies from PyPI; allow a slow network. */
const INSTALL_TIMEOUT_MS = 10 * 60_000;

async function pythonVersion(python: string): Promise<[number, number] | null> {
  try {
    const { stdout } = await run(python, [
      "-c",
      "import sys; print(sys.version_info[0], sys.version_info[1])",
    ]);
    const [major, minor] = stdout.trim().split(" ").map(Number);
    return Number.isInteger(major) && Number.isInteger(minor) ? [major, minor] : null;
  } catch {
    return null;
  }
}

/** A Python new enough for the runtime, or null. */
export async function findPython(): Promise<string | null> {
  for (const candidate of PYTHON_CANDIDATES) {
    if (!existsSync(candidate)) continue;
    const version = await pythonVersion(candidate);
    if (
      version &&
      (version[0] > MIN_PYTHON[0] || (version[0] === MIN_PYTHON[0] && version[1] >= MIN_PYTHON[1]))
    )
      return candidate;
  }
  return null;
}

/**
 * A fingerprint of the runtime's source: its files' paths and contents. The installed runtime is
 * replaced whenever this changes, even within one app version.
 */
export async function runtimeSourceStamp(sourceDir: string): Promise<string> {
  const hash = createHash("sha256");
  const walk = async (dir: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const entry of entries) {
      if (entry.name === "__pycache__" || entry.name.endsWith(".pyc")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        hash.update(path.relative(sourceDir, full)).update("\0");
        hash.update(await readFile(full)).update("\0");
      }
    }
  };
  await walk(sourceDir);
  return hash.digest("hex");
}

/**
 * Install the runtime from `sourceDir` into `venvDir` unless this exact build is already there;
 * resolves to the virtualenv's bin directory. `stamp` identifies the build (`runtimeSourceStamp`).
 */
export async function ensureRuntimeInstalled(
  runtimesDir: string,
  sourceDir: string,
  stamp: string,
  log: (message: string) => void,
  openCode: OpenCodePackage | null = null
): Promise<string> {
  // One virtualenv per build, so updating the app never replaces one a running session uses.
  const venvDir = path.join(runtimesDir, stamp.slice(0, 16));
  const bin = path.join(venvDir, "bin");
  const stampFile = path.join(venvDir, "openinspect-runtime-stamp");
  const installed = await readFile(stampFile, "utf8").catch(() => null);
  if (installed === stamp && existsSync(path.join(bin, "python"))) return bin;

  const python = await findPython();
  if (!python)
    throw new Error("Python 3.12 or newer is needed to run sessions here (brew install python).");
  log(`installing the session runtime with ${python}`);
  await rm(venvDir, { recursive: true, force: true });
  await run(python, ["-m", "venv", venvDir], { timeout: INSTALL_TIMEOUT_MS });
  // Build from a copy: pip may write into the source tree, and the app bundle stays untouched.
  const buildDir = path.join(venvDir, "source");
  await cp(sourceDir, buildDir, {
    recursive: true,
    filter: (source) => !/(__pycache__|node_modules|\.venv|\.pytest_cache)$/.test(source),
  });
  try {
    await run(
      path.join(bin, "python"),
      ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", buildDir],
      { timeout: INSTALL_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }
    );
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  if (openCode) {
    // Without it the runtime falls back to an OpenCode on your PATH, which may be too old.
    await installOpenCode(openCode, bin).catch((error: unknown) =>
      log(`could not install OpenCode: ${error instanceof Error ? error.message : String(error)}`)
    );
  }
  await writeFile(stampFile, stamp);
  log("session runtime installed");
  return bin;
}

/** Remove every installed runtime but the ones in `keep` (virtualenv bin directories). */
export async function pruneRuntimes(runtimesDir: string, keep: Iterable<string>): Promise<void> {
  const kept = new Set([...keep].map((bin) => path.dirname(bin)));
  let entries: string[];
  try {
    entries = await readdir(runtimesDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(runtimesDir, entry);
    if (!kept.has(full)) await rm(full, { recursive: true, force: true });
  }
}

/** Left by app versions whose runtimes stopped with the app; such a runtime is stopped. */
const LEGACY_PID_FILE = "runtime.pid";
/** What the app needs to pick a runtime back up after it restarts (`RuntimeRecord` plus pid). */
const RECORD_FILE = "runtime.json";
/** How often an adopted runtime, which isn't this process's child, is checked for exit. */
const ADOPTED_POLL_MS = 2_000;

/** Whether `pid` is still a sandbox runtime (pids are reused, so never trust the file alone). */
async function isRuntimeProcess(pid: number): Promise<boolean> {
  try {
    const { stdout } = await run("ps", ["-p", String(pid), "-o", "command="]);
    return stdout.includes("sandbox_runtime.entrypoint");
  } catch {
    return false;
  }
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone.
  }
}

/** A runtime this app run didn't start: it can be signalled, and is polled for its exit. */
export function adoptRuntime(pid: number, pollMs = ADOPTED_POLL_MS): RunningRuntime {
  const exited = new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      void isRuntimeProcess(pid).then((alive) => {
        if (alive) return;
        clearInterval(timer);
        resolve();
      });
    }, pollMs);
  });
  return {
    terminate: () => signal(pid, "SIGTERM"),
    kill: () => signal(pid, "SIGKILL"),
    exited,
  };
}

export interface FoundRuntime extends RuntimeRecord {
  sessionId: string;
  pid: number;
  folders: SessionFolders;
}

async function readRecord(root: string): Promise<(RuntimeRecord & { pid: number }) | null> {
  try {
    const value = JSON.parse(await readFile(path.join(root, RECORD_FILE), "utf8")) as Record<
      string,
      unknown
    >;
    const { pid, sandboxId, venvBin, deadline } = value;
    if (!Number.isInteger(pid) || (pid as number) <= 0) return null;
    if (typeof sandboxId !== "string" || typeof venvBin !== "string") return null;
    if (deadline !== null && typeof deadline !== "number") return null;
    return { pid: pid as number, sandboxId, venvBin, deadline };
  } catch {
    return null;
  }
}

/**
 * When the app starts: the sessions whose runtimes are still running, which it picks back up.
 * Sessions whose runtime is gone lose their secrets and home, as on a normal exit; a runtime from
 * an app version that didn't record it is stopped.
 */
export async function findRunningSessions(
  sessionsDir: string,
  log: (message: string) => void
): Promise<FoundRuntime[]> {
  let entries: string[];
  try {
    entries = await readdir(sessionsDir);
  } catch {
    return [];
  }
  const found: FoundRuntime[] = [];
  for (const entry of entries) {
    const folders = sessionFolders(sessionsDir, entry);
    const root = folders.root;
    const record = await readRecord(root);
    if (record && (await isRuntimeProcess(record.pid))) {
      found.push({ ...record, sessionId: entry, folders });
      continue;
    }
    const legacyPid = Number(
      await readFile(path.join(root, LEGACY_PID_FILE), "utf8").catch(() => "")
    );
    if (Number.isInteger(legacyPid) && legacyPid > 0 && (await isRuntimeProcess(legacyPid))) {
      log(`stopping a runtime left running for ${entry}`);
      signal(legacyPid, "SIGTERM");
    }
    await rm(path.join(root, LEGACY_PID_FILE), { force: true });
    await rm(path.join(root, RECORD_FILE), { force: true });
    await cleanUpFolders(folders);
  }
  return found;
}

/**
 * Ready a session's folders; resolves to whether it picks up where it left off. A session that
 * ran here before keeps its checkout and state (the agent's session id), so a relaunch carries
 * on; its home, secrets and helpers always start empty.
 */
export async function prepareFolders(folders: SessionFolders): Promise<boolean> {
  const workspace = await readdir(folders.workspace).catch(() => []);
  const resuming = workspace.length > 0;
  if (!resuming) await rm(folders.root, { recursive: true, force: true });
  for (const dir of [folders.home, folders.secrets, folders.bin]) {
    await rm(dir, { recursive: true, force: true });
  }
  for (const dir of [
    folders.workspace,
    folders.home,
    folders.secrets,
    folders.bin,
    folders.state,
  ]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  }
  return resuming;
}

/** The sessions that have folders in `sessionsDir`, by session id. */
export async function listSessionFolders(sessionsDir: string): Promise<string[]> {
  const entries = await readdir(sessionsDir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

/** A closed session's folders go entirely, its checkout included. */
export async function removeSessionFolders(folders: SessionFolders): Promise<void> {
  await rm(folders.root, { recursive: true, force: true });
}

export async function cleanUpFolders(folders: SessionFolders): Promise<void> {
  // Credentials and tokens go when the runtime does; the checkout stays for a relaunch, until the
  // session is closed (LocalHost.removeClosedSessions).
  await rm(folders.secrets, { recursive: true, force: true });
  await rm(folders.home, { recursive: true, force: true });
}

/**
 * Start a session's runtime in its own process group, logging straight to a file, so it keeps
 * running when the app quits; its record lets the next app run pick it back up.
 */
export function startRuntime(
  venvBin: string,
  env: Record<string, string>,
  folders: SessionFolders,
  record: RuntimeRecord
): RunningRuntime {
  const log = openSync(path.join(folders.root, "runtime.log"), "a", 0o600);
  let child;
  try {
    child = spawn(path.join(venvBin, "python"), ["-m", "sandbox_runtime.entrypoint"], {
      cwd: folders.workspace,
      env,
      detached: true,
      stdio: ["ignore", log, log],
    });
  } finally {
    closeSync(log);
  }
  child.unref();
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const recordFile = path.join(folders.root, RECORD_FILE);
  if (child.pid) {
    void writeFile(recordFile, JSON.stringify({ ...record, pid: child.pid }), {
      mode: 0o600,
    }).catch(() => {});
  }
  void exited.then(() => rm(recordFile, { force: true }));
  return {
    terminate: () => child.kill("SIGTERM"),
    kill: () => child.kill("SIGKILL"),
    exited,
  };
}

/** A login shell that hangs in its startup files must not block launches for long. */
const LOGIN_SHELL_TIMEOUT_MS = 15_000;

/**
 * Your environment as your terminal sees it. Apps start with a bare PATH, so this asks your login
 * shell (interactive, so ~/.zshrc runs too) for its PATH and where `claude` is.
 */
export async function readUserEnvironment(
  home: string,
  shell = process.env.SHELL || "/bin/zsh"
): Promise<UserEnvironment> {
  const { stdout } = await run(shell, ["-l", "-i", "-c", loginShellProbe()], {
    timeout: LOGIN_SHELL_TIMEOUT_MS,
    env: { HOME: home, USER: process.env.USER ?? "", TERM: "dumb" },
  });
  const parsed = parseLoginShellOutput(stdout);
  if (!parsed) throw new Error(`${shell} did not report its PATH`);
  return { home, ...parsed, variables: userVariables(process.env) };
}
