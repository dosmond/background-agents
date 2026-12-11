/**
 * Messages between sessions, through the deployed Worker against real D1 and two real session
 * Durable Objects: a sender's sandbox (or a person's token) sends, and the recipient queues the
 * message once, behind its own work.
 */
import { MAX_SESSION_MESSAGES_PER_PAIR } from "@open-inspect/shared/types/session-messages";
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanD1Tables } from "./cleanup";
import { initSession, queryDO, seedMessage, seedSandboxAuth } from "./helpers";
import {
  BASE,
  expectRefusal,
  issueToken,
  OTHER,
  OWNER,
  seedTokenOwners,
  withToken,
} from "./personal-access-token-helpers";

beforeEach(seedTokenOwners);
afterEach(cleanD1Tables);

type Stub = DurableObjectStub;

async function ownerParticipant(stub: Stub): Promise<string> {
  const [owner] = await queryDO<{ id: string }>(
    stub,
    "SELECT id FROM participants WHERE role = 'owner'"
  );
  return owner!.id;
}

/** Give `stub` a prompt mid-run, admitted under `userId`, so it is busy and has an active author. */
async function busy(stub: Stub, userId: string | null, id = `turn-${crypto.randomUUID()}`) {
  await seedMessage(stub, {
    id,
    authorId: await ownerParticipant(stub),
    admittedCanonicalUserId: userId,
    content: "Working on it",
    source: "web",
    status: "processing",
    createdAt: Date.now() - 1000,
    startedAt: Date.now() - 900,
  });
  await queryDO(stub, "UPDATE session SET status = 'active'");
}

/** A session of OWNER's whose sandbox is mid-turn and can call send-message. */
async function sendingSession(title = "Write docs") {
  const session = await initSession({ userId: OWNER, title });
  const token = `sb-${crypto.randomUUID()}`;
  await seedSandboxAuth(session.stub, { authToken: token, sandboxId: `sb-${session.sessionName}` });
  await busy(session.stub, OWNER);
  const send = (body: Record<string, unknown>) =>
    SELF.fetch(`${BASE}/sessions/${session.sessionName}/send-message`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  return { ...session, send };
}

/** A busy recipient, so delivered messages wait in its queue. */
async function busyRecipient(userId = OWNER, title = "Fix the API") {
  const session = await initSession({ userId, title });
  await busy(session.stub, userId);
  return session;
}

async function deliveredMessages(stub: Stub) {
  return queryDO<{ id: string; content: string; status: string; origin_context: string }>(
    stub,
    "SELECT id, content, status, origin_context FROM messages WHERE source = 'session_message' ORDER BY created_at"
  );
}

describe("a session's agent messaging another session", () => {
  it("queues the message once in a busy recipient, with a reply address and a receipt", async () => {
    const sender = await sendingSession();
    const recipient = await busyRecipient();

    const first = await sender.send({
      targetSessionId: recipient.sessionName,
      content: "The \u001b[31mschema\u001b[0m changed.",
      messageId: "note-1",
    });
    expect(first.status).toBe(200);
    const receipt = await first.json<Record<string, unknown>>();
    expect(receipt).toMatchObject({
      delivery: "queued",
      deduplicated: false,
      recipient: { id: recipient.sessionName, title: "Fix the API" },
    });

    // A retry of the same message is the same message.
    const retry = await sender.send({
      targetSessionId: recipient.sessionName,
      content: "The \u001b[31mschema\u001b[0m changed.",
      messageId: "note-1",
    });
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({
      messageId: receipt.messageId,
      deduplicated: true,
    });

    const messages = await deliveredMessages(recipient.stub);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.status).toBe("pending");
    expect(messages[0]!.content).toContain(`(session id: ${sender.sessionName})`);
    expect(messages[0]!.content).toContain(`send-message with sessionId "${sender.sessionName}"`);
    expect(messages[0]!.content).toContain("The schema changed.");
    expect(messages[0]!.content).not.toContain("\u001b");
    expect(JSON.parse(messages[0]!.origin_context)).toEqual({
      kind: "session_message",
      messageId: "note-1",
      sender: { kind: "session", sessionId: sender.sessionName, title: "Write docs" },
    });
  });

  it("starts a turn in an idle recipient", async () => {
    const sender = await sendingSession();
    const recipient = await initSession({ userId: OWNER, title: "Idle" });
    const response = await sender.send({ targetSessionId: recipient.sessionName, content: "hi" });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ delivery: "started" });
    expect(await deliveredMessages(recipient.stub)).toHaveLength(1);
  });

  it("lets a recipient reply from the turn the message started", async () => {
    const first = await sendingSession("First");
    // The second session's running turn is a message the control plane queued: no account
    // admitted it, so its sandbox acts with its owner's access.
    const second = await initSession({ userId: OWNER, title: "Second" });
    const token = `sb-${crypto.randomUUID()}`;
    await seedSandboxAuth(second.stub, { authToken: token, sandboxId: "sb-second" });
    await seedMessage(second.stub, {
      id: "delivered",
      authorId: await ownerParticipant(second.stub),
      content: "[Message from another session] ...",
      source: "session_message",
      status: "processing",
      createdAt: Date.now() - 1000,
      startedAt: Date.now() - 900,
    });
    const reply = await SELF.fetch(`${BASE}/sessions/${second.sessionName}/send-message`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ targetSessionId: first.sessionName, content: "Thanks, noted." }),
    });
    expect(reply.status).toBe(200);
    const [message] = await deliveredMessages(first.stub);
    expect(message!.content).toContain("Thanks, noted.");
  });

  it("refuses self-sends, empty and oversized bodies, and unknown targets", async () => {
    const sender = await sendingSession();
    await expectRefusal(
      await sender.send({ targetSessionId: sender.sessionName, content: "hi" }),
      400,
      "session_message_self"
    );
    const recipient = await busyRecipient();
    await expectRefusal(
      await sender.send({ targetSessionId: recipient.sessionName, content: " \u0007 " }),
      400,
      "session_message_empty"
    );
    await expectRefusal(
      await sender.send({
        targetSessionId: recipient.sessionName,
        content: "x".repeat(16 * 1024 + 1),
      }),
      413,
      "session_message_too_large"
    );
    await expectRefusal(
      await sender.send({ targetSessionId: "no-such-session", content: "hi" }),
      404,
      "session_not_found"
    );
    expect(await deliveredMessages(recipient.stub)).toHaveLength(0);
  });

  it("refuses a session its person cannot access, as if it did not exist", async () => {
    const sender = await sendingSession();
    const hidden = await busyRecipient(OTHER, "Someone else's");
    await env.DB.prepare("UPDATE sessions SET visibility = 'private' WHERE id = ?")
      .bind(hidden.sessionName)
      .run();

    await expectRefusal(
      await sender.send({ targetSessionId: hidden.sessionName, content: "hi" }),
      404,
      "session_not_found"
    );
    expect(await deliveredMessages(hidden.stub)).toHaveLength(0);
  });

  it("refuses an archived recipient with a clear error", async () => {
    const sender = await sendingSession();
    const recipient = await initSession({ userId: OWNER, title: "Done" });
    await env.DB.prepare("UPDATE sessions SET status = 'archived' WHERE id = ?")
      .bind(recipient.sessionName)
      .run();
    const response = await sender.send({ targetSessionId: recipient.sessionName, content: "hi" });
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "session_message_recipient_closed",
      error: expect.stringContaining("archived"),
    });
  });

  it(`stops an agent after ${MAX_SESSION_MESSAGES_PER_PAIR} messages to one session in an hour`, async () => {
    const sender = await sendingSession();
    const recipient = await busyRecipient();
    const other = await busyRecipient(OWNER, "Another");
    for (let index = 0; index < MAX_SESSION_MESSAGES_PER_PAIR; index++) {
      const response = await sender.send({
        targetSessionId: recipient.sessionName,
        content: `ping ${index}`,
        messageId: `ping-${index}`,
      });
      expect(response.status).toBe(200);
    }

    const over = await sender.send({
      targetSessionId: recipient.sessionName,
      content: "one more",
      messageId: "ping-over",
    });
    expect(over.status).toBe(429);
    await expect(over.json()).resolves.toMatchObject({
      code: "session_message_loop_limit",
      error: expect.stringContaining("ask the person"),
    });
    // A retry of a delivered message still answers, and another recipient is a separate pair.
    expect(
      (
        await sender.send({
          targetSessionId: recipient.sessionName,
          content: "ping 0",
          messageId: "ping-0",
        })
      ).status
    ).toBe(200);
    expect(
      (await sender.send({ targetSessionId: other.sessionName, content: "hello" })).status
    ).toBe(200);
    expect(await deliveredMessages(recipient.stub)).toHaveLength(MAX_SESSION_MESSAGES_PER_PAIR);
  });

  it("refuses an owned child messaging its parent unless urgent", async () => {
    const parent = await busyRecipient(OWNER, "Parent");
    const child = await sendingSession("Child");
    await env.DB.prepare(
      "UPDATE sessions SET parent_session_id = ?, child_kind = 'owned' WHERE id = ?"
    )
      .bind(parent.sessionName, child.sessionName)
      .run();

    const refused = await child.send({ targetSessionId: parent.sessionName, content: "done!" });
    expect(refused.status).toBe(409);
    await expect(refused.json()).resolves.toMatchObject({
      code: "session_message_owned_child_to_parent",
      error: expect.stringContaining("automatically at the end of each run"),
    });

    const urgent = await child.send({
      targetSessionId: parent.sessionName,
      content: "The build server is down; pause the deploy.",
      urgent: true,
    });
    expect(urgent.status).toBe(200);
    const [message] = await deliveredMessages(parent.stub);
    expect(message!.content).toContain("urgent message");
    expect(JSON.parse(message!.origin_context)).toMatchObject({ urgent: true });
  });

  it("with messages off, lets an agent reach only its own parent and children", async () => {
    const sender = await sendingSession();
    const stranger = await busyRecipient(OWNER, "Unrelated");
    const child = await busyRecipient(OWNER, "Its child");
    await env.DB.prepare(
      "UPDATE sessions SET parent_session_id = ?, child_kind = 'handoff' WHERE id = ?"
    )
      .bind(sender.sessionName, child.sessionName)
      .run();

    const owner = await issueToken(OWNER, ["sessions.read"]);
    const saved = await withToken(owner, "/session-message-preferences", {
      method: "PUT",
      body: { mode: "off" },
    });
    expect(saved.status).toBe(200);
    await expect((await withToken(owner, "/session-message-preferences")).json()).resolves.toEqual({
      mode: "off",
    });

    await expectRefusal(
      await sender.send({ targetSessionId: stranger.sessionName, content: "hi" }),
      403,
      "session_messages_off"
    );
    expect((await sender.send({ targetSessionId: child.sessionName, content: "hi" })).status).toBe(
      200
    );
  });
});

describe("a person messaging a session with a token", () => {
  it("delivers as the person, uncounted, and needs collaborate access", async () => {
    const recipient = await busyRecipient();
    const writer = await issueToken(OWNER, ["sessions.read", "sessions.collaborate"]);

    const response = await withToken(
      writer,
      `/sessions/${recipient.sessionName}/session-messages`,
      {
        method: "POST",
        body: { content: "Heads up: main is frozen today.", messageId: "freeze" },
      }
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      delivery: "queued",
      recipient: { id: recipient.sessionName },
    });
    const [message] = await deliveredMessages(recipient.stub);
    expect(message!.content).toContain("[Message from a person]");
    expect(JSON.parse(message!.origin_context)).toMatchObject({
      sender: { kind: "person", userId: OWNER },
    });

    const reader = await issueToken(OWNER, ["sessions.read"]);
    const refused = await withToken(reader, `/sessions/${recipient.sessionName}/session-messages`, {
      method: "POST",
      body: { content: "hi" },
    });
    expect(refused.status).toBe(403);
  });
});
