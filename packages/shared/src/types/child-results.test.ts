import { describe, expect, it } from "vitest";
import { clientRequestIdSchema } from "./prompts";
import {
  childResultOriginSchema,
  childResultRequestId,
  childSessionKindSchema,
  DEFAULT_CHILD_SESSION_KIND,
} from "./child-results";
import { sandboxEventSchema } from "./sandbox-events";
import {
  archiveSessionRequestSchema,
  cancelChildSessionRequestSchema,
  publicPromptSourceSchema,
  spawnChildSessionRequestSchema,
} from "./session-api";
import { childSessionSummarySchema, messageSourceSchema } from "./sessions";

const origin = {
  kind: "child_result",
  childSessionId: "child-1",
  childTitle: "Fix the tests",
  terminalMessageId: "msg-1",
  outcome: "completed",
  personPrompted: false,
  truncated: false,
} as const;

describe("child session kinds", () => {
  it("accepts only owned and handoff, and defaults to owned", () => {
    expect(childSessionKindSchema.options).toEqual(["owned", "handoff"]);
    expect(childSessionKindSchema.safeParse("delegated").success).toBe(false);
    expect(DEFAULT_CHILD_SESSION_KIND).toBe("owned");
  });

  it("lets a spawn request name a kind and rejects unknown kinds", () => {
    const base = { title: "t", prompt: "p" };
    expect(spawnChildSessionRequestSchema.parse({ ...base, kind: "handoff" }).kind).toBe("handoff");
    expect(spawnChildSessionRequestSchema.parse(base).kind).toBeUndefined();
    expect(spawnChildSessionRequestSchema.safeParse({ ...base, kind: "mine" }).success).toBe(false);
  });

  it("carries the kind on child summaries, null for sessions without a parent", () => {
    const summary = {
      id: "s",
      title: null,
      repoOwner: null,
      repoName: null,
      baseBranch: null,
      status: "active",
      parentSessionId: "p",
      spawnSource: "agent",
      environmentId: null,
      createdAt: 1,
      updatedAt: 1,
      harness: "opencode",
      model: "m",
      reasoningEffort: null,
      spawnDepth: 1,
      automationId: null,
      automationRunId: null,
      scmLogin: null,
      userId: null,
      totalCost: 0,
      activeDurationMs: 0,
      messageCount: 0,
      prCount: 0,
    };
    expect(childSessionSummarySchema.parse({ ...summary, childKind: "owned" }).childKind).toBe(
      "owned"
    );
    expect(childSessionSummarySchema.parse({ ...summary, childKind: null }).childKind).toBeNull();
    // Older servers send no kind at all.
    expect(childSessionSummarySchema.parse(summary).childKind).toBeUndefined();
  });

  it("accepts the close-guard confirmation flags", () => {
    expect(archiveSessionRequestSchema.parse({ force: true }).force).toBe(true);
    expect(archiveSessionRequestSchema.parse({}).force).toBeUndefined();
    expect(cancelChildSessionRequestSchema.parse({ force: true, cancelNested: false })).toEqual({
      force: true,
      cancelNested: false,
    });
  });
});

describe("child results", () => {
  it("is a message source only internal paths mint", () => {
    expect(messageSourceSchema.safeParse("child_result").success).toBe(true);
    expect(publicPromptSourceSchema.safeParse("child_result").success).toBe(false);
  });

  it("derives one valid idempotency key per child terminal message", () => {
    const childId = "a".repeat(32);
    const messageId = "b".repeat(32);
    const key = childResultRequestId(childId, messageId);
    expect(key).toBe(`child-result:${childId}:${messageId}`);
    expect(clientRequestIdSchema.safeParse(key).success).toBe(true);
    expect(childResultRequestId(childId, "c".repeat(32))).not.toBe(key);
  });

  it("rides on the user message event", () => {
    const event = sandboxEventSchema.parse({
      type: "user_message",
      content: "Result",
      messageId: "m",
      timestamp: 1,
      childResult: origin,
    });
    expect(event.type === "user_message" && event.childResult).toEqual(origin);
  });

  it("rejects an unknown outcome", () => {
    expect(childResultOriginSchema.safeParse({ ...origin, outcome: "timeout" }).success).toBe(
      false
    );
  });
});
