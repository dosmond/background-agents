import { describe, expect, it, vi } from "vitest";
import { createTestBackgroundTasks } from "../background-tasks.test-support";
import { createLogger } from "../logger";
import { createMockSession } from "../sandbox/lifecycle/test-helpers";
import type { ArtifactRepository } from "./artifact-repository";
import type { MessageRepository } from "./message-repository";
import type { SessionRuntimeClient } from "./runtime-client";
import type { SessionCoreRepository } from "./session-core-repository";
import type { SessionMessenger } from "./messenger";
import { SessionStatusService } from "./session-status-service";

function harness() {
  const repository = {
    getSession: () => createMockSession(),
    updateSessionStatus: vi.fn(),
  };
  const statusProjection = { project: vi.fn(async () => true) };
  const service = new SessionStatusService(
    createTestBackgroundTasks(),
    createLogger("control-plane"),
    repository as unknown as SessionCoreRepository,
    {} as MessageRepository,
    {} as ArtifactRepository,
    { getSessionTotals: vi.fn() },
    { broadcast: vi.fn(), sendToSandbox: vi.fn() } as SessionMessenger,
    { finalizeChildAdmission: vi.fn(), updateMetrics: vi.fn() },
    statusProjection,
    { fetch: vi.fn() } as SessionRuntimeClient
  );
  return { service, repository, statusProjection };
}

describe("SessionStatusService.transition", () => {
  it("keeps local write failures as promise rejections", async () => {
    const h = harness();
    h.repository.updateSessionStatus.mockImplementation(() => {
      throw new Error("local status write failed");
    });

    await expect(h.service.transition("archived")).rejects.toThrow("local status write failed");
    expect(h.statusProjection.project).not.toHaveBeenCalled();
  });
});

describe("SessionStatusService.beginTransition", () => {
  it("throws a local write failure synchronously without starting projection", () => {
    const h = harness();
    h.repository.updateSessionStatus.mockImplementation(() => {
      throw new Error("local status write failed");
    });

    expect(() => h.service.beginTransition("archived")).toThrow("local status write failed");
    expect(h.statusProjection.project).not.toHaveBeenCalled();
  });
});

describe("SessionStatusService.reconcileAfterExecution", () => {
  it("projects a finished turn's metrics even when a queued prompt keeps the session active", async () => {
    const backgroundTasks = createTestBackgroundTasks();
    const failedTurn = { messageId: "m-1", failedAt: 10, reason: "Stopped", costUsd: 0.5 };
    const updateMetrics = vi.fn(async () => true);
    const service = new SessionStatusService(
      backgroundTasks,
      createLogger("control-plane"),
      {
        getSession: () => createMockSession({ status: "active" }),
        updateSessionStatus: vi.fn(),
        listDailyCosts: () => [],
      } as unknown as SessionCoreRepository,
      {
        getPendingOrProcessingCount: () => 1,
        getMessageCount: () => 2,
        getActiveDurationMs: () => 0,
        listDailyTurnOutcomes: () => [],
        listFailedTurns: () => [failedTurn],
      } as unknown as MessageRepository,
      { listArtifacts: () => [] } as unknown as ArtifactRepository,
      {
        getSessionTotals: () => ({
          rowCount: 0,
          inputTokens: null,
          outputTokens: null,
          reasoningTokens: null,
          cacheReadTokens: null,
          cacheWriteTokens: null,
          totalTokens: null,
        }),
      },
      { broadcast: vi.fn(), sendToSandbox: vi.fn() } as SessionMessenger,
      { finalizeChildAdmission: vi.fn(), updateMetrics },
      { project: vi.fn(async () => true) },
      { fetch: vi.fn() } as SessionRuntimeClient
    );

    await service.reconcileAfterExecution(false);
    await backgroundTasks.settle();

    expect(updateMetrics).toHaveBeenCalledTimes(1);
    expect(updateMetrics).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ failedTurns: [failedTurn] })
    );
  });
});

describe("SessionStatusService transition observer", () => {
  function observed(current: "active" | "completed") {
    const onTransition = vi.fn();
    const service = new SessionStatusService(
      createTestBackgroundTasks(),
      createLogger("control-plane"),
      {
        getSession: () => createMockSession({ status: current }),
        updateSessionStatus: vi.fn(),
      } as unknown as SessionCoreRepository,
      {} as MessageRepository,
      {} as ArtifactRepository,
      { getSessionTotals: vi.fn() },
      { broadcast: vi.fn(), sendToSandbox: vi.fn() } as SessionMessenger,
      { finalizeChildAdmission: vi.fn(), updateMetrics: vi.fn() },
      { project: vi.fn(async () => true) },
      { fetch: vi.fn() } as SessionRuntimeClient,
      onTransition
    );
    return { service, onTransition };
  }

  it("reports a committed change with the status it left", () => {
    const { service, onTransition } = observed("active");
    void service.beginTransition("failed");
    expect(onTransition).toHaveBeenCalledWith("failed", "active");
  });

  it("stays quiet when the status does not change or the person cancels", async () => {
    const { service, onTransition } = observed("completed");
    await service.transition("completed");
    await service.close("cancelled", () => {});
    expect(onTransition).not.toHaveBeenCalled();
  });
});

describe("SessionStatusService child results", () => {
  const report = {
    terminalMessageId: "child-msg-1",
    outcome: "completed" as const,
    reply: "Done.",
    replyLength: 5,
    failureReason: null,
    personPrompted: false,
    authorUserId: "user-1",
  };

  function child(parentSessionId: string | null, describeRun = vi.fn(() => report)) {
    const backgroundTasks = createTestBackgroundTasks();
    const fetch = vi.fn(
      async (_sessionId: string, _path: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }))
    );
    const service = new SessionStatusService(
      backgroundTasks,
      createLogger("control-plane"),
      {
        getSession: () =>
          createMockSession({ status: "active", parent_session_id: parentSessionId }),
        updateSessionStatus: vi.fn(),
        listDailyCosts: () => [],
      } as unknown as SessionCoreRepository,
      {
        getMessageCount: () => 1,
        getActiveDurationMs: () => 0,
        listDailyTurnOutcomes: () => [],
        listFailedTurns: () => [],
      } as unknown as MessageRepository,
      { listArtifacts: () => [] } as unknown as ArtifactRepository,
      { getSessionTotals: () => ({}) as never },
      { broadcast: vi.fn(), sendToSandbox: vi.fn() } as SessionMessenger,
      { finalizeChildAdmission: vi.fn(), updateMetrics: vi.fn() },
      { project: vi.fn(async () => true) },
      { fetch } as unknown as SessionRuntimeClient,
      () => {},
      describeRun
    );
    const sentBodies = async () => {
      await backgroundTasks.settle();
      return fetch.mock.calls.map(([, , init]) => JSON.parse(String(init?.body)));
    };
    return { service, describeRun, sentBodies };
  }

  it("sends the finished run to the parent with the status update that ends it", async () => {
    const h = child("parent-1");
    await h.service.transition("completed");
    const [body] = await h.sentBodies();
    expect(body).toMatchObject({ status: "completed", result: report });
  });

  it("reports nothing for a session without a parent, or a cancel", async () => {
    const topLevel = child(null);
    await topLevel.service.transition("completed");
    expect(topLevel.describeRun).not.toHaveBeenCalled();

    const cancelled = child("parent-1");
    await cancelled.service.close("cancelled", () => {});
    const [body] = await cancelled.sentBodies();
    expect(body.status).toBe("cancelled");
    expect(body).not.toHaveProperty("result");
    expect(cancelled.describeRun).not.toHaveBeenCalled();
  });

  it("still sends the status update when the run cannot be described", async () => {
    const h = child(
      "parent-1",
      vi.fn((): typeof report => {
        throw new Error("storage read failed");
      })
    );
    await h.service.transition("failed");
    const [body] = await h.sentBodies();
    expect(body.status).toBe("failed");
    expect(body).not.toHaveProperty("result");
  });
});
