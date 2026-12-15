import { describe, it, expect, vi } from "vitest";
import {
  initNamedSession,
  queryDO,
  seedMessage,
  openClientWs,
  openSandboxWs,
  seedSandboxAuth,
  collectMessages,
  closeWebSocket,
} from "./helpers";

async function participantIdOf(stub: DurableObjectStub): Promise<string> {
  const [{ id }] = await queryDO<{ id: string }>(
    stub,
    "SELECT id FROM participants WHERE user_id = 'user-1'"
  );
  return id;
}

async function statusOf(stub: DurableObjectStub, messageId: string): Promise<string | undefined> {
  const rows = await queryDO<{ status: string }>(
    stub,
    "SELECT status FROM messages WHERE id = ?",
    messageId
  );
  return rows[0]?.status;
}

describe("send a queued prompt now", () => {
  it("stops the turn in progress and runs the chosen prompt ahead of older ones", async () => {
    const name = `send-now-running-${Date.now()}`;
    const { stub } = await initNamedSession(name);
    const sandboxAuth = { authToken: "sb-tok-send-now", sandboxId: "sb-send-now-1" };
    await seedSandboxAuth(stub, sandboxAuth);
    const authorId = await participantIdOf(stub);
    const now = Date.now();
    await seedMessage(stub, {
      id: "running",
      authorId,
      content: "Long task",
      source: "web",
      status: "processing",
      createdAt: now - 3000,
      startedAt: now - 2500,
    });
    await seedMessage(stub, {
      id: "older",
      authorId,
      content: "Queued first",
      source: "web",
      status: "pending",
      createdAt: now - 2000,
    });
    await seedMessage(stub, {
      id: "urgent",
      authorId,
      content: "Queued second, but needed now",
      source: "web",
      status: "pending",
      createdAt: now - 1000,
    });

    const { ws: sandboxWs } = await openSandboxWs(name, sandboxAuth);
    sandboxWs?.accept();
    const sandboxCommands = sandboxWs
      ? collectMessages(sandboxWs, { until: (msg) => msg.type === "stop", timeoutMs: 3000 })
      : Promise.resolve([]);
    const { ws: clientWs } = await openClientWs(name, { subscribe: true });
    const replies = collectMessages(clientWs, {
      until: (msg) => msg.type === "prompt_sent_now",
      timeoutMs: 3000,
    });

    const clientRequestId = crypto.randomUUID();
    clientWs.send(
      JSON.stringify({ type: "send_prompt_now", messageId: "urgent", clientRequestId })
    );

    expect((await replies).find((msg) => msg.type === "prompt_sent_now")).toMatchObject({
      clientRequestId,
      messageId: "urgent",
    });
    // The turn in progress is stopped as Stop would, and the sandbox is told to stop it.
    expect(await statusOf(stub, "running")).toBe("failed");
    expect((await sandboxCommands).some((msg) => msg.type === "stop")).toBe(true);

    // Once the sandbox confirms the stop, the chosen prompt runs, not the older one.
    await stub.fetch("http://internal/internal/sandbox-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "execution_complete",
        messageId: "running",
        success: false,
        sandboxId: sandboxAuth.sandboxId,
        timestamp: Date.now() / 1000,
      }),
    });
    expect(await statusOf(stub, "urgent")).toBe("processing");
    expect(await statusOf(stub, "older")).toBe("pending");

    await closeWebSocket(clientWs);
    if (sandboxWs) await closeWebSocket(sandboxWs);
  });

  it("runs the chosen prompt straight away when nothing is running", async () => {
    const name = `send-now-idle-${Date.now()}`;
    const { stub } = await initNamedSession(name);
    const sandboxAuth = { authToken: "sb-tok-send-now-idle", sandboxId: "sb-send-now-idle" };
    await seedSandboxAuth(stub, sandboxAuth);
    const { ws: sandboxWs } = await openSandboxWs(name, sandboxAuth);
    sandboxWs?.accept();
    const authorId = await participantIdOf(stub);
    const now = Date.now();
    await seedMessage(stub, {
      id: "older",
      authorId,
      content: "Queued first",
      source: "web",
      status: "pending",
      createdAt: now - 2000,
    });
    await seedMessage(stub, {
      id: "urgent",
      authorId,
      content: "Queued second",
      source: "web",
      status: "pending",
      createdAt: now - 1000,
    });

    const { ws: clientWs } = await openClientWs(name, { subscribe: true });
    const replies = collectMessages(clientWs, {
      until: (msg) => msg.type === "prompt_sent_now",
      timeoutMs: 3000,
    });
    clientWs.send(
      JSON.stringify({
        type: "send_prompt_now",
        messageId: "urgent",
        clientRequestId: crypto.randomUUID(),
      })
    );
    await replies;

    // The reply comes as soon as the prompt is first in line; dispatch follows.
    await vi.waitFor(async () => expect(await statusOf(stub, "urgent")).toBe("processing"));
    expect(await statusOf(stub, "older")).toBe("pending");

    await closeWebSocket(clientWs);
    if (sandboxWs) await closeWebSocket(sandboxWs);
  });

  it("refuses a prompt that is no longer queued and leaves the running turn alone", async () => {
    const name = `send-now-gone-${Date.now()}`;
    const { stub } = await initNamedSession(name);
    const authorId = await participantIdOf(stub);
    await seedMessage(stub, {
      id: "running",
      authorId,
      content: "Long task",
      source: "web",
      status: "processing",
      createdAt: Date.now() - 2000,
      startedAt: Date.now() - 1500,
    });

    const { ws: clientWs } = await openClientWs(name, { subscribe: true });
    const replies = collectMessages(clientWs, {
      until: (msg) => msg.type === "error",
      timeoutMs: 3000,
    });
    const clientRequestId = crypto.randomUUID();
    // A prompt that already started is not queued any more.
    clientWs.send(
      JSON.stringify({ type: "send_prompt_now", messageId: "running", clientRequestId })
    );

    expect((await replies).find((msg) => msg.type === "error")).toMatchObject({
      code: "PROMPT_NOT_PENDING",
      clientRequestId,
    });
    expect(await statusOf(stub, "running")).toBe("processing");

    await closeWebSocket(clientWs);
  });

  it("runs the chosen prompt straight away over HTTP when nothing is running", async () => {
    const name = `send-now-http-${Date.now()}`;
    const { stub } = await initNamedSession(name);
    const sandboxAuth = { authToken: "sb-tok-send-now-http", sandboxId: "sb-send-now-http" };
    await seedSandboxAuth(stub, sandboxAuth);
    const { ws: sandboxWs } = await openSandboxWs(name, sandboxAuth);
    sandboxWs?.accept();
    const authorId = await participantIdOf(stub);
    const now = Date.now();
    for (const [id, createdAt] of [
      ["older", now - 2000],
      ["urgent", now - 1000],
    ] as const) {
      await seedMessage(stub, {
        id,
        authorId,
        content: id,
        source: "web",
        status: "pending",
        createdAt,
      });
    }

    const response = await stub.fetch("http://internal/internal/send-prompt-now", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: "urgent" }),
    });
    expect(response.status).toBe(200);
    // The HTTP answer waits for dispatch, unlike the WebSocket's reply.
    expect(await statusOf(stub, "urgent")).toBe("processing");
    expect(await statusOf(stub, "older")).toBe("pending");

    if (sandboxWs) await closeWebSocket(sandboxWs);
  });
});
