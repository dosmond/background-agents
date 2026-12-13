/**
 * The app side of running sessions on this computer: the saved token and switch, the settings
 * window, and the IPC the setup page and the deployment's web app use.
 */

import { app, BrowserWindow, ipcMain, safeStorage } from "electron";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { LocalHost, type HostStatus } from "./local-host";
import { openCodePackage, type OpenCodePackage } from "./local-opencode";
import { isSafeControlPlaneUrl, type UserEnvironment } from "./local-protocol";
import {
  allocatePorts,
  adoptRuntime,
  findRunningSessions,
  pruneRuntimes,
  cleanUpFolders,
  listSessionFolders,
  removeSessionFolders,
  ensureRuntimeInstalled,
  runtimeSourceStamp,
  prepareFolders,
  readUserEnvironment,
  startRuntime,
} from "./local-runtime";
import { WINDOW_BACKGROUND } from "./window-chrome";

interface SavedSettings {
  enabled?: boolean;
  /** The access token, encrypted with the OS keychain (safeStorage). */
  token?: string;
  /** The deployment the token was entered for; it is never sent anywhere else. */
  origin?: string;
  /**
   * Whether sessions here run with your own environment: your home folder, PATH, tools and their
   * logins, your Claude login and ~/.claude, and no time limit. Off: each session is isolated.
   */
  fullAccess?: boolean;
}

export interface LocalHostState {
  enabled: boolean;
  hasToken: boolean;
  fullAccess: boolean;
  status: HostStatus["kind"];
  statusText: string;
  running: number;
}

/** Where packages/sandbox-runtime is: bundled in a packaged app, the checkout in development. */
function runtimeSource(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "sandbox-runtime")
    : path.join(app.getAppPath(), "..", "..", "packages", "sandbox-runtime");
}

/** The sandbox images' tools lock, which pins the OpenCode a session runs (see local-opencode). */
function toolsLockPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "tools-lock.json")
    : path.join(
        app.getAppPath(),
        "..",
        "..",
        "packages",
        "sandbox-images",
        "locks",
        "tools",
        "package-lock.json"
      );
}

async function pinnedOpenCode(): Promise<OpenCodePackage | null> {
  try {
    return openCodePackage(JSON.parse(await readFile(toolsLockPath(), "utf8")), process.arch);
  } catch {
    return null;
  }
}

function statusText(host: LocalHost, enabled: boolean, hasToken: boolean): string {
  if (!hasToken) return "Add an access token to turn this on";
  if (!enabled) return "Off";
  switch (host.status.kind) {
    case "online":
      return "On. This Mac can run sessions";
    case "refused":
      return "The server refused the token. Check it has Sandbox access";
    case "unreachable":
      return "Can't reach the server. Retrying";
    default:
      return "Starting…";
  }
}

export function setUpLocalHost(options: {
  /** The deployment's web origin, if connected. */
  origin: () => string | undefined;
  /** Open a page of the deployment in the main window. */
  showUrl: (url: string) => void;
  onChange: () => void;
}) {
  const settingsPath = path.join(app.getPath("userData"), "local-host.json");
  const read = (): SavedSettings => {
    try {
      return JSON.parse(readFileSync(settingsPath, "utf8")) as SavedSettings;
    } catch {
      return {};
    }
  };
  const settings = read();
  const save = () => writeFileSync(settingsPath, JSON.stringify(settings), { mode: 0o600 });
  // Decrypted once and kept in memory; the file holds only the keychain-encrypted form.
  let cachedToken: string | null = null;
  const token = (): string | null =>
    settings.origin !== undefined && settings.origin === options.origin() ? cachedToken : null;
  const loadToken = async (): Promise<void> => {
    cachedToken = null;
    if (!settings.token || !(await safeStorage.isAsyncEncryptionAvailable())) return;
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(
        Buffer.from(settings.token, "base64")
      );
      cachedToken = result;
      if (shouldReEncrypt && settings.origin) await storeToken(result, settings.origin);
    } catch {
      // Unreadable (another machine's keychain): the person pastes it again.
    }
  };
  const storeToken = async (value: string, origin: string): Promise<void> => {
    settings.token = (await safeStorage.encryptStringAsync(value)).toString("base64");
    settings.origin = origin;
    cachedToken = value;
    save();
  };
  const forgetToken = (): void => {
    delete settings.token;
    delete settings.origin;
    settings.enabled = false;
    cachedToken = null;
    save();
  };

  let controlPlane: { origin: string; url: string } | undefined;
  const controlPlaneUrl = async (): Promise<string> => {
    const origin = options.origin();
    if (!origin) throw new Error("not connected to a server");
    if (controlPlane?.origin === origin) return controlPlane.url;
    const response = await fetch(`${origin}/native-auth/mobile/config`, {
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json()) as { controlPlaneUrl?: unknown };
    if (typeof body.controlPlaneUrl !== "string" || !isSafeControlPlaneUrl(body.controlPlaneUrl))
      throw new Error("server has no usable control plane URL");
    controlPlane = { origin, url: body.controlPlaneUrl.replace(/\/+$/, "") };
    return controlPlane.url;
  };

  const log = (message: string) => console.log(`[local-host] ${message}`);
  let window: BrowserWindow | null = null;
  // Not under userData: a Mac's "Application Support" has a space, which breaks the `#!` line of
  // every script the runtime's virtualenv generates, and many repositories' own build scripts.
  const dataDir = path.join(os.homedir(), ".danstack-ai");
  const sessionsDir = path.join(dataDir, "sessions");

  // The runtime is reinstalled whenever its source changes. Launches that arrive together share
  // one install.
  const runtimesDir = path.join(dataDir, "runtime");
  let installing: Promise<string> | undefined;
  const ensureRuntime = () =>
    (installing ??= Promise.all([runtimeSourceStamp(runtimeSource()), pinnedOpenCode()])
      .then(([sourceStamp, openCode]) => {
        // A new OpenCode pin installs a new runtime too.
        const stamp = createHash("sha256")
          .update(`${sourceStamp}\0${openCode?.integrity ?? ""}`)
          .digest("hex");
        return ensureRuntimeInstalled(runtimesDir, runtimeSource(), stamp, log, openCode);
      })
      .then(async (bin) => {
        // Older builds go once no session runs from them.
        await pruneRuntimes(runtimesDir, [bin, ...host.runtimesInUse]).catch(() => {});
        return bin;
      })
      .finally(() => {
        installing = undefined;
      }));

  // Read once per app run (a login shell is slow), and again when full access is turned on.
  let userEnvironment: Promise<UserEnvironment> | undefined;
  const readUser = () =>
    (userEnvironment ??= readUserEnvironment(os.homedir()).catch((error: unknown) => {
      userEnvironment = undefined;
      throw error;
    }));

  const host = new LocalHost({
    controlPlaneUrl,
    token,
    computerName:
      os
        .hostname()
        .replace(/\.local$/, "")
        .slice(0, 120) || "Mac",
    runnerVersion: app.getVersion(),
    sessionsDir,
    ensureRuntime,
    prepareFolders,
    allocatePorts,
    cleanUp: cleanUpFolders,
    listSessions: () => listSessionFolders(sessionsDir),
    removeSession: removeSessionFolders,
    start: startRuntime,
    userEnvironment: async () => (settings.fullAccess ? readUser() : null),
    fetch,
    log,
    onChange: options.onChange,
  });

  const state = (): LocalHostState => {
    const hasToken = Boolean(token());
    const enabled = Boolean(settings.enabled && hasToken);
    return {
      enabled,
      hasToken,
      fullAccess: Boolean(settings.fullAccess),
      status: enabled ? host.status.kind : "off",
      statusText: statusText(host, enabled, hasToken),
      running: host.sessionIds.length,
    };
  };

  const fromSettingsPage = (event: Electron.IpcMainInvokeEvent) =>
    event.senderFrame?.url.startsWith("file:") === true &&
    event.senderFrame.url.endsWith("/local-host.html");

  ipcMain.handle("local-host:state", (event) => (fromSettingsPage(event) ? state() : null));
  ipcMain.handle("local-host:update", async (event, patch: unknown) => {
    if (!fromSettingsPage(event) || !patch || typeof patch !== "object") return null;
    const {
      token: newToken,
      enabled,
      fullAccess,
    } = patch as { token?: unknown; enabled?: unknown; fullAccess?: unknown };
    if (typeof newToken === "string" && newToken.trim()) {
      const origin = options.origin();
      if (!origin || !(await safeStorage.isAsyncEncryptionAvailable())) return state();
      await storeToken(newToken.trim(), origin);
    }
    if (typeof enabled === "boolean") settings.enabled = enabled;
    if (typeof fullAccess === "boolean") {
      settings.fullAccess = fullAccess;
      userEnvironment = undefined;
    }
    save();
    host.setEnabled(state().enabled);
    return state();
  });
  ipcMain.handle("local-host:open-token-settings", (event) => {
    const origin = options.origin();
    if (fromSettingsPage(event) && origin) options.showUrl(`${origin}/settings?tab=access-tokens`);
  });
  // The deployment's page asks only this, to offer running a new session here.
  ipcMain.handle("desktop:local-sessions", (event) => {
    const origin = options.origin();
    const fromDeployment =
      origin !== undefined && event.senderFrame?.url.startsWith(`${origin}/`) === true;
    return { available: fromDeployment && host.status.kind === "online" && state().enabled };
  });

  // Sessions keep running while the app is closed: pick them back up first.
  void findRunningSessions(sessionsDir, log)
    .then((found) =>
      host.adopt(found.map((session) => ({ ...session, runtime: adoptRuntime(session.pid) })))
    )
    .catch((error: unknown) => log(`could not pick up running sessions: ${String(error)}`))
    .then(loadToken)
    .then(() => {
      if (state().enabled) host.setEnabled(true);
    });

  return {
    host,
    state,
    /** The deployment changed: forget its control plane and check in against the new one. */
    reconnect() {
      controlPlane = undefined;
      // The token belongs to the old deployment: forget it rather than send it to the new one.
      if (settings.origin !== options.origin()) forgetToken();
      host.setEnabled(state().enabled);
    },
    openSettings() {
      if (window) {
        window.show();
        window.focus();
        return;
      }
      window = new BrowserWindow({
        width: 520,
        height: 640,
        resizable: false,
        title: "Sessions on This Mac",
        backgroundColor: WINDOW_BACKGROUND,
        webPreferences: {
          preload: path.join(__dirname, "preload.js"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      void window.loadFile(path.join(__dirname, "local-host.html"));
      window.on("closed", () => {
        window = null;
      });
    },
    shutdown: () => host.shutdown(),
    detach: () => host.detach(),
  };
}
