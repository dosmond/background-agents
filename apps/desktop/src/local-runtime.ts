/**
 * The sandbox runtime on this computer: a private virtualenv with packages/sandbox-runtime
 * installed, and one process per session started from it.
 */

import { execFile, spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import type { RunningRuntime } from "./local-host";
import type { SessionFolders } from "./local-protocol";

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
 * Install the runtime from `sourceDir` into `venvDir` unless this exact build is already there;
 * resolves to the virtualenv's bin directory. `stamp` identifies the build (the app version).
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
  void exited.then(() => logFile.end());
  return {
    terminate: () => child.kill("SIGTERM"),
    kill: () => child.kill("SIGKILL"),
    exited,
  };
}
