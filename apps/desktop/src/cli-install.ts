/**
 * Installs the `danstack` command: a small shell script in ~/.local/bin that runs the bundled CLI
 * (dist/cli/main.js) with the app's own Node, so it needs no separate Node install.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Marks a script this app wrote, so it may be refreshed but a stranger's never overwritten. */
export const CLI_SHIM_MARKER = "# Installed by Danstack AI";

export const CLI_COMMAND_NAME = "danstack";

export function cliInstallPath(home = os.homedir()): string {
  return path.join(home, ".local", "bin", CLI_COMMAND_NAME);
}

/** Quote for a POSIX shell's double quotes. */
function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, "\\$1")}"`;
}

export function cliShim(executablePath: string, scriptPath: string): string {
  return [
    "#!/bin/sh",
    CLI_SHIM_MARKER,
    `ELECTRON_RUN_AS_NODE=1 exec ${shellQuote(executablePath)} ${shellQuote(scriptPath)} "$@"`,
    "",
  ].join("\n");
}

export type CliInstallResult =
  { kind: "installed"; path: string; onPath: boolean } | { kind: "occupied"; path: string };

function onPath(directory: string, pathVariable = process.env.PATH ?? ""): boolean {
  return pathVariable.split(path.delimiter).some((entry) => path.resolve(entry) === directory);
}

/**
 * Write the command, unless another program already owns that name there. `refreshOnly` updates a
 * command this app installed earlier (the app may have moved) and installs nothing new.
 */
export function installCli(
  executablePath: string,
  scriptPath: string,
  options: { target?: string; refreshOnly?: boolean; pathVariable?: string } = {}
): CliInstallResult | null {
  const target = options.target ?? cliInstallPath();
  let existing: string | null = null;
  try {
    existing = readFileSync(target, "utf8");
  } catch {
    // Nothing there yet.
  }
  if (existing !== null && !existing.includes(CLI_SHIM_MARKER)) {
    return { kind: "occupied", path: target };
  }
  if (options.refreshOnly && existing === null) return null;
  const shim = cliShim(executablePath, scriptPath);
  if (existing !== shim) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, shim);
    chmodSync(target, 0o755);
  }
  return {
    kind: "installed",
    path: target,
    onPath: onPath(path.dirname(target), options.pathVariable),
  };
}
