import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  session as electronSession,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createClaudeUsageReader, readClaudeCodeCredentials } from "./claude-usage";
import { CLI_COMMAND_NAME, installCli } from "./cli-install";
import { setUpLocalHost } from "./local-host-app";
import {
  displayTitle,
  finishedSince,
  isWorking,
  normalizeOrigin,
  parseSessionList,
  returnsToApp,
  staysInApp,
  statusMap,
  type SessionSummary,
  type SessionTransition,
} from "./sessions";
import { WINDOW_BACKGROUND, windowChromeCss, windowChromeOptions } from "./window-chrome";

/** How often the app checks for sessions that finished, while signed in. */
const SESSION_POLL_INTERVAL_MS = 15_000;
/** How long one session-list request may take. */
const SESSION_POLL_TIMEOUT_MS = 10_000;
/** Toggles the main window from anywhere. */
const TOGGLE_SHORTCUT = "CommandOrControl+Shift+A";

interface Config {
  origin?: string;
  bounds?: { x?: number; y?: number; width: number; height: number };
}

/**
 * The app was called "Agents" before it was renamed, and Electron names the userData folder after
 * the product. Keep using that folder so existing installs keep their saved server and sign-in.
 * Runs before anything reads userData, including requestSingleInstanceLock. An explicit
 * --user-data-dir still wins.
 */
const LEGACY_USER_DATA_FOLDER_NAME = "Agents";
if (!app.commandLine.hasSwitch("user-data-dir")) {
  app.setPath("userData", path.join(app.getPath("appData"), LEGACY_USER_DATA_FOLDER_NAME));
}

const configPath = () => path.join(app.getPath("userData"), "config.json");

function readConfig(): Config {
  try {
    return JSON.parse(readFileSync(configPath(), "utf8")) as Config;
  } catch {
    return {};
  }
}

function writeConfig(config: Config): void {
  writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

let config: Config = {};
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let pollTimer: NodeJS.Timeout | undefined;
let previousStatuses: Map<string, string> | null = null;
let sessions: SessionSummary[] = [];
let quitting = false;
let localHost: ReturnType<typeof setUpLocalHost> | undefined;

function assetPath(name: string): string {
  return path.join(__dirname, "..", "assets", name);
}

function sessionUrl(sessionId: string): string {
  return `${config.origin}/session/${encodeURIComponent(sessionId)}`;
}

function showWindow(url?: string): void {
  if (!mainWindow) createMainWindow();
  if (!mainWindow) return;
  if (url) void mainWindow.loadURL(url);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

let authorizationWindow: BrowserWindow | null = null;

/**
 * Runs an OAuth authorization that redirects back to the deployment (connecting an MCP account) in
 * a window of its own, sharing the app's cookies, wherever the provider's sign-in pages lead. When
 * it comes back to the deployment, the main window loads that callback and this window closes, so
 * the callback runs once, in the sign-in that started it.
 */
function openAuthorizationWindow(url: string): void {
  authorizationWindow?.close();
  const window = new BrowserWindow({
    width: 560,
    height: 760,
    parent: mainWindow ?? undefined,
    title: app.getName(),
    backgroundColor: WINDOW_BACKGROUND,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  authorizationWindow = window;
  window.on("closed", () => {
    if (authorizationWindow === window) authorizationWindow = null;
  });
  const handBack = (event: { preventDefault(): void }, target: string) => {
    if (!config.origin || new URL(target).origin !== config.origin) return;
    event.preventDefault();
    showWindow(target);
    window.close();
  };
  window.webContents.on("will-navigate", (event, target) => handBack(event, target));
  window.webContents.on("will-redirect", (event, target) => handBack(event, target));
  // Sign-in pages that open a popup carry on in this window instead.
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target)) void window.loadURL(target);
    return { action: "deny" };
  });
  void window.loadURL(url);
}

function createMainWindow(): void {
  const bounds = config.bounds ?? { width: 1280, height: 860 };
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 720,
    minHeight: 520,
    title: app.getName(),
    backgroundColor: WINDOW_BACKGROUND,
    ...windowChromeOptions(process.platform),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  if (config.origin) void mainWindow.loadURL(config.origin);
  else void mainWindow.loadFile(path.join(__dirname, "setup.html"));

  const chromeCss = windowChromeCss(process.platform);
  if (chromeCss) {
    // Each page load starts without it, so add it on every load.
    mainWindow.webContents.on("dom-ready", () => {
      void mainWindow?.webContents.insertCSS(chromeCss);
    });
  }

  const origin = () => config.origin ?? "";
  // Links that leave the deployment (docs, pull requests, the repo) open in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (origin() && new URL(url).origin === origin()) {
      void mainWindow?.loadURL(url);
    } else if (/^https?:/.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!origin() || url.startsWith("file:")) return;
    if (staysInApp(url, origin())) return;
    event.preventDefault();
    if (returnsToApp(url, origin())) openAuthorizationWindow(url);
    else void shell.openExternal(url);
  });

  const saveBounds = () => {
    if (!mainWindow || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
    config.bounds = mainWindow.getBounds();
    writeConfig(config);
  };
  mainWindow.on("resized", saveBounds);
  mainWindow.on("moved", saveBounds);

  // Closing the window keeps the app (and its notifications) running on macOS, like Mail or Slack.
  mainWindow.on("close", (event) => {
    if (process.platform === "darwin" && !quitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

async function pollSessions(): Promise<void> {
  if (!config.origin) return;
  try {
    const response = await electronSession.defaultSession.fetch(
      `${config.origin}/api/sessions?limit=50`,
      {
        headers: { Accept: "application/json" },
        // Chromium would otherwise answer repeat polls from its HTTP cache and miss status changes.
        cache: "no-store",
        signal: AbortSignal.timeout(SESSION_POLL_TIMEOUT_MS),
      }
    );
    // Signed out (401) or the deployment is unreachable: keep the last list, try again later.
    if (!response.ok) return;
    const current = parseSessionList(await response.json());
    if (!app.isPackaged && process.env.DESKTOP_SMOKE_CAPTURE) {
      console.log(`smoke: poll ${current.map((item) => item.status).join(",")}`);
    }
    notifyTransitions(finishedSince(previousStatuses, current));
    previousStatuses = statusMap(current);
    sessions = current;
    updateIndicators();
  } catch {
    // Offline or timed out; the next poll retries.
  }
}

/** More finishes than this in one poll (say, after the Mac wakes) become one summary notice. */
const MAX_SEPARATE_NOTICES = 3;
/** The notice shown for each session, so a newer one replaces it instead of stacking. */
const notices = new Map<string, Notification>();

function notifyTransitions(transitions: SessionTransition[]): void {
  if (transitions.length <= MAX_SEPARATE_NOTICES) {
    for (const { session, kind } of transitions) notify(session, kind);
    return;
  }
  if (!Notification.isSupported()) return;
  const failed = transitions.filter((t) => t.kind === "failed").length;
  const summary = new Notification({
    title: `${transitions.length} agents finished`,
    body: failed ? `${failed} failed` : "All completed",
  });
  summary.on("click", () => showWindow(config.origin));
  summary.show();
}

function notify(session: SessionSummary, kind: "completed" | "failed"): void {
  if (!app.isPackaged && process.env.DESKTOP_SMOKE_CAPTURE) {
    console.log(`smoke: notify ${kind} ${session.id} supported=${Notification.isSupported()}`);
  }
  if (!Notification.isSupported()) return;
  const repo =
    session.repoOwner && session.repoName ? `${session.repoOwner}/${session.repoName}` : undefined;
  const notification = new Notification({
    title: kind === "completed" ? "Agent finished" : "Agent failed",
    subtitle: repo,
    body: displayTitle(session),
    silent: false,
  });
  notification.on("click", () => showWindow(sessionUrl(session.id)));
  notices.get(session.id)?.close();
  notices.set(session.id, notification);
  notification.on("close", () => {
    if (notices.get(session.id) === notification) notices.delete(session.id);
  });
  notification.show();
}

function updateIndicators(): void {
  const working = sessions.filter((item) => isWorking(item) && !item.parentSessionId);
  if (process.platform === "darwin") {
    app.dock?.setBadge(working.length ? String(working.length) : "");
  } else {
    app.setBadgeCount(working.length);
  }
  if (tray) {
    tray.setTitle(working.length ? ` ${working.length}` : "");
    tray.setToolTip(
      working.length
        ? `${working.length} agent${working.length === 1 ? "" : "s"} working`
        : app.getName()
    );
    tray.setContextMenu(buildTrayMenu(working));
  }
}

function buildTrayMenu(working: SessionSummary[]): Menu {
  const recent = sessions
    .filter((item) => !isWorking(item) && !item.parentSessionId && item.status !== "archived")
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  const sessionItem = (item: SessionSummary): MenuItemConstructorOptions => ({
    label: displayTitle(item).slice(0, 60),
    click: () => showWindow(sessionUrl(item.id)),
  });
  const template: MenuItemConstructorOptions[] = [
    { label: working.length ? "Working" : "No agents working", enabled: false },
    ...working.map(sessionItem),
    ...(recent.length
      ? [
          { type: "separator" as const },
          { label: "Recent", enabled: false },
          ...recent.map(sessionItem),
        ]
      : []),
    { type: "separator" },
    {
      label: "New session",
      enabled: Boolean(config.origin),
      click: () => showWindow(config.origin),
    },
    { label: `Open ${app.getName()}`, accelerator: TOGGLE_SHORTCUT, click: () => showWindow() },
    { type: "separator" },
    {
      label: localHost?.state().enabled
        ? `Sessions on This Mac: On${localHost.host.sessionIds.length ? ` (${localHost.host.sessionIds.length} running)` : ""}`
        : "Sessions on This Mac…",
      click: () => localHost?.openSettings(),
    },
    { label: "Change server…", click: changeServer },
    { label: "Quit", role: "quit" },
  ];
  return Menu.buildFromTemplate(template);
}

function changeServer(): void {
  config.origin = undefined;
  writeConfig(config);
  previousStatuses = null;
  sessions = [];
  localHost?.reconnect();
  updateIndicators();
  showWindow();
  void mainWindow?.loadFile(path.join(__dirname, "setup.html"));
}

/** The bundled CLI's entry, inside the app (and its asar archive when packaged). */
function cliScriptPath(): string {
  return path.join(app.getAppPath(), "dist", "cli", "main.js");
}

function installCommandLineTool(): void {
  const result = installCli(process.execPath, cliScriptPath());
  if (!result) return;
  if (result.kind === "occupied") {
    void dialog.showMessageBox({
      type: "warning",
      message: `Another program is already installed as ${result.path}`,
      detail: "Remove it, then install the command line tool again.",
    });
    return;
  }
  void dialog.showMessageBox({
    message: `Installed the \`${CLI_COMMAND_NAME}\` command`,
    detail: [
      `It's at ${result.path}.`,
      result.onPath
        ? ""
        : `Add ${path.dirname(result.path)} to your PATH if your shell can't find it.`,
      `Then run \`${CLI_COMMAND_NAME} login\` and \`${CLI_COMMAND_NAME} help\`.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
}

function buildAppMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Session",
          accelerator: "CommandOrControl+N",
          click: () => config.origin && showWindow(config.origin),
        },
        { label: "Change Server…", click: changeServer },
        { label: "Sessions on This Mac…", click: () => localHost?.openSettings() },
        ...(process.platform === "win32"
          ? []
          : [{ label: "Install Command Line Tool…", click: installCommandLineTool }]),
        { type: "separator" },
        process.platform === "darwin" ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        {
          label: "Back",
          accelerator: "CommandOrControl+[",
          click: () => mainWindow?.webContents.navigationHistory.goBack(),
        },
        {
          label: "Forward",
          accelerator: "CommandOrControl+]",
          click: () => mainWindow?.webContents.navigationHistory.goForward(),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray(): void {
  const icon = nativeImage.createFromPath(assetPath("trayTemplate.png"));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip(app.getName());
  tray.on("click", () => tray?.popUpContextMenu());
  updateIndicators();
}

function startPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  void pollSessions();
  // DESKTOP_SMOKE_POLL_MS shortens the interval for scripted checks of an unpackaged build.
  const smokeInterval = Number(process.env.DESKTOP_SMOKE_POLL_MS);
  const interval = !app.isPackaged && smokeInterval > 0 ? smokeInterval : SESSION_POLL_INTERVAL_MS;
  pollTimer = setInterval(() => void pollSessions(), interval);
}

const readClaudeUsage = createClaudeUsageReader({
  readCredentials: readClaudeCodeCredentials,
  fetchImpl: fetch,
  now: () => Date.now(),
});

// The deployment's page may ask for this computer's Claude usage: numbers only, never the token.
ipcMain.handle("desktop:claude-usage", (event) => {
  const origin = config.origin;
  const fromDeployment =
    origin !== undefined && event.senderFrame?.url.startsWith(`${origin}/`) === true;
  if (!fromDeployment) return null;
  return readClaudeUsage();
});

ipcMain.handle("desktop:connect", async (event, input: unknown) => {
  // Only the bundled setup page may change the server; the deployment (or a sign-in provider)
  // loaded in the same window must not be able to repoint the app.
  if (!event.senderFrame?.url.startsWith("file:")) return { ok: false, error: "Not allowed." };
  if (typeof input !== "string" || !input.trim())
    return { ok: false, error: "Enter a server address." };
  let origin: string;
  try {
    origin = normalizeOrigin(input);
  } catch {
    return { ok: false, error: "That doesn't look like a server address." };
  }
  try {
    const response = await fetch(`${origin}/login`, {
      signal: AbortSignal.timeout(SESSION_POLL_TIMEOUT_MS),
    });
    if (response.status >= 500)
      return { ok: false, error: `The server answered ${response.status}.` };
  } catch {
    return { ok: false, error: `Couldn't reach ${new URL(origin).host}.` };
  }
  config.origin = origin;
  writeConfig(config);
  previousStatuses = null;
  localHost?.reconnect();
  void mainWindow?.loadURL(origin);
  startPolling();
  return { ok: true };
});

/**
 * Development only (never in a packaged app): open DESKTOP_SMOKE_START_URL if set. With
 * DESKTOP_SMOKE_CAPTURE also set, wait for the page to settle, save the window there as a PNG,
 * and quit. Lets a script check the real window without driving the UI.
 */
function runSmokeCapture(): void {
  if (app.isPackaged || !mainWindow) return;
  const window = mainWindow;
  const startUrl = process.env.DESKTOP_SMOKE_START_URL;
  if (startUrl) void window.loadURL(startUrl);
  const capturePath = process.env.DESKTOP_SMOKE_CAPTURE;
  if (!capturePath) return;
  setTimeout(
    async () => {
      await pollSessions();
      const image = await window.webContents.capturePage();
      writeFileSync(capturePath, image.toPNG());
      console.log(`smoke: captured ${window.webContents.getURL()} sessions=${sessions.length}`);
      quitting = true;
      app.quit();
    },
    Number(process.env.DESKTOP_SMOKE_DELAY_MS ?? 6000)
  );
}

// Development only: DESKTOP_DEV_USER_DATA gives a run its own profile (connection, cookies and
// single-instance lock), so trying a local preview never touches the installed app's.
if (!app.isPackaged && process.env.DESKTOP_DEV_USER_DATA) {
  app.setPath("userData", process.env.DESKTOP_DEV_USER_DATA);
}

// One instance: a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  app.setName("Danstack AI");

  void app.whenReady().then(() => {
    config = readConfig();
    // Keep an installed `danstack` pointing at this copy of the app, which may have moved.
    if (process.platform !== "win32") {
      try {
        installCli(process.execPath, cliScriptPath(), { refreshOnly: true });
      } catch (error) {
        console.warn("Could not refresh the danstack command", error);
      }
    }
    localHost = setUpLocalHost({
      origin: () => config.origin,
      showUrl: (url) => showWindow(url),
      onChange: () => updateIndicators(),
    });
    buildAppMenu();
    createMainWindow();
    createTray();
    globalShortcut.register(TOGGLE_SHORTCUT, () => {
      if (mainWindow?.isVisible() && mainWindow.isFocused()) mainWindow.hide();
      else showWindow();
    });
    startPolling();
    runSmokeCapture();
  });

  app.on("activate", () => showWindow());
  app.on("before-quit", (event) => {
    quitting = true;
    // Sessions running here keep running; the next launch picks them back up.
    if (localHost) {
      event.preventDefault();
      const host = localHost;
      localHost = undefined;
      void host.detach().finally(() => app.quit());
    }
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
