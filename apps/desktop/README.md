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
in the window so the session cookie lands in the app. Connecting a personal MCP account (Settings →
MCP connections) opens the service's sign-in in a window of the app for the same reason: the
connection only completes for the sign-in that started it, so it can't finish in your default
browser.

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
- stops the runtime when the session stops or at the end of its lifetime, then deletes its secrets
  and home folders. Its checkout and state stay: when the session starts here again, for a new
  message after it stopped, the runtime boots as a restore, keeping the checkout as the agent left
  it and resuming the agent's conversation if its history is still there (with full access, it is in
  your `~/.claude`).

Quitting or restarting the app doesn't stop sessions: each runtime runs in its own process and talks
to the control plane directly. The app records each one in the session's `runtime.json` and picks it
back up on its next start, including its time limit. Each build of the runtime gets its own
virtualenv under `~/.danstack-ai/runtime/`, so an app update never replaces the one a running
session uses; older ones are removed once no session runs from them.

A session here can start child sessions, which run here too. At most eight sessions run at once; one
more waits a few minutes for another to stop. Agents run as your user account: see the caveats in
docs/LOCAL_SANDBOXES.md.

### Full access

With **Full access** on (in the same window), a session's agent runs as your own Claude Code, the
way it would in your terminal:

- your installed `claude`, signed in with your own Claude login (no API key or connected account
  from the server is passed to it);
- your home folder, so `~/.claude` (memory, skills, settings, `CLAUDE.md`), `~/.gitconfig` and your
  tools' logins (`gh`, `eas`, and so on) apply;
- your login shell's PATH, read once per app run from `$SHELL -l -i`;
- every tool without per-call prompts, including your own MCP servers and skills;
- no time limit: it runs until stopped.

The runtime itself still keeps its own files in the session's folders, so it never writes to your
home folder; only the agent process gets your environment, plus `USER`, `LOGNAME`, `SHELL`, `TMPDIR`
and `LANG` (Claude Code finds its Keychain login by your account name). It applies to the Claude
harness. Only you can start or prompt a session on your Mac, but with full access its agent can do
anything you can, so leave it off if others can start sessions as you.

Settings live in the `Agents` folder under the OS app-data directory (for example
`~/Library/Application Support/Agents` on macOS), the app's name before it became Danstack AI, so
existing installs keep their saved server and sign-in.

## Command line

The app includes `danstack`, a command for starting and steering sessions from a terminal, or from
an agent working on this computer. Sessions it starts are ordinary sessions, so the web app, this
app and the phone show them too.

Install it from **File → Install Command Line Tool…**. It goes in `~/.local/bin` and runs with the
app's own Node, so nothing else needs installing. Moving the app updates it on the next launch.

```bash
danstack login                      # signs in through your browser (uses this app's server)
danstack login --remote             # or approve on your phone, then: danstack login --code <code>
danstack new --repo owner/name -m "Fix the flaky login test" --wait
danstack new --repo owner/name --local -f brief.md   # run on this computer
danstack automations create --webhook --name "Triage" --repo owner/name -f triage.md   # prints its URL and key
danstack list
danstack show <id>                  # status and transcript
danstack send <id> -m "Also update the docs" --wait
danstack archive <id> --force       # and its child sessions, even ones still running
danstack help
```

Changing settings takes a separate admin sign-in, which lasts a day and leaves the everyday one
alone:

```bash
danstack login --admin              # or --admin --remote to approve on your phone
danstack settings sandbox           # what each cloud sandbox reserves
danstack settings sandbox --cpu 1 --memory 2048   # "default" clears a value
```

Browser sign-in uses the deployment's OAuth server with a loopback redirect. A workspace Owner first
adds `https://<your web domain>/native-auth/cli/client.json` to the allowed apps in **Settings →
Access tokens**. Without that, use `danstack login --with-token` and paste a token on stdin. The
sign-in is saved in `~/.danstack-ai/cli/credentials.json`, and the admin one in
`admin-credentials.json` beside it, both readable only by you. `--json` prints machine-readable
output, and exit codes are listed in `danstack help`.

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
npm run install:mac     # build, quit the running app, install to /Applications, reopen
npm run package:win
npm run package:linux
```

Builds are unsigned. Sign and notarize the macOS build before giving it to anyone else.
