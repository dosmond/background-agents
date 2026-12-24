# Sessions on your own computer

A session can run its sandbox on its owner's computer instead of the deployment's sandbox provider.
It is otherwise an ordinary session: it shows up on the web, the phone and the desktop app, and
prompts, events and changes flow through the control plane as usual. Only where the agent runs
differs.

## How it works

1. **Choosing it.** `POST /sessions` accepts `sandboxBackend: "local"` (default `"cloud"`). The
   session's Durable Object records it in `session.sandbox_backend`; it never changes afterward.
2. **Who may.** The caller needs `sessions.local_start` or `sessions.sandbox_access`. Only sessions
   a person starts themselves qualify (not automations or bots), and the
   [child sessions](#child-sessions) those spawn; the session must have an owner, and the agent must
   be Claude or OpenCode. See `packages/control-plane/src/sandbox/local/admission.ts`. A client can
   ask whether the computer is ready with `GET /local-host/status`.
3. **Launching.** When the session needs a sandbox, `LocalSandboxProvider` checks that the owner's
   computer checked in within `LOCAL_HOST_ONLINE_WINDOW_MS`. If it did not, the launch fails at once
   with a message asking the owner to open the desktop app. Otherwise it stores the sandbox
   environment behind a single-use bootstrap token and queues a launch request in D1
   (`local_sandbox_commands`) for that owner.
4. **Collecting.** The desktop app calls `POST /local-host/check-in` every few seconds with the
   owner's personal access token, which needs `sessions.sandbox_access`: a check-in receives the
   session's environment, so the phone and command-line sign-ins are not given it. Each call marks
   the computer online (`local_sandbox_hosts`) and atomically takes the owner's queued requests,
   oldest first. A request is delivered at most once and expires after `LOCAL_COMMAND_TTL_MS`.
5. **Running.** For a launch, the desktop app redeems the bootstrap token at
   `POST /sessions/:id/sandbox-bootstrap` and starts the sandbox runtime with that environment plus
   `OPENINSPECT_LOCAL_SANDBOX=true`, `OPENINSPECT_WORKSPACE_DIR` and `OPENINSPECT_SECRETS_DIR`
   pointing at folders it owns for that session, and its own `HOME`. The runtime then connects to
   the control plane exactly as in the cloud. A stop request ends the runtime.
6. **Cleaning up.** When a runtime exits, its secrets and home folder go at once; the checkout and
   agent state stay, so a relaunch picks up where the session left off. Every
   `CLOSED_SESSIONS_SWEEP_INTERVAL_MS` the desktop app sends the ids of the session folders it keeps
   (except running ones) to `POST /local-host/closed-sessions`, and removes the folders of those the
   control plane reports archived or cancelled. Archiving a session that is running here queues a
   stop for it; archiving one that is not sends the computer nothing, so this sweep is what frees
   its disk space, including for sessions archived while the app was closed. Sessions that are
   missing or another person's are never reported, so their folders stay.

## Child sessions

A session on your computer can work as an orchestrator: the child sessions its agent spawns run on
the same computer, each in its own checkout, and report back to it. Only the session's own agent can
start them (`localChildRefusal`); a request from anyone else is refused.

The desktop app runs at most `MAX_LOCAL_SESSIONS` sessions at once, the orchestrator included. A
launch over that waits up to `LAUNCH_SLOT_WAIT_MS` for another session to stop, which finished
children do on their own shortly after they go idle, and then fails.

Archiving the orchestrator archives its children and stops their agents. Their checkouts go at the
next sweep, so push work worth keeping first.

## What differs from a cloud sandbox

- **No snapshots or restore.** A stopped local session relaunches in the checkout it left on the
  computer; once the session is archived that checkout is removed, so unarchiving it starts again
  from a fresh checkout.
- **No editor, web terminal or browser desktop.** These would listen on the computer's network,
  outside any sandbox boundary; the owner has their own.
- **No isolation from the computer.** The agent runs as the owner's user account. It cannot see the
  owner's home folder through `HOME`, but nothing stops a process from reading other files the
  account can read. Use it only on repositories and prompts you trust.
- **Only the owner can prompt it.** Because the agent acts as the owner on their computer, the
  session's Durable Object refuses prompts from anyone else (`LOCAL_SESSION_OWNER_ONLY`), whatever
  the session's visibility. A local session also starts private unless its creator picks otherwise.
- **Contained to the session's folders.** The runtime's handoff files live in the session's state
  folder rather than `/tmp`, OpenCode listens only on `127.0.0.1` at a port chosen per session, and
  git ignores the computer's system config so the session's token never reaches the login Keychain.
  If the app is killed, it stops runtimes it left behind and removes their secrets on next start.
- **The access token is tied to one deployment.** Changing the desktop app's server forgets it, and
  it is only ever sent over https (or to this computer).

## Deploying

Apply D1 migration `0116_local_sandbox_hosts.sql`. There is no setting to turn on: the feature is
gated by the permissions above and by the owner running the desktop app.
