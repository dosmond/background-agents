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

The page gets one preload bridge. Only the bundled screens may call `desktop.connect` and
`desktop.localHost`; the deployment's page may call only `desktop.localSessions`, which says whether
this computer can run a new session.

## Sessions on this computer

**Sessions on This Mac…** (File menu or tray) lets the app run sessions' agents here instead of in
the cloud; [docs/LOCAL_SANDBOXES.md](../../docs/LOCAL_SANDBOXES.md) has the protocol. Paste an
access token that has only the **Sandbox access** permission (the app stores it encrypted with the
keychain) and turn it on. The new-session composer then offers **Cloud / This computer**, in this
app only. Sessions started here still show up on the web and phone like any other.

While it is on, the app checks in with the control plane every few seconds. For each launch it:

- installs the sandbox runtime (`packages/sandbox-runtime`, bundled in the app) into a private
  virtualenv in `~/.danstack-ai/runtime`, again whenever the bundled runtime changes. It needs
  Python 3.12 or newer (`brew install python`), plus `git`;
- gives the session its own folders under `~/.danstack-ai/sessions/<session id>/` (workspace, home,
  bin, state, secrets) and starts the runtime there, logging to `runtime.log`. Everything lives
  under `~/.danstack-ai` because a Mac's "Application Support" path has a space, which breaks
  scripts' `#!` lines and many repositories' build scripts;
- stops the runtime when the session stops, at the end of its lifetime, or when the app quits, then
  deletes its secrets and home folders.

At most four sessions run at once. Agents run as your user account: see the caveats in
docs/LOCAL_SANDBOXES.md.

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
`DESKTOP_DEV_USER_DATA=<dir>` to keep it away from your real profile). Without
`DESKTOP_SMOKE_CAPTURE`, `DESKTOP_SMOKE_START_URL` just opens that page, so
`DESKTOP_DEV_USER_DATA=/tmp/p DESKTOP_SMOKE_START_URL=<sign-in link> npx electron .` runs the app
signed in to a local preview.

## Packaging

```bash
npm run package:mac     # dmg and zip in release/
npm run package:win
npm run package:linux
```

Builds are unsigned. Sign and notarize the macOS build before giving it to anyone else.
