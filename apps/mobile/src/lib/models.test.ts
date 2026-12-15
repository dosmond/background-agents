import { describe, expect, it } from "vitest";

import type { TimelineEnvelope } from "./api-types";
import { harnessRuns, latestPromptModel, sessionModelChoices } from "./models";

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
    expect(sessionModelChoices("claude", ENABLED, ["anthropic/claude-opus-5-5"])).toEqual([
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
    ]);
    expect(sessionModelChoices("opencode", ENABLED, ["openai/gpt-5.5"])).toEqual(ENABLED);
  });

  it("offers each model in use once, also when the session and its latest prompt share it", () => {
    expect(
      sessionModelChoices(
        "claude",
        ["anthropic/claude-sonnet-5-5"],
        [
          "anthropic/claude-haiku-4-5",
          "anthropic/claude-opus-4-6",
          "anthropic/claude-haiku-4-5",
          undefined,
        ]
      )
    ).toEqual([
      "anthropic/claude-haiku-4-5",
      "anthropic/claude-opus-4-6",
      "anthropic/claude-sonnet-5-5",
    ]);
  });

  it("always offers the session's own model, first when it is no longer enabled", () => {
    expect(sessionModelChoices("claude", ENABLED, ["anthropic/claude-haiku-4-5"])).toEqual([
      "anthropic/claude-haiku-4-5",
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
    ]);
    expect(sessionModelChoices("claude", [], ["anthropic/claude-opus-5-5"])).toEqual([
      "anthropic/claude-opus-5-5",
    ]);
  });
});

function prompt(sequence: number, model?: string): TimelineEnvelope {
  return {
    eventId: `user_message:${sequence}`,
    timelineSequence: sequence,
    event: {
      type: "user_message",
      content: "hi",
      messageId: `m${sequence}`,
      timestamp: sequence,
      ...(model ? { model } : {}),
    },
  };
}

describe("latestPromptModel", () => {
  it("reads the model of the latest prompt, whatever order the events come in", () => {
    const reply: TimelineEnvelope = {
      eventId: "token:9",
      timelineSequence: 9,
      event: { type: "token", content: "ok", messageId: "m2", timestamp: 9 },
    };
    expect(
      latestPromptModel([
        prompt(5, "anthropic/claude-opus-5-5"),
        reply,
        prompt(1, "anthropic/claude-sonnet-5-5"),
      ])
    ).toBe("anthropic/claude-opus-5-5");
  });

  it("is undefined without prompts, or when the latest records no model", () => {
    expect(latestPromptModel([])).toBeUndefined();
    expect(latestPromptModel([prompt(1, "anthropic/claude-opus-5-5"), prompt(2)])).toBeUndefined();
  });
});
