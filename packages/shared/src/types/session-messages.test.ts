import { describe, expect, it } from "vitest";
import { sandboxEventSchema } from "./sandbox-events";
import { publicPromptSourceSchema } from "./session-api";
import {
  checkSessionMessageBody,
  MAX_SESSION_MESSAGE_BYTES,
  oneLineSessionTitle,
  sanitizeSessionMessageText,
  sendSessionMessageRequestSchema,
  sessionMessageOriginSchema,
  sessionMessageRequestId,
} from "./session-messages";

describe("sanitizeSessionMessageText", () => {
  it("removes escape sequences and control characters but keeps tabs and newlines", () => {
    const raw = "\u001b[31mred\u001b[0m\ttext\r\nnext\u0007 line\u001b]0;title\u0007 end\u0000";
    expect(sanitizeSessionMessageText(raw)).toBe("red\ttext\nnext line end");
  });

  it("removes bidirectional overrides and C1 controls, and trims", () => {
    expect(sanitizeSessionMessageText("  ‮evil‬ \u009bx\n\n")).toBe("evil x");
  });

  it("keeps ordinary unicode text", () => {
    expect(sanitizeSessionMessageText("héllo — 你好 ✓")).toBe("héllo — 你好 ✓");
  });
});

describe("checkSessionMessageBody", () => {
  it("refuses a body that is empty once cleaned", () => {
    expect(checkSessionMessageBody(" \u001b[2J \n ")).toMatchObject({
      ok: false,
      code: "session_message_empty",
    });
  });

  it("measures the limit in UTF-8 bytes", () => {
    expect(checkSessionMessageBody("a".repeat(MAX_SESSION_MESSAGE_BYTES))).toEqual({
      ok: true,
      content: "a".repeat(MAX_SESSION_MESSAGE_BYTES),
    });
    // Each "é" is two bytes.
    expect(checkSessionMessageBody("é".repeat(MAX_SESSION_MESSAGE_BYTES / 2 + 1))).toMatchObject({
      ok: false,
      code: "session_message_too_large",
    });
  });
});

describe("oneLineSessionTitle", () => {
  it("joins lines, strips controls, and caps the length", () => {
    expect(oneLineSessionTitle("Fix\n the \u001b[1mtests\u001b[0m")).toBe("Fix the tests");
    expect(oneLineSessionTitle("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
    expect(oneLineSessionTitle("  ")).toBeNull();
    expect(oneLineSessionTitle(null)).toBeNull();
  });
});

describe("sessionMessageRequestId", () => {
  it("keys a message by its sender, so two senders' ids never collide", () => {
    const fromSession = sessionMessageRequestId(
      { kind: "session", sessionId: "s1", title: null },
      "m1"
    );
    const fromPerson = sessionMessageRequestId({ kind: "person", userId: "u1" }, "m1");
    expect(fromSession).toBe("session-message:session:s1:m1");
    expect(fromPerson).toBe("session-message:user:u1:m1");
  });
});

describe("request and event shapes", () => {
  it("accepts only separator-free message ids", () => {
    const base = { targetSessionId: "s2", content: "hi" };
    expect(sendSessionMessageRequestSchema.safeParse({ ...base, messageId: "a-b_1" }).success).toBe(
      true
    );
    expect(sendSessionMessageRequestSchema.safeParse({ ...base, messageId: "a:b" }).success).toBe(
      false
    );
  });

  it("carries the origin on a user_message event", () => {
    const origin = sessionMessageOriginSchema.parse({
      kind: "session_message",
      messageId: "m1",
      sender: { kind: "session", sessionId: "s1", title: "Docs" },
    });
    const event = sandboxEventSchema.parse({
      type: "user_message",
      content: "hello",
      messageId: "msg-1",
      timestamp: 1,
      sessionMessage: origin,
    });
    expect(event).toMatchObject({ sessionMessage: origin });
  });

  it("keeps session_message off the sources a public prompt may assert", () => {
    expect(publicPromptSourceSchema.safeParse("session_message").success).toBe(false);
  });
});
