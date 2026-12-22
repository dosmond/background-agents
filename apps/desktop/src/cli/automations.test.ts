import { describe, expect, it } from "vitest";

import type { Automation } from "./api";
import { createAutomationInput, formatAutomation, formatAutomationList } from "./automations";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const OPTIONS = { now: NOW, localTimeZone: "America/Denver" };

describe("createAutomationInput", () => {
  it("builds a recurring automation in this computer's time zone", () => {
    expect(
      createAutomationInput(
        { name: " Log check ", cron: " 0 */6 * * * ", repo: "acme/api", branch: "main" },
        "  Check the logs.\n",
        OPTIONS
      )
    ).toEqual({
      name: "Log check",
      instructions: "Check the logs.",
      triggerType: "schedule",
      scheduleCron: "0 */6 * * *",
      scheduleTz: "America/Denver",
      harness: "claude",
      model: undefined,
      repositories: [{ repoOwner: "acme", repoName: "api", baseBranch: "main" }],
    });
  });

  it("builds a one-off automation, with a named time zone and no repository", () => {
    const input = createAutomationInput(
      { name: "Once", at: "2026-12-14T09:00:00Z", tz: "UTC", model: "openai/gpt-5" },
      "Do it",
      OPTIONS
    );
    expect(input).toMatchObject({
      scheduleOnceAt: Date.parse("2026-12-14T09:00:00Z"),
      scheduleTz: "UTC",
      harness: "opencode",
      model: "openai/gpt-5",
    });
    expect(input).not.toHaveProperty("scheduleCron");
    expect(input).not.toHaveProperty("repositories");
  });

  it("builds a webhook automation without schedule fields", () => {
    const input = createAutomationInput(
      { name: "Triage", webhook: true, repo: "acme/api" },
      "Triage the report",
      OPTIONS
    );
    expect(input).toMatchObject({
      triggerType: "webhook",
      repositories: [{ repoOwner: "acme", repoName: "api" }],
    });
    expect(input).not.toHaveProperty("scheduleTz");
    expect(input).not.toHaveProperty("scheduleCron");
  });

  it.each([
    [{ name: "x", webhook: true, cron: "0 9 * * *" }, "Do it", "exactly one of --cron"],
    [{ name: "x", webhook: true, tz: "UTC" }, "Do it", "--tz only applies"],
    [{ cron: "0 9 * * *" }, "Do it", "--name"],
    [{ name: "x", cron: "0 9 * * *" }, "  ", "instructions"],
    [{ name: "x" }, "Do it", "exactly one of --cron"],
    [{ name: "x", cron: "0 9 * * *", at: "2026-12-14T09:00" }, "Do it", "exactly one of --cron"],
    [{ name: "x", cron: "0 9 * *" }, "Do it", "five fields"],
    [{ name: "x", at: "tomorrow-ish" }, "Do it", "--at takes"],
    [{ name: "x", at: "2026-12-01T09:00:00Z" }, "Do it", "in the future"],
    [{ name: "x", cron: "0 9 * * *", branch: "main" }, "Do it", "--branch needs --repo"],
    [{ name: "x", cron: "0 9 * * *", repo: "no-slash" }, "Do it", "owner/name"],
  ])("refuses %o", (flags, instructions, message) => {
    expect(() => createAutomationInput(flags, instructions, OPTIONS)).toThrow(message);
  });
});

function automation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: "auto_1",
    name: "Log check",
    instructions: "Check the logs.",
    triggerType: "schedule",
    scheduleCron: "0 */6 * * *",
    scheduleOnceAt: null,
    scheduleTz: "UTC",
    harness: "claude",
    model: "anthropic/claude-sonnet-5-5",
    enabled: true,
    nextRunAt: null,
    consecutiveFailures: 0,
    repositories: [{ repoOwner: "acme", repoName: "api", baseBranch: null }],
    ...overrides,
  };
}

describe("formatting", () => {
  it("lists one line per automation", () => {
    expect(formatAutomationList([])).toBe("No automations.");
    expect(formatAutomationList([automation(), automation({ id: "auto_2", enabled: false })])).toBe(
      [
        "auto_1  Log check · 0 */6 * * * (UTC) · not scheduled",
        "auto_2  Log check · 0 */6 * * * (UTC) · paused",
      ].join("\n")
    );
  });

  it("shows the settings, failures, link and instructions", () => {
    expect(
      formatAutomation(automation({ consecutiveFailures: 2 }), "https://app.example.com")
    ).toBe(
      [
        "Log check",
        "0 */6 * * * (UTC) · not scheduled",
        "acme/api · claude anthropic/claude-sonnet-5-5",
        "2 failed runs in a row",
        "https://app.example.com/automations/auto_1",
        "",
        "Check the logs.",
      ].join("\n")
    );
  });
});
