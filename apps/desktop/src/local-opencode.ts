/**
 * The OpenCode a session on this computer runs: the build cloud sandboxes pin
 * (packages/sandbox-images/locks/tools/package-lock.json), not whatever version the person has
 * installed. The runtime's config follows that version, and an older OpenCode rejects it.
 */

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A download of OpenCode's native build, as the tools lock records it. */
export interface OpenCodePackage {
  url: string;
  /** Subresource-integrity form, `sha512-<base64>`. */
  integrity: string;
}

/** The macOS build for `arch` (`process.arch`) in the tools lock, or null when it has none. */
export function openCodePackage(lock: unknown, arch: string): OpenCodePackage | null {
  const packages = (lock as { packages?: Record<string, unknown> } | null)?.packages;
  const entry = packages?.[`node_modules/@opencode/cli-darwin-${arch}`] as
    { resolved?: unknown; integrity?: unknown } | undefined;
  if (typeof entry?.resolved !== "string" || typeof entry.integrity !== "string") return null;
  if (!entry.resolved.startsWith("https://") || !entry.integrity.startsWith("sha512-")) return null;
  return { url: entry.resolved, integrity: entry.integrity };
}

export function matchesIntegrity(body: Uint8Array, integrity: string): boolean {
  return `sha512-${createHash("sha512").update(body).digest("base64")}` === integrity;
}

/** Download, check and unpack OpenCode into `binDir/opencode`. */
export async function installOpenCode(
  pkg: OpenCodePackage,
  binDir: string,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  const response = await fetchFn(pkg.url);
  if (!response.ok) throw new Error(`OpenCode download failed with HTTP ${response.status}`);
  const body = new Uint8Array(await response.arrayBuffer());
  if (!matchesIntegrity(body, pkg.integrity))
    throw new Error("OpenCode download did not match its checksum");

  const workDir = await mkdtemp(path.join(binDir, ".opencode-"));
  try {
    const archive = path.join(workDir, "opencode.tgz");
    await writeFile(archive, body);
    await run("/usr/bin/tar", ["-xzf", archive, "-C", workDir, "package/bin/opencode"]);
    const target = path.join(binDir, "opencode");
    await rename(path.join(workDir, "package", "bin", "opencode"), target);
    await chmod(target, 0o755);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
