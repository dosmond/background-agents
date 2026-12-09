# Desktop app

A macOS, Windows and Linux app for Danstack AI, built with Electron. It runs your deployment's web
app in its own window and adds what a browser tab can't:

- **Notifications** when an agent finishes or fails; click one to open the session.
- **Menu bar / tray list** of sessions that are working, plus recent ones, with the working count
  next to the icon.
- **Dock badge** (taskbar count on Windows/Linux) with the number of agents working.
- **Global shortcut** `Cmd/Ctrl+Shift+A` to show or hide the window from anywhere.
- **Keeps running** after you close the window on macOS, so notifications keep arriving.
- Links that leave the deployment (pull requests, docs) open in your default browser.

## How it works

On first launch it asks for your deployment's web address and remembers it (File → Change Server… to
switch). You sign in inside the window exactly as on the web; GitHub and Google sign-in pages stay
in the window so the session cookie lands in the app.

The main process polls the web app's own `GET /api/sessions` every 15 seconds with that cookie, so
there is no separate token. It notifies only for sessions it saw working that are now completed or
failed, and never for child sessions.

The page gets one preload bridge, `desktop.connect`, which only the bundled setup screen may call.

Settings live in the `Agents` folder under the OS app-data directory (for example
`~/Library/Application Support/Agents` on macOS), the app's name before it became Danstack AI, so
existing installs keep their saved server and sign-in.

## Development

This app is not part of the root npm workspaces and has its own lockfile.

```bash
cd apps/desktop
npm install
npm start          # builds, then launches Electron
npm run typecheck
npm test
```

For a scripted check, an unpackaged build saves the window to a PNG and quits when
`DESKTOP_SMOKE_CAPTURE=/path/out.png` is set (optionally with `DESKTOP_SMOKE_START_URL`, e.g. a
sign-in link from the
[authenticated local preview](../../docs/verification/authenticated-preview.md), and
`--user-data-dir=<dir>` to keep it away from your real profile).

## Packaging

```bash
npm run package:mac     # dmg and zip in release/
npm run package:win
npm run package:linux
```

Builds are unsigned. Sign and notarize the macOS build before giving it to anyone else.
