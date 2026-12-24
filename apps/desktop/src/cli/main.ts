#!/usr/bin/env node
/**
 * `danstack`: start, follow and steer Danstack AI sessions from a terminal. Sessions it starts are
 * ordinary sessions, so the web app, the desktop app and the phone show them too. Installed by the
 * desktop app (Danstack AI menu → Install Command Line Tool), which runs it with its own Node.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { defaultHarness, parseRepo } from "./args";
import { ApiError, createApi, type Api, type SessionStatus } from "./api";
import {
  automationUrl,
  createAutomationInput,
  formatAutomation,
  formatAutomationList,
} from "./automations";
import {
  adminCredentialsPath,
  deleteCredentials,
  desktopAppOrigin,
  normalizeOrigin,
  pendingLoginPath,
  readAdminCredentials,
  readCredentials,
  writeCredentials,
  type Credentials,
} from "./config";
import { finishRemoteLogin, loginWithBrowser, loginWithToken, startRemoteLogin } from "./login";
import {
  buildTranscript,
  formatSessionList,
  formatTranscript,
  isBusy,
  lastReply,
  sessionUrl,
} from "./transcript";
import {
  formatResources,
  parseResourceValue,
  RESOURCE_FLAGS,
  withResources,
  type ResourceFlag,
} from "./settings";

/** How often `--wait` checks the session. */
const WAIT_POLL_INTERVAL_MS = 3_000;
/** How long `--wait` waits by default before giving up (the session keeps running). */
const DEFAULT_WAIT_TIMEOUT_MS = 60 * 60_000;

const HELP = `danstack — start and steer Danstack AI sessions from the terminal

Usage:
  danstack login [--server <url>] [--with-token]   Sign in (browser, or a token on stdin)
  danstack login --remote [--server <url>]         Sign in by approving on another device;
  danstack login --code <code>                       then finish with the code it shows
  danstack login --admin [--remote]                Admin sign-in for changing settings; lasts
                                                     a day, and keeps your everyday sign-in
  danstack logout                                  Forget the saved sign-in
  danstack whoami                                  Show the server you're signed in to
  danstack repos                                   List repositories sessions can use
  danstack list [--status <s>] [--limit <n>]       List recent sessions
  danstack new [--repo <owner/name>] [--local] [-m <text> | -f <file> | stdin]
               [--branch <b>] [--model <m>] [--harness <h>]
               [--title <t>] [--wait]              Start a session
  danstack send <id> [-m <text> | -f <file> | stdin] [--wait]
                                                   Send a message to a session
  danstack show <id>                               Status and transcript
  danstack wait <id> [--timeout <minutes>]         Wait until the agent finishes, print its reply
  danstack stop <id>                               Stop the agent's current work
  danstack archive <id> [--force]                  Archive a session and its child sessions
  danstack open <id>                               Open the session in the browser
  danstack automations [list]                      List automations
  danstack automations show <id>                   An automation's schedule and instructions
  danstack automations create --name <n> (--cron "<expr>" | --at <time> | --webhook)
               [--tz <zone>] [--repo <owner/name>] [--branch <b>] [--model <m>]
               [--harness <h>] [-m <text> | -f <file> | stdin]
                                                   Create an automation; -m/-f/stdin are its
                                                   instructions. --tz defaults to this computer's
                                                   time zone. --webhook prints the URL to POST to
                                                   and its API key, which is shown only once
  danstack automations run <id>                    Run an automation now
  danstack settings sandbox [--cpu <cores>] [--memory <MiB>]
               [--cpu-limit <cores>] [--memory-limit <MiB>]
                                                   Show or change what each cloud sandbox
                                                   reserves ("default" clears a value)

Options:
  --json      Print machine-readable JSON (list, show, new, send, wait, repos, automations)
  --harness   claude (default), opencode or codex
  --local     Run the session on this computer (needs the desktop app with local sessions on)

Exit codes: 0 ok, 1 error, 2 usage, 3 not signed in, 4 the session failed, 5 wait timed out.`;

class UsageError extends Error {}
class ExitError extends Error {
  constructor(
    message: string,
    readonly code: number
  ) {
    super(message);
  }
}

const out = (text: string) => process.stdout.write(`${text}\n`);
const err = (text: string) => process.stderr.write(`${text}\n`);
const printJson = (value: unknown) => out(JSON.stringify(value, null, 2));

function requireCredentials(): Credentials {
  const credentials = readCredentials();
  if (!credentials) throw new ExitError("Not signed in. Run `danstack login` first.", 3);
  return credentials;
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** The message from -m, -f, or piped stdin, in that order. */
async function messageFrom(values: { message?: string; file?: string }): Promise<string> {
  if (values.message !== undefined) return values.message;
  if (values.file !== undefined) {
    return values.file === "-" ? readStdin() : readFileSync(values.file, "utf8");
  }
  return readStdin();
}

function repoOrUsage(value: string) {
  try {
    return parseRepo(value);
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wait until the agent is idle. After a message was just sent, the session may not report work
 * yet, so it must first be seen busy, or show events newer than `afterSequence`.
 */
async function waitForIdle(
  api: Api,
  sessionId: string,
  options: { timeoutMs: number; afterSequence?: number }
) {
  const deadline = Date.now() + options.timeoutMs;
  let started = options.afterSequence === undefined;
  for (;;) {
    const snapshot = await api.getSession(sessionId);
    const newest = Math.max(-1, ...snapshot.timeline.events.map((e) => e.timelineSequence));
    if (
      isBusy(snapshot) ||
      (options.afterSequence !== undefined && newest > options.afterSequence)
    ) {
      started = true;
    }
    const ended = snapshot.session.status === "failed" || snapshot.session.status === "cancelled";
    if ((started && !isBusy(snapshot)) || ended) return snapshot;
    if (Date.now() >= deadline) {
      throw new ExitError(
        `Still working after ${Math.round(options.timeoutMs / 60_000)} minutes; the session keeps running. Check later with \`danstack wait ${sessionId}\`.`,
        5
      );
    }
    await sleep(WAIT_POLL_INTERVAL_MS);
  }
}

function reportFinished(snapshot: Awaited<ReturnType<Api["getSession"]>>, json: boolean): void {
  const items = buildTranscript(snapshot.timeline.events);
  const reply = lastReply(items);
  const failed = snapshot.session.status === "failed";
  if (json) {
    printJson({ sessionId: snapshot.session.id, status: snapshot.session.status, reply });
  } else {
    out(reply ?? "(The agent finished without a reply.)");
  }
  if (failed) throw new ExitError(snapshot.spawnError ?? "The session failed.", 4);
}

/** Check a new sign-in works, then keep it: the admin one apart from the everyday one. */
async function saveSignIn(credentials: Credentials): Promise<void> {
  if (credentials.admin) {
    await createApi(credentials).getIntegrationSettings("sandbox");
    writeCredentials(credentials, adminCredentialsPath());
    const until = credentials.expiresAt
      ? ` until ${new Date(credentials.expiresAt).toLocaleString()}`
      : "";
    out(
      `Admin sign-in to ${credentials.appName} saved${until}. Your everyday sign-in is unchanged.`
    );
    return;
  }
  await createApi(credentials).listSessions({ limit: 1 });
  writeCredentials(credentials);
  out(`Signed in to ${credentials.appName} at ${credentials.webOrigin}.`);
}

const ADMIN_SIGN_IN_HINT =
  "Changing settings needs an admin sign-in, which lasts a day: run `danstack login --admin`, or `danstack login --admin --remote` to approve it on another device.";

async function settingsCommand(
  positionals: string[],
  values: Partial<Record<ResourceFlag, string>>,
  json: boolean
): Promise<void> {
  const [integration] = positionals;
  if (integration !== "sandbox") {
    throw new UsageError("Usage: danstack settings sandbox [--cpu <cores>] [--memory <MiB>] ...");
  }
  const changes: Partial<Record<ResourceFlag, number | null>> = {};
  for (const flag of Object.keys(RESOURCE_FLAGS) as ResourceFlag[]) {
    const raw = values[flag];
    if (raw === undefined) continue;
    try {
      changes[flag] = parseResourceValue(flag, raw);
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
  }
  const changing = Object.keys(changes).length > 0;
  const admin = readAdminCredentials();
  if (changing && !admin) throw new ExitError(ADMIN_SIGN_IN_HINT, 3);
  const api = createApi(admin ?? requireCredentials());

  try {
    const { settings } = await api.getIntegrationSettings("sandbox");
    if (!changing) {
      if (json) printJson(settings?.defaults ?? {});
      else out(formatResources(settings));
      return;
    }
    const updated = withResources(settings, changes);
    await api.setIntegrationSettings("sandbox", updated);
    if (json) printJson(updated.defaults);
    else out(`Saved. New cloud sandboxes reserve:\n${formatResources(updated)}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      throw new ExitError(`${error.message}\n${ADMIN_SIGN_IN_HINT}`, 1);
    }
    throw error;
  }
}

const AUTOMATIONS_SIGN_IN_HINT =
  "Your sign-in predates automation access. Run `danstack login` again to add it.";

async function automationsCommand(
  api: Api,
  credentials: Credentials,
  positionals: string[],
  values: Parameters<typeof createAutomationInput>[0] & { message?: string; file?: string },
  json: boolean
): Promise<void> {
  const [action = "list", automationId] = positionals;
  const idArg = () => {
    if (!automationId) throw new UsageError(`\`danstack automations ${action}\` needs an id`);
    return automationId;
  };
  try {
    switch (action) {
      case "list":
      case "ls": {
        const { automations } = await api.listAutomations();
        if (json) printJson(automations);
        else out(formatAutomationList(automations));
        return;
      }
      case "show": {
        const { automation } = await api.getAutomation(idArg());
        if (json) printJson(automation);
        else out(formatAutomation(automation, credentials.webOrigin));
        return;
      }
      case "create": {
        let input;
        try {
          input = createAutomationInput(values, await messageFrom(values), {
            now: Date.now(),
            localTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          });
        } catch (error) {
          throw new UsageError(error instanceof Error ? error.message : String(error));
        }
        const { automation, warning, webhookUrl, webhookApiKey } =
          await api.createAutomation(input);
        const url = automationUrl(credentials.webOrigin, automation.id);
        if (json) {
          printJson({ automation, url, warning, webhookUrl, webhookApiKey });
          return;
        }
        out(`${automation.id}\n${url}`);
        if (webhookUrl) out(`Webhook URL: ${webhookUrl}`);
        if (webhookApiKey) out(`API key (shown only once): ${webhookApiKey}`);
        if (warning) err(warning);
        return;
      }
      case "run":
      case "trigger": {
        const { invocationId, runs } = await api.triggerAutomation(idArg());
        const sessions = runs.flatMap((r) => (r.sessionId ? [r.sessionId] : []));
        if (json) printJson({ invocationId, runs });
        else if (sessions.length === 0) out(`Started ${invocationId}.`);
        else out(sessions.map((s) => `${s}\n${sessionUrl(credentials.webOrigin, s)}`).join("\n"));
        return;
      }
      default:
        throw new UsageError(
          `Unknown automations command "${action}". Use list, show, create or run.`
        );
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      throw new ExitError(`${error.message}\n${AUTOMATIONS_SIGN_IN_HINT}`, 1);
    }
    throw error;
  }
}

async function run(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    out(HELP);
    return;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        server: { type: "string" },
        "with-token": { type: "boolean" },
        remote: { type: "boolean" },
        admin: { type: "boolean" },
        cpu: { type: "string" },
        memory: { type: "string" },
        "cpu-limit": { type: "string" },
        "memory-limit": { type: "string" },
        code: { type: "string" },
        json: { type: "boolean" },
        status: { type: "string" },
        limit: { type: "string" },
        repo: { type: "string" },
        branch: { type: "string" },
        model: { type: "string" },
        harness: { type: "string" },
        title: { type: "string" },
        name: { type: "string" },
        cron: { type: "string" },
        at: { type: "string" },
        tz: { type: "string" },
        webhook: { type: "boolean" },
        local: { type: "boolean" },
        force: { type: "boolean" },
        message: { type: "string", short: "m" },
        file: { type: "string", short: "f" },
        wait: { type: "boolean" },
        timeout: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  const json = Boolean(values.json);
  const timeoutMs =
    values.timeout === undefined ? DEFAULT_WAIT_TIMEOUT_MS : Number(values.timeout) * 60_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new UsageError("--timeout is minutes");
  const sessionArg = () => {
    const id = positionals[0];
    if (!id) throw new UsageError(`\`danstack ${command}\` needs a session id`);
    return id;
  };

  if (values.help) {
    out(HELP);
    return;
  }

  switch (command) {
    case "login": {
      if (values.code !== undefined) {
        const credentials = await finishRemoteLogin(values.code, pendingLoginPath());
        await saveSignIn(credentials);
        return;
      }
      const server = values.server ?? positionals[0] ?? desktopAppOrigin();
      if (!server) {
        throw new UsageError("Which server? Run `danstack login --server <your web app address>`.");
      }
      const origin = normalizeOrigin(server);
      const admin = Boolean(values.admin);
      if (admin && values["with-token"]) {
        throw new UsageError("An admin sign-in is approved in the browser; drop --with-token.");
      }
      if (values.remote) {
        const url = await startRemoteLogin(origin, pendingLoginPath(), { admin });
        out(
          `Open this link on any device and approve:\n${url}\n\nThen run \`danstack login --code <code>\` with the code it shows (within 10 minutes).`
        );
        return;
      }
      const credentials = values["with-token"]
        ? await loginWithToken(origin, await readStdin())
        : await loginWithBrowser(origin, err, { admin });
      if (!credentials.token) throw new UsageError("No token on stdin.");
      await saveSignIn(credentials);
      return;
    }
    case "logout":
      deleteCredentials();
      deleteCredentials(adminCredentialsPath());
      out("Signed out. The token still works until you revoke it in Settings → Access tokens.");
      return;
    case "settings": {
      await settingsCommand(positionals, values, json);
      return;
    }
    case "whoami": {
      const credentials = requireCredentials();
      await createApi(credentials).listSessions({ limit: 1 });
      out(`${credentials.appName} at ${credentials.webOrigin}`);
      return;
    }
  }

  const credentials = requireCredentials();
  const api = createApi(credentials);

  switch (command) {
    case "automations":
    case "automation": {
      await automationsCommand(api, credentials, positionals, values, json);
      return;
    }
    case "repos": {
      const { repos } = await api.listRepos();
      if (json) printJson(repos);
      else out(repos.map((r) => `${r.owner}/${r.name}`).join("\n") || "No repositories.");
      return;
    }
    case "list":
    case "ls": {
      const { sessions } = await api.listSessions({
        status: values.status as SessionStatus | undefined,
        limit: values.limit ? Number(values.limit) : 20,
      });
      if (json) printJson(sessions);
      else out(formatSessionList(sessions, Date.now()));
      return;
    }
    case "new": {
      const message = (await messageFrom(values)).trim();
      if (!message) throw new UsageError("Give the first message with -m, -f, or on stdin.");
      const { sessionId } = await api.createSession({
        ...(values.repo ? repoOrUsage(values.repo) : {}),
        branch: values.branch,
        model: values.model,
        harness: values.harness ?? defaultHarness(values.model),
        title: values.title,
        sandboxBackend: values.local ? "local" : undefined,
      });
      await api.sendPrompt(sessionId, message, { model: values.model });
      const url = sessionUrl(credentials.webOrigin, sessionId);
      if (values.wait) {
        if (!json) err(`Started ${sessionId}\n${url}`);
        reportFinished(await waitForIdle(api, sessionId, { timeoutMs }), json);
      } else if (json) {
        printJson({ sessionId, url });
      } else {
        out(`${sessionId}\n${url}`);
      }
      return;
    }
    case "send": {
      const sessionId = sessionArg();
      const message = (await messageFrom(values)).trim();
      if (!message) throw new UsageError("Give the message with -m, -f, or on stdin.");
      const before = await api.getSession(sessionId);
      const afterSequence = Math.max(-1, ...before.timeline.events.map((e) => e.timelineSequence));
      await api.sendPrompt(sessionId, message, { model: values.model });
      if (values.wait) {
        reportFinished(await waitForIdle(api, sessionId, { timeoutMs, afterSequence }), json);
      } else if (json) {
        printJson({ sessionId, sent: true });
      } else {
        out("Sent.");
      }
      return;
    }
    case "show": {
      const snapshot = await api.getSession(sessionArg());
      const items = buildTranscript(snapshot.timeline.events);
      if (json) {
        printJson({ session: snapshot.session, busy: isBusy(snapshot), transcript: items });
        return;
      }
      const s = snapshot.session;
      const repo = s.repoOwner && s.repoName ? `${s.repoOwner}/${s.repoName}` : "no repository";
      out(`${s.title ?? "Untitled"}`);
      out(
        `${s.status}${isBusy(snapshot) ? ", working" : ""} · ${repo}${s.branchName ? ` (${s.branchName})` : ""} · ${s.harness}${s.model ? ` ${s.model}` : ""}`
      );
      out(sessionUrl(credentials.webOrigin, s.id));
      if (snapshot.timeline.hasMore) out("(Older messages are on the web.)");
      out("");
      out(formatTranscript(items) || "(No messages yet.)");
      return;
    }
    case "wait":
      reportFinished(await waitForIdle(api, sessionArg(), { timeoutMs }), json);
      return;
    case "stop":
      await api.stop(sessionArg());
      out("Stopped.");
      return;
    case "archive":
      await api.archive(sessionArg(), { force: values.force });
      out("Archived.");
      return;
    case "open": {
      const url = sessionUrl(credentials.webOrigin, sessionArg());
      const { spawn } = await import("node:child_process");
      const opener =
        process.platform === "darwin"
          ? "open"
          : process.platform === "win32"
            ? "explorer"
            : "xdg-open";
      spawn(opener, [url], { stdio: "ignore", detached: true }).unref();
      out(url);
      return;
    }
    default:
      throw new UsageError(`Unknown command "${command}". Run \`danstack help\`.`);
  }
}

run(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof UsageError) {
    err(error.message);
    process.exitCode = 2;
  } else if (error instanceof ExitError) {
    err(error.message);
    process.exitCode = error.code;
  } else if (error instanceof ApiError) {
    err(error.message);
    process.exitCode = error.status === 401 ? 3 : 1;
  } else {
    err(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
});
