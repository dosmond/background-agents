import {
  MAX_SESSION_MESSAGES_PER_PAIR,
  SESSION_MESSAGE_LOOP_WINDOW_MS,
} from "@open-inspect/shared/types/session-messages";
import { describe, expect, it, vi } from "vitest";
import { createLogger } from "../logger";
import {
  PromptRequestConflictError,
  SandboxPromptBlockedError,
  SessionNotPromptableError,
} from "./message-queue";
import { formatSessionMessage, SessionMessageInbox } from "./session-message-inbox";
import type { MessageRow } from "./types";

const fromSession = { kind: "session" as const, sessionId: "sender-1", title: "Write docs" };

function setup(
  options: {
    recent?: number;
    existing?: boolean;
    position?: number;
    deduplicated?: boolean;
    failure?: Error;
  } = {}
) {
  const enqueueSessionMessage = options.failure
    ? vi.fn().mockRejectedValue(options.failure)
    : vi.fn().mockResolvedValue({
        messageId: "recipient-msg-1",
        position: options.position ?? 1,
        deduplicated: options.deduplicated ?? false,
      });
  const countSessionMessagesFrom = vi.fn().mockReturnValue(options.recent ?? 0);
  const getMessageByClientRequestId = vi
    .fn()
    .mockReturnValue(options.existing ? ({ id: "recipient-msg-1" } as MessageRow) : null);
  const inbox = new SessionMessageInbox({
    messageQueue: { enqueueSessionMessage },
    messageRepository: { countSessionMessagesFrom, getMessageByClientRequestId },
    log: createLogger("test"),
    nowMs: () => 10_000_000,
  });
  return { inbox, enqueueSessionMessage, countSessionMessagesFrom };
}

const post = (body: unknown) =>
  new Request("http://internal/internal/session-message", {
    method: "POST",
    body: JSON.stringify(body),
  });

describe("formatSessionMessage", () => {
  it("names the sender so the agent can reply, and says no reply is awaited", () => {
    const text = formatSessionMessage({ sender: fromSession, content: "Schema changed." });
    expect(text).toContain('"Write docs" (session id: sender-1)');
    expect(text).toContain('call send-message with sessionId "sender-1"');
    expect(text).toContain("\nSchema changed.\n");
    expect(text).toContain("A reply is optional: the sender is not waiting for one");
  });

  it("marks an urgent message and frames a person's message without a reply address", () => {
    expect(formatSessionMessage({ sender: fromSession, content: "x", urgent: true })).toContain(
      "sent you this urgent message."
    );
    const fromPerson = formatSessionMessage({
      sender: { kind: "person", userId: "u1" },
      content: "Heads up",
    });
    expect(fromPerson).toContain("[Message from a person]");
    expect(fromPerson).not.toContain("call send-message");
  });
});

describe("SessionMessageInbox", () => {
  it("queues a message under its sender's request id and reports whether it started a turn", async () => {
    const { inbox, enqueueSessionMessage, countSessionMessagesFrom } = setup({ position: 1 });
    const response = await inbox.receive(
      post({ messageId: "m1", content: "Schema changed.", sender: fromSession })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      messageId: "recipient-msg-1",
      delivery: "started",
      deduplicated: false,
    });
    expect(countSessionMessagesFrom).toHaveBeenCalledWith(
      "sender-1",
      10_000_000 - SESSION_MESSAGE_LOOP_WINDOW_MS
    );
    expect(enqueueSessionMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        clientRequestId: "session-message:session:sender-1:m1",
        origin: { kind: "session_message", messageId: "m1", sender: fromSession },
        person: null,
      })
    );
  });

  it("reports a message behind other work as queued", async () => {
    const { inbox } = setup({ position: 3 });
    const response = await inbox.receive(
      post({ messageId: "m1", content: "x", sender: fromSession })
    );
    await expect(response.json()).resolves.toMatchObject({ delivery: "queued" });
  });

  it("refuses an agent past the loop limit, but not a retry of a message already here", async () => {
    const limited = setup({ recent: MAX_SESSION_MESSAGES_PER_PAIR });
    const refused = await limited.inbox.receive(
      post({ messageId: "m11", content: "again", sender: fromSession })
    );
    expect(refused.status).toBe(429);
    await expect(refused.json()).resolves.toMatchObject({
      code: "session_message_loop_limit",
      error: expect.stringContaining("Stop messaging it"),
    });
    expect(limited.enqueueSessionMessage).not.toHaveBeenCalled();

    const retry = setup({
      recent: MAX_SESSION_MESSAGES_PER_PAIR,
      existing: true,
      deduplicated: true,
    });
    const answered = await retry.inbox.receive(
      post({ messageId: "m10", content: "again", sender: fromSession })
    );
    expect(answered.status).toBe(200);
    await expect(answered.json()).resolves.toMatchObject({ deduplicated: true });
  });

  it("never counts a person's messages against the limit", async () => {
    const { inbox, countSessionMessagesFrom, enqueueSessionMessage } = setup({ recent: 99 });
    const response = await inbox.receive(
      post({ messageId: "m1", content: "x", sender: { kind: "person", userId: "u1" } })
    );
    expect(response.status).toBe(200);
    expect(countSessionMessagesFrom).not.toHaveBeenCalled();
    expect(enqueueSessionMessage).toHaveBeenCalledWith(
      expect.objectContaining({ person: { userId: "u1", canonicalUserId: "u1" } })
    );
  });

  it.each([
    [new SessionNotPromptableError("archived"), 409, "session_message_recipient_closed"],
    [new SandboxPromptBlockedError("recovering"), 409, "session_message_recipient_unavailable"],
    [new PromptRequestConflictError(), 409, "session_message_invalid"],
  ])("answers %s with a clear refusal", async (failure, status, code) => {
    const { inbox } = setup({ failure });
    const response = await inbox.receive(
      post({ messageId: "m1", content: "x", sender: fromSession })
    );
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ code });
  });

  it("refuses a malformed body", async () => {
    const { inbox } = setup();
    const response = await inbox.receive(post({ messageId: "m1", content: "", sender: {} }));
    expect(response.status).toBe(400);
  });
});
