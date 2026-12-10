/**
 * Where the command-line tool keeps its sign-in, and which server it talks to by default.
 */
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** A deployment the tool has signed in to. */
export interface Credentials {
  /** The web app's origin. Sign-in and session links use it. */
  webOrigin: string;
  /** The control plane's origin. The API is called here with the token. */
  controlPlaneUrl: string;
  appName: string;
  /** A personal access token (`oi_pat_…`). */
  token: string;
  /** Set on an admin sign-in (`danstack login --admin`), whose token can change settings. */
  admin?: true;
  /** When the token stops working, in epoch milliseconds, when the server said. */
  expiresAt?: number;
}

/** The folder the desktop app already keeps local sessions under (local-runtime.ts). */
export function dataDirectory(home = os.homedir()): string {
  return path.join(home, ".danstack-ai");
}

export function credentialsPath(home = os.homedir()): string {
  return path.join(dataDirectory(home), "cli", "credentials.json");
}

export function readCredentials(file = credentialsPath()): Credentials | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<Credentials>;
    if (
      typeof parsed.webOrigin === "string" &&
      typeof parsed.controlPlaneUrl === "string" &&
      typeof parsed.token === "string"
    ) {
      return {
        webOrigin: parsed.webOrigin,
        controlPlaneUrl: parsed.controlPlaneUrl,
        appName: typeof parsed.appName === "string" ? parsed.appName : "Danstack AI",
        token: parsed.token,
        ...(parsed.admin === true ? { admin: true as const } : {}),
        ...(typeof parsed.expiresAt === "number" ? { expiresAt: parsed.expiresAt } : {}),
      };
    }
  } catch {
    // Missing or unreadable: not signed in.
  }
  return null;
}

/** Write a file readable by this user only, like other CLIs' token files. */
export function writePrivateFile(file: string, contents: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, contents, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function writeCredentials(credentials: Credentials, file = credentialsPath()): void {
  writePrivateFile(file, `${JSON.stringify(credentials, null, 2)}\n`);
}

/**
 * The admin sign-in, kept apart from the everyday one: its token can change settings and lives a
 * day at most, so it never replaces the sign-in sessions use.
 */
export function adminCredentialsPath(home = os.homedir()): string {
  return path.join(dataDirectory(home), "cli", "admin-credentials.json");
}

/** The admin sign-in while it still works; an expired one is deleted and reads as none. */
export function readAdminCredentials(
  file = adminCredentialsPath(),
  now = Date.now()
): Credentials | null {
  const credentials = readCredentials(file);
  if (credentials && credentials.expiresAt !== undefined && credentials.expiresAt <= now) {
    rmSync(file, { force: true });
    return null;
  }
  return credentials;
}

/** A remote sign-in waiting for its code (`danstack login --remote`). */
export function pendingLoginPath(home = os.homedir()): string {
  return path.join(dataDirectory(home), "cli", "pending-login.json");
}

export function deleteCredentials(file = credentialsPath()): void {
  rmSync(file, { force: true });
}

/**
 * The server the desktop app is set up for, so `danstack login` needs no address on a Mac that has
 * the app. The app keeps its settings in the folder of its old name, "Agents" (main.ts).
 */
export function desktopAppOrigin(home = os.homedir()): string | null {
  const candidates =
    process.platform === "darwin"
      ? [path.join(home, "Library", "Application Support", "Agents", "config.json")]
      : process.platform === "win32"
        ? [
            path.join(
              process.env.APPDATA ?? path.join(home, "AppData", "Roaming"),
              "Agents",
              "config.json"
            ),
          ]
        : [
            path.join(
              process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"),
              "Agents",
              "config.json"
            ),
          ];
  for (const file of candidates) {
    try {
      const origin = (JSON.parse(readFileSync(file, "utf8")) as { origin?: unknown }).origin;
      if (typeof origin === "string" && origin) return origin;
    } catch {
      // No desktop app settings here.
    }
  }
  return null;
}

/** Normalize what a person typed as a server address into an origin. */
export function normalizeOrigin(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withScheme).origin;
}
