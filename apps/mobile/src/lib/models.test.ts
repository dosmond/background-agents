import { describe, expect, it } from "vitest";

import type { TimelineEnvelope } from "./api-types";
import { harnessRuns, latestPromptSelection, resolveEffort, sessionModelChoices } from "./models";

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

function prompt(sequence: number, model?: string, reasoningEffort?: string): TimelineEnvelope {
  return {
    eventId: `user_message:${sequence}`,
    timelineSequence: sequence,
    event: {
      type: "user_message",
      content: "hi",
      messageId: `m${sequence}`,
      timestamp: sequence,
      ...(model ? { model } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
    },
  };
}

describe("latestPromptSelection", () => {
  it("reads the model and effort of the latest prompt, whatever order the events come in", () => {
    const reply: TimelineEnvelope = {
      eventId: "token:9",
      timelineSequence: 9,
      event: { type: "token", content: "ok", messageId: "m2", timestamp: 9 },
    };
    expect(
      latestPromptSelection([
        prompt(5, "anthropic/claude-opus-5-5", "low"),
        reply,
        prompt(1, "anthropic/claude-sonnet-5-5", "max"),
      ])
    ).toEqual({ model: "anthropic/claude-opus-5-5", effort: "low" });
  });

  it("is empty without prompts, or when the latest records neither", () => {
    expect(latestPromptSelection([])).toEqual({});
    expect(
      latestPromptSelection([prompt(1, "anthropic/claude-opus-5-5", "low"), prompt(2)])
    ).toEqual({});
  });
});

describe("resolveEffort", () => {
  const config = { efforts: ["low", "medium", "high"], default: "medium" };

  it("takes the first effort the model offers, else its default", () => {
    expect(resolveEffort(config, undefined, "high", "low")).toBe("high");
    expect(resolveEffort(config, "max", "low")).toBe("low");
    expect(resolveEffort(config, "max", null)).toBe("medium");
  });

  it("is undefined for a model without reasoning, or one not known yet", () => {
    expect(resolveEffort(undefined, "high")).toBeUndefined();
  });
});
