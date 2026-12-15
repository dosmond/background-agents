import { describe, expect, it } from "vitest";

import { harnessRuns, sessionModelChoices } from "./models";

const ENABLED = ["anthropic/claude-opus-5-5", "anthropic/claude-sonnet-5-5", "openai/gpt-5.5"];

describe("harnessRuns", () => {
  it("keeps each harness to the providers it can run", () => {
    expect(harnessRuns("claude", "anthropic/claude-opus-5-5")).toBe(true);
    expect(harnessRuns("claude", "openai/gpt-5.5")).toBe(false);
    expect(harnessRuns("codex", "openai/gpt-5.5")).toBe(true);
    expect(harnessRuns("codex", "anthropic/claude-opus-5-5")).toBe(false);
    expect(harnessRuns("opencode", "openai/gpt-5.5")).toBe(true);
    expect(harnessRuns("opencode", "anthropic/claude-opus-5-5")).toBe(true);
  });
});

describe("sessionModelChoices", () => {
  it("offers the enabled models the session's harness runs", () => {
    expect(sessionModelChoices("claude", ENABLED, "anthropic/claude-opus-5-5")).toEqual([
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
    ]);
    expect(sessionModelChoices("opencode", ENABLED, "openai/gpt-5.5")).toEqual(ENABLED);
  });

  it("always offers the session's own model, first when it is no longer enabled", () => {
    expect(sessionModelChoices("claude", ENABLED, "anthropic/claude-haiku-4-5")).toEqual([
      "anthropic/claude-haiku-4-5",
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
    ]);
    expect(sessionModelChoices("claude", [], "anthropic/claude-opus-5-5")).toEqual([
      "anthropic/claude-opus-5-5",
    ]);
  });
});
