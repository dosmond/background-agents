/**
 * `danstack automations`: turning flags into a scheduled automation, and printing automations.
 * Kept apart from main.ts so it can be tested without a server.
 */
import type { Automation, CreateAutomationInput } from "./api";
import { defaultHarness, parseRepo } from "./args";

export interface CreateAutomationFlags {
  name?: string;
  cron?: string;
  at?: string;
  tz?: string;
  repo?: string;
  branch?: string;
  model?: string;
  harness?: string;
}

/**
 * The request for a scheduled automation: recurring with `--cron`, or once with `--at`. Throws
 * with a message naming the flag when the flags don't describe one. The time zone defaults to
 * this computer's, so `--cron "0 9 * * *"` means 9 am here.
 */
export function createAutomationInput(
  flags: CreateAutomationFlags,
  instructions: string,
  options: { now: number; localTimeZone: string }
): CreateAutomationInput {
  const name = flags.name?.trim();
  if (!name) throw new Error("Give the automation a --name.");
  if (!instructions.trim()) {
    throw new Error("Give the instructions with -m, -f, or on stdin.");
  }
  if ((flags.cron === undefined) === (flags.at === undefined)) {
    throw new Error('Give exactly one of --cron "<expression>" (recurring) or --at <time> (once).');
  }
  if (flags.branch !== undefined && flags.repo === undefined) {
    throw new Error("--branch needs --repo.");
  }

  const input: CreateAutomationInput = {
    name,
    instructions: instructions.trim(),
    triggerType: "schedule",
    scheduleTz: flags.tz ?? options.localTimeZone,
    harness: flags.harness ?? defaultHarness(flags.model),
    model: flags.model,
  };
  if (flags.cron !== undefined) {
    const cron = flags.cron.trim();
    if (cron.split(/\s+/).length !== 5) {
      throw new Error(
        `--cron takes five fields (minute hour day month weekday), got "${flags.cron}".`
      );
    }
    input.scheduleCron = cron;
  } else {
    const at = Date.parse(flags.at as string);
    if (Number.isNaN(at)) {
      throw new Error(`--at takes a date and time such as 2026-12-14T09:00, got "${flags.at}".`);
    }
    if (at <= options.now) throw new Error("--at must be in the future.");
    input.scheduleOnceAt = at;
  }
  if (flags.repo !== undefined) {
    input.repositories = [
      { ...parseRepo(flags.repo), ...(flags.branch ? { baseBranch: flags.branch } : {}) },
    ];
  }
  return input;
}

function schedule(automation: Automation): string {
  if (automation.scheduleCron) return `${automation.scheduleCron} (${automation.scheduleTz})`;
  if (automation.scheduleOnceAt) {
    return `once at ${new Date(automation.scheduleOnceAt).toLocaleString()}`;
  }
  return automation.triggerType;
}

function repositories(automation: Automation): string {
  return (
    automation.repositories
      .map((r) => `${r.repoOwner}/${r.repoName}${r.baseBranch ? ` (${r.baseBranch})` : ""}`)
      .join(", ") || "no repository"
  );
}

function nextRun(automation: Automation): string {
  if (!automation.enabled) return "paused";
  return automation.nextRunAt
    ? `next ${new Date(automation.nextRunAt).toLocaleString()}`
    : "not scheduled";
}

/** One line per automation: id, name, schedule, and when it runs next. */
export function formatAutomationList(automations: Automation[]): string {
  if (automations.length === 0) return "No automations.";
  return automations.map((a) => `${a.id}  ${a.name} · ${schedule(a)} · ${nextRun(a)}`).join("\n");
}

/** An automation's settings, then its instructions. */
export function formatAutomation(automation: Automation, webOrigin: string): string {
  const failures =
    automation.consecutiveFailures > 0
      ? [`${automation.consecutiveFailures} failed runs in a row`]
      : [];
  return [
    automation.name,
    `${schedule(automation)} · ${nextRun(automation)}`,
    `${repositories(automation)} · ${automation.harness} ${automation.model}`,
    ...failures,
    automationUrl(webOrigin, automation.id),
    "",
    automation.instructions,
  ].join("\n");
}

export function automationUrl(webOrigin: string, automationId: string): string {
  return `${webOrigin}/automations/${encodeURIComponent(automationId)}`;
}
