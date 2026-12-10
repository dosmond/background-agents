/**
 * The sandbox runtime on this computer: a private virtualenv with packages/sandbox-runtime
 * installed, and one process per session started from it.
 */

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:net";
import { promisify } from "node:util";

import type { RunningRuntime } from "./local-host";
import {
  loginShellProbe,
  parseLoginShellOutput,
  userVariables,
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
  venvDir: string,
  sourceDir: string,
  stamp: string,
  log: (message: string) => void
): Promise<string> {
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
  await writeFile(stampFile, stamp);
  log("session runtime installed");
  return bin;
}

/** Records a running runtime's process, so a crashed app can stop it on its next start. */
const PID_FILE = "runtime.pid";

/** Whether `pid` is still a sandbox runtime (pids are reused, so never trust the file alone). */
async function isRuntimeProcess(pid: number): Promise<boolean> {
  try {
    const { stdout } = await run("ps", ["-p", String(pid), "-o", "command="]);
    return stdout.includes("sandbox_runtime.entrypoint");
  } catch {
    return false;
  }
}

/**
 * After the app crashed or was killed: stop runtimes it left running and remove every session's
 * secrets and home, which the runtime's normal exit would have removed.
 */
export async function reapAbandonedSessions(
  sessionsDir: string,
  log: (message: string) => void
): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(sessionsDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const root = path.join(sessionsDir, entry);
    const pid = Number(await readFile(path.join(root, PID_FILE), "utf8").catch(() => ""));
    if (Number.isInteger(pid) && pid > 0 && (await isRuntimeProcess(pid))) {
      log(`stopping a runtime left running for ${entry}`);
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    }
    await rm(path.join(root, PID_FILE), { force: true });
    await rm(path.join(root, "secrets"), { recursive: true, force: true });
    await rm(path.join(root, "home"), { recursive: true, force: true });
  }
}

export async function prepareFolders(folders: SessionFolders): Promise<void> {
  // A fresh start each launch: local sessions have no snapshots to resume from.
  await rm(folders.root, { recursive: true, force: true });
  for (const dir of [
    folders.workspace,
    folders.home,
    folders.secrets,
    folders.bin,
    folders.state,
  ]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  }
}

export async function cleanUpFolders(folders: SessionFolders): Promise<void> {
  // Credentials and tokens go when the runtime does; the checkout stays until the next launch.
  await rm(folders.secrets, { recursive: true, force: true });
  await rm(folders.home, { recursive: true, force: true });
}

export function startRuntime(
  venvBin: string,
  env: Record<string, string>,
  folders: SessionFolders
): RunningRuntime {
  const logFile = createWriteStream(path.join(folders.root, "runtime.log"), {
    flags: "a",
    mode: 0o600,
  });
  const child = spawn(path.join(venvBin, "python"), ["-m", "sandbox_runtime.entrypoint"], {
    cwd: folders.workspace,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.pipe(logFile);
  child.stderr?.pipe(logFile);
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const pidFile = path.join(folders.root, PID_FILE);
  if (child.pid) void writeFile(pidFile, String(child.pid), { mode: 0o600 }).catch(() => {});
  void exited.then(async () => {
    logFile.end();
    await rm(pidFile, { force: true });
  });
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
