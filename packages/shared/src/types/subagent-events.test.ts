import { describe, expect, it } from "vitest";
import {
  eventTypeSchema,
  SUBAGENT_DESCRIPTION_MAX_CHARS,
  sandboxIngressEventSchema,
  subagentIdentityKey,
} from "./sandbox-events";

const started = {
  type: "subagent",
  sandboxId: "sandbox-1",
  timestamp: 1,
  messageId: "message-1",
  taskCallId: "toolu_1",
  phase: "started",
  status: "running",
  description: "Find the flaky test",
  subagentType: "Explore",
  startedAtMs: 1_700_000_000_000,
};

describe("subagent events", () => {
  it("admits each phase from live transports", () => {
    expect(sandboxIngressEventSchema.safeParse(started)).toEqual(
      expect.objectContaining({ success: true, data: started })
    );
    const progress = { ...started, phase: "progress", toolUses: 3, lastToolName: "Grep" };
    expect(sandboxIngressEventSchema.safeParse(progress).success).toBe(true);
    const finished = { ...started, phase: "finished", status: "failed", durationMs: 4200 };
    expect(sandboxIngressEventSchema.safeParse(finished).success).toBe(true);
  });

  it("is a listable event type", () => {
    expect(eventTypeSchema.safeParse("subagent").success).toBe(true);
  });

  it.each([
    ["no message", { messageId: undefined }],
    ["no task call", { taskCallId: "" }],
    ["an unknown phase", { phase: "paused" }],
    ["an unknown status", { status: "killed" }],
    ["no start time", { startedAtMs: undefined }],
    ["a fractional tool count", { toolUses: 1.5 }],
    ["an oversized description", { description: "x".repeat(SUBAGENT_DESCRIPTION_MAX_CHARS + 1) }],
  ])("rejects %s", (_name, override) => {
    expect(sandboxIngressEventSchema.safeParse({ ...started, ...override }).success).toBe(false);
  });

  it("keys reports by message and task call", () => {
    expect(subagentIdentityKey({ messageId: "m", taskCallId: "t" })).toBe('["m","t"]');
    expect(subagentIdentityKey({ messageId: "m", taskCallId: "t" })).not.toBe(
      subagentIdentityKey({ messageId: "m2", taskCallId: "t" })
    );
  });
});
