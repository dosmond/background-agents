#!/usr/bin/env node
/**
 * Build the Mac app, quit the running copy, replace /Applications/Danstack AI.app and reopen it.
 * Sessions running on this Mac keep going while the app is closed; the new app picks them back up.
 *
 *   npm run install:mac -w @open-inspect/desktop        (or `npm run install:mac` in apps/desktop)
 *   npm run install:mac -- --skip-build                  reinstall the last build
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_NAME = "Danstack AI";
const QUIT_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 250;

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = `/Applications/${APP_NAME}.app`;

if (process.platform !== "darwin") {
  console.error("install:mac only runs on macOS.");
  process.exit(1);
}

if (!process.argv.includes("--skip-build")) {
  run("npm", ["run", "package:mac"], { cwd: desktopDir });
}

// electron-builder writes mac-arm64/ on Apple silicon and mac/ on Intel.
const releaseDir = path.join(desktopDir, "release");
const built = readdirSync(releaseDir)
  .filter((entry) => entry === "mac" || entry.startsWith("mac-"))
  .map((entry) => path.join(releaseDir, entry, `${APP_NAME}.app`))
  .find((candidate) => existsSync(candidate));
if (!built) {
  console.error(`No ${APP_NAME}.app under ${releaseDir}; run without --skip-build.`);
  process.exit(1);
}

if (isRunning()) {
  console.log(`Quitting ${APP_NAME}…`);
  spawnSync("osascript", ["-e", `quit app "${APP_NAME}"`], { stdio: "ignore" });
  const deadline = Date.now() + QUIT_TIMEOUT_MS;
  while (isRunning() && Date.now() < deadline) sleep(POLL_INTERVAL_MS);
  if (isRunning()) {
    console.error(`${APP_NAME} did not quit within ${QUIT_TIMEOUT_MS / 1000}s; quit it and rerun.`);
    process.exit(1);
  }
}

console.log(`Installing ${built} → ${target}`);
run("rm", ["-rf", target]);
// ditto keeps the bundle's symlinks, permissions and code signature intact.
run("ditto", [built, target]);
run("open", [target]);
console.log(`${APP_NAME} installed and reopened.`);

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: "inherit", ...options });
}

/**
 * Any copy of the app, wherever it was opened from. `-a` counts this script's own ancestors,
 * which pgrep otherwise skips: run from a session on this Mac, the app is one of them.
 */
function isRunning() {
  return (
    spawnSync("pgrep", ["-a", "-f", `${APP_NAME}.app/Contents/MacOS/${APP_NAME}$`]).status === 0
  );
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
