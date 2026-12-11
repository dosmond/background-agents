import { TEST_MODELS } from "@open-inspect/shared/models";
import {
  childResultOriginSchema,
  type ChildSessionKind,
} from "@open-inspect/shared/types/child-results";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionIndexStore } from "../../src/db/session-index";
import { cleanD1Tables } from "./cleanup";
import { initNamedSessionDO, queryDO, seedEvents, seedMessage } from "./helpers";

/**
 * An owned child's finished run reaches its parent's prompt queue on its own, between two real
 * session Durable Objects: the child describes the run when its turn settles and the parent
 * queues it once.
 */
describe("child results flow back to the parent", () => {
  beforeEach(cleanD1Tables);

  const unique = (prefix: string) =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  async function indexRow(
    id: string,
    parentSessionId: string | null,
    childKind?: ChildSessionKind
  ): Promise<void> {
    const now = Date.now();
    await new SessionIndexStore(env.DB).create({
      id,
      ownerTeamId: null,
      visibility: "workspace",
      title: parentSessionId ? "Fix the flaky test" : "Parent",
      repoOwner: "acme",
      repoName: "web-app",
      model: TEST_MODELS.default,
      reasoningEffort: null,
      baseBranch: null,
      status: "active",
      parentSessionId,
      spawnSource: parentSessionId ? "agent" : "user",
      childKind,
      spawnDepth: parentSessionId ? 1 : 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  /** A parent mid-turn, so a forwarded result waits in its queue instead of dispatching. */
  async function busyParent() {
    const parentName = unique("parent");
    await indexRow(parentName, null);
    const { stub } = await initNamedSessionDO(parentName, {
      repoOwner: "acme",
      repoName: "web-app",
      userId: "user-1",
    });
    const [owner] = await queryDO<{ id: string }>(
      stub,
      "SELECT id FROM participants WHERE role = 'owner'"
    );
    await seedMessage(stub, {
      id: `parent-turn-${parentName}`,
      authorId: owner!.id,
      content: "Spawn a child to fix the test",
      source: "web",
      status: "processing",
      createdAt: Date.now() - 1000,
      startedAt: Date.now() - 900,
    });
    await queryDO(stub, "UPDATE session SET status = 'active'");
    return { parentName, parentStub: stub };
  }

  /** A child running its first prompt, which the parent's agent sent. */
  async function runningChild(parentName: string, kind: ChildSessionKind = "owned") {
    const childName = unique("child");
    await indexRow(childName, parentName, kind);
    const { stub } = await initNamedSessionDO(childName, {
      repoOwner: "acme",
      repoName: "web-app",
      userId: "user-1",
      parentSessionId: parentName,
      spawnSource: "agent",
      spawnDepth: 1,
    });
    const [owner] = await queryDO<{ id: string }>(
      stub,
      "SELECT id FROM participants WHERE role = 'owner'"
    );
    return { childName, childStub: stub, ownerId: owner!.id };
  }

  async function finishTurn(
    child: Awaited<ReturnType<typeof runningChild>>,
    options: { messageId: string; reply: string; personToo?: boolean }
  ) {
    const { childStub, ownerId } = child;
    const startedAt = Date.now() - 500;
    if (options.personToo) {
      // A person's message, queued while the agent's prompt was still running.
      await seedMessage(childStub, {
        id: `${options.messageId}-person`,
        authorId: ownerId,
        content: "Also update the changelog",
        source: "web",
        status: "completed",
        createdAt: startedAt - 200,
        startedAt: startedAt - 200,
      });
      await queryDO(
        childStub,
        "UPDATE messages SET completed_at = ? WHERE id = ?",
        startedAt - 10,
        `${options.messageId}-person`
      );
    }
    await seedMessage(childStub, {
      id: options.messageId,
      authorId: ownerId,
      content: "Fix the flaky test",
      source: "agent",
      status: "processing",
      createdAt: startedAt - (options.personToo ? 300 : 0),
      startedAt,
    });
    await seedEvents(childStub, [
      {
        id: `token-${options.messageId}`,
        type: "token",
        data: JSON.stringify({ content: options.reply }),
        messageId: options.messageId,
        createdAt: Date.now(),
      },
    ]);
    await queryDO(childStub, "UPDATE session SET status = 'active'");
    const response = await childStub.fetch("http://internal/internal/sandbox-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "execution_complete",
        messageId: options.messageId,
        success: true,
        sandboxId: "sb-child",
        timestamp: Date.now() / 1000,
      }),
    });
    expect(response.status).toBe(200);
  }

  type ParentMessage = {
    id: string;
    source: string;
    status: string;
    content: string;
    client_request_id: string | null;
    origin_context: string | null;
  };

  const childResults = (parentStub: DurableObjectStub) =>
    queryDO<ParentMessage>(
      parentStub,
      `SELECT id, source, status, content, client_request_id, origin_context
       FROM messages WHERE source = 'child_result' ORDER BY created_at`
    );

  it("queues an owned child's reply into the busy parent once", async () => {
    const { parentName, parentStub } = await busyParent();
    const child = await runningChild(parentName);

    await finishTurn(child, {
      messageId: "child-turn-1",
      reply: "Fixed: the test awaited a timer.",
    });

    await vi.waitFor(async () => expect(await childResults(parentStub)).toHaveLength(1));
    const [queued] = await childResults(parentStub);
    // The parent is mid-turn, so the result waits its turn like any queued prompt.
    expect(queued!.status).toBe("pending");
    expect(queued!.client_request_id).toBe(`child-result:${child.childName}:child-turn-1`);
    expect(queued!.content).toContain(
      `[Child session result] "Fix the flaky test" (${child.childName}) finished.`
    );
    expect(queued!.content).toContain("Fixed: the test awaited a timer.");
    expect(childResultOriginSchema.parse(JSON.parse(queued!.origin_context!))).toEqual({
      kind: "child_result",
      childSessionId: child.childName,
      childTitle: "Fix the flaky test",
      terminalMessageId: "child-turn-1",
      outcome: "completed",
      personPrompted: false,
      truncated: false,
    });

    // The same status update arriving again (a retry, or a restarted child reporting the same
    // run) finds the message already queued.
    const [, , redelivered] = await Promise.all(
      [1, 2, 3].map(() =>
        parentStub.fetch("http://internal/internal/child-session-update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            childSessionId: child.childName,
            status: "completed",
            title: "Fix the flaky test",
            result: {
              terminalMessageId: "child-turn-1",
              outcome: "completed",
              reply: "Fixed: the test awaited a timer.",
              replyLength: 32,
              failureReason: null,
              personPrompted: false,
              authorUserId: "user-1",
            },
          }),
        })
      )
    );
    expect(redelivered!.status).toBe(200);
    await expect(redelivered!.json()).resolves.toMatchObject({
      result: { kind: "duplicate", messageId: queued!.id },
    });
    expect(await childResults(parentStub)).toHaveLength(1);
  });

  it("says when a person prompted the child during the run", async () => {
    const { parentName, parentStub } = await busyParent();
    const child = await runningChild(parentName);

    await finishTurn(child, { messageId: "child-turn-2", reply: "Done.", personToo: true });

    await vi.waitFor(async () => expect(await childResults(parentStub)).toHaveLength(1));
    const [queued] = await childResults(parentStub);
    expect(queued!.content).toContain("A person (not you) also sent this child a message");
    expect(JSON.parse(queued!.origin_context!)).toMatchObject({ personPrompted: true });
  });

  it("forwards nothing for an empty reply or a handoff child", async () => {
    const { parentName, parentStub } = await busyParent();
    const silent = await runningChild(parentName);
    const handoff = await runningChild(parentName, "handoff");

    await finishTurn(silent, { messageId: "child-silent", reply: "   " });
    await finishTurn(handoff, { messageId: "child-handoff", reply: "Handed-off work is done." });

    // Both children settle and notify the parent; neither result is queued.
    await vi.waitFor(async () => {
      const statuses = await Promise.all(
        [silent.childStub, handoff.childStub].map(async (stub) => {
          const [row] = await queryDO<{ status: string }>(stub, "SELECT status FROM session");
          return row?.status;
        })
      );
      expect(statuses).toEqual(["completed", "completed"]);
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await childResults(parentStub)).toEqual([]);
  });

  it("stops forwarding once the child is handed to the person", async () => {
    const { parentName, parentStub } = await busyParent();
    const child = await runningChild(parentName);
    await new SessionIndexStore(env.DB).handOffChild(child.childName);

    await finishTurn(child, { messageId: "child-after-takeover", reply: "Work for the person." });

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await childResults(parentStub)).toEqual([]);
  });
});
