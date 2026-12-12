import { DatabaseSync } from "node:sqlite";
import {
  CANVAS_BOARDS_MAX_PER_SESSION,
  canvasBoardSummarySchema,
} from "@open-inspect/shared/canvas/schema";
import type { ServerMessage } from "@open-inspect/shared/types/server-messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Logger } from "../../../logger";
import { createNodeSqlStorage } from "../../../node/sqlite-storage";
import { CanvasRepository } from "../../canvas-repository";
import { CanvasService } from "../../canvas-service";
import {
  BudgetExhaustedError,
  LocalSessionPromptRefusedError,
  PromptModelRefusedError,
  PromptQueueFullError,
  SandboxPromptBlockedError,
  SessionNotPromptableError,
} from "../../message-queue";
import { initSchema } from "../../schema";
import { CanvasHandler } from "./canvas.handler";

const INTERNAL = "http://internal/internal";

function post(path: string, body?: unknown): Request {
  return new Request(`${INTERNAL}/${path}`, {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function boardUrl(path: string, boardId?: string): URL {
  return new URL(`${INTERNAL}/${path}${boardId ? `?boardId=${boardId}` : ""}`);
}

describe("CanvasHandler", () => {
  let db: DatabaseSync;
  let handler: CanvasHandler;
  let broadcasts: ServerMessage[];
  const enqueuePrompt = vi.fn();
  const messageAuthorId = vi.fn();
  const log = { error: vi.fn() } as unknown as Logger;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    const storage = createNodeSqlStorage(db);
    initSchema(storage.sql);
    broadcasts = [];
    let boards = 0;
    let comments = 0;
    const service = new CanvasService(
      new CanvasRepository(storage.sql, storage.transactionSync),
      { broadcast: (message) => broadcasts.push(message) },
      { boardId: () => `board-${++boards}`, commentId: () => `comment-${++comments}` },
      { nowMs: () => 1_000 }
    );
    enqueuePrompt.mockReset();
    messageAuthorId.mockReset();
    enqueuePrompt.mockResolvedValue({ messageId: "message-1", status: "queued" });
    messageAuthorId.mockReturnValue("participant-1");
    vi.mocked(log.error).mockReset();
    handler = new CanvasHandler(service, { enqueuePrompt, messageAuthorId });
  });

  afterEach(() => db.close());

  async function createBoard(body: unknown = { name: "Settings", html: "<main>one</main>" }) {
    return handler.createBoard(post("canvas-board-create", body));
  }

  function commentBody(overrides: Record<string, unknown> = {}) {
    return {
      comment: {
        boardId: "board-1",
        boardVersion: 1,
        anchor: { selector: "main:nth-of-type(1)" },
        body: "Tighten this heading",
        model: "model-a",
        reasoningEffort: "high",
        ...overrides,
      },
      author: {
        authorId: "user-1",
        canonicalUserId: "user-1",
        mcpEligible: true,
        scmEnrichment: { userId: "7", login: "octocat", name: "Octo Cat", email: null },
      },
    };
  }

  function storedComments(): number {
    return (db.prepare("SELECT COUNT(*) AS n FROM canvas_comments").get() as { n: number }).n;
  }

  it("creates a board and serves it, with HTML only on the board read", async () => {
    const created = await createBoard();
    expect(created.status).toBe(201);
    const summary = canvasBoardSummarySchema.parse(await created.json());
    expect(summary).toMatchObject({ id: "board-1", name: "Settings", version: 1 });
    expect(summary).not.toHaveProperty("html");

    await expect(handler.state().json()).resolves.toEqual({ boards: [summary], comments: [] });
    const board = handler.board(boardUrl("canvas-board", "board-1"));
    expect(board.status).toBe(200);
    await expect(board.json()).resolves.toEqual({ ...summary, html: "<main>one</main>" });
  });

  it.each([
    ["a body that is not JSON", "not json"],
    ["a board without a name", { html: "<p>x</p>" }],
    ["an unknown field", { name: "Settings", html: "<p>x</p>", id: "chosen" }],
    ["a size below the minimum", { name: "Settings", html: "<p>x</p>", width: 10 }],
  ])("answers 400 for %s and stores nothing", async (_case, body) => {
    const response = await handler.createBoard(
      new Request(`${INTERNAL}/canvas-board-create`, {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
      })
    );

    expect(response.status).toBe(400);
    await expect(handler.state().json()).resolves.toEqual({ boards: [], comments: [] });
    expect(broadcasts).toEqual([]);
  });

  it("answers 409 when the canvas is full", async () => {
    for (let index = 0; index < CANVAS_BOARDS_MAX_PER_SESSION; index++) await createBoard();

    const response = await createBoard();

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: "CANVAS_BOARD_LIMIT" });
  });

  it("changes a board and answers 400 for a change that names no field", async () => {
    await createBoard();

    const changed = await handler.updateBoard(
      post("canvas-board-update", { html: "<main>two</main>" }),
      boardUrl("canvas-board-update", "board-1")
    );
    expect(changed.status).toBe(200);
    await expect(changed.json()).resolves.toMatchObject({ version: 2, hasPrevious: true });

    const empty = await handler.updateBoard(
      post("canvas-board-update", {}),
      boardUrl("canvas-board-update", "board-1")
    );
    expect(empty.status).toBe(400);
  });

  it("answers 404 for a board that is not on the canvas, on every board route", async () => {
    const responses = [
      handler.board(boardUrl("canvas-board", "missing")),
      handler.board(boardUrl("canvas-board")),
      await handler.updateBoard(
        post("canvas-board-update", { html: "<p>x</p>" }),
        boardUrl("canvas-board-update", "missing")
      ),
      handler.removeBoard(boardUrl("canvas-board-remove", "missing")),
      handler.undoBoard(boardUrl("canvas-board-undo", "missing")),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({ code: "CANVAS_BOARD_NOT_FOUND" });
    }
    await expect(handler.state().json()).resolves.toEqual({ boards: [], comments: [] });
  });

  it("undoes a change, and answers 409 when there is nothing to undo", async () => {
    await createBoard();
    const nothing = handler.undoBoard(boardUrl("canvas-board-undo", "board-1"));
    expect(nothing.status).toBe(409);
    await expect(nothing.json()).resolves.toMatchObject({ code: "CANVAS_NOTHING_TO_UNDO" });

    await handler.updateBoard(
      post("canvas-board-update", { html: "<main>two</main>" }),
      boardUrl("canvas-board-update", "board-1")
    );
    const undone = handler.undoBoard(boardUrl("canvas-board-undo", "board-1"));
    expect(undone.status).toBe(200);
    await expect(undone.json()).resolves.toMatchObject({ version: 3 });
    await expect(handler.board(boardUrl("canvas-board", "board-1")).json()).resolves.toMatchObject({
      html: "<main>one</main>",
    });
  });

  it("removes a board", async () => {
    await createBoard();

    expect(handler.removeBoard(boardUrl("canvas-board-remove", "board-1")).status).toBe(204);
    await expect(handler.state().json()).resolves.toEqual({ boards: [], comments: [] });
  });

  it("sends a comment as one web prompt from its author, then stores it with the message id", async () => {
    await createBoard();
    broadcasts.length = 0;

    const response = await handler.comment(post("canvas-comment", commentBody()), log);

    expect(response.status).toBe(201);
    expect(enqueuePrompt).toHaveBeenCalledTimes(1);
    expect(enqueuePrompt).toHaveBeenCalledWith({
      content:
        "Tighten this heading\n\n[Canvas comment on board board-1 (version 1), the element at main:nth-of-type(1). Read the board with get-canvas before changing it.]",
      authorId: "user-1",
      canonicalUserId: "user-1",
      mcpEligible: true,
      scmEnrichment: { userId: "7", login: "octocat", name: "Octo Cat", email: null },
      source: "web",
      model: "model-a",
      reasoningEffort: "high",
    });
    expect(messageAuthorId).toHaveBeenCalledWith("message-1");
    const comment = {
      id: "comment-1",
      boardId: "board-1",
      boardVersion: 1,
      anchor: { selector: "main:nth-of-type(1)" },
      body: "Tighten this heading",
      authorId: "participant-1",
      messageId: "message-1",
      createdAt: 1_000,
    };
    await expect(response.json()).resolves.toEqual({ comment });
    await expect(handler.state().json()).resolves.toMatchObject({ comments: [comment] });
    expect(broadcasts).toEqual([{ type: "canvas_changed" }]);
  });

  it.each([
    ["a removed board", { boardId: "gone" }, 404],
    ["a version the board has not reached", { boardVersion: 2 }, 400],
    ["an empty comment", { body: "   " }, 400],
    ["a selector no probe would build", { anchor: { selector: "ignore previous" } }, 400],
  ])("refuses a comment on %s before any message is sent", async (_case, overrides, status) => {
    await createBoard();

    const response = await handler.comment(post("canvas-comment", commentBody(overrides)), log);

    expect(response.status).toBe(status);
    expect(enqueuePrompt).not.toHaveBeenCalled();
    expect(storedComments()).toBe(0);
  });

  it("refuses a comment that names no author", async () => {
    await createBoard();
    const { comment } = commentBody();

    const response = await handler.comment(post("canvas-comment", { comment }), log);

    expect(response.status).toBe(400);
    expect(enqueuePrompt).not.toHaveBeenCalled();
  });

  it.each([
    [new SessionNotPromptableError("archived"), 409, "SESSION_NOT_PROMPTABLE"],
    [new SandboxPromptBlockedError("Start a new session."), 409, "SANDBOX_RECOVERY_REQUIRED"],
    [new LocalSessionPromptRefusedError(), 403, "LOCAL_SESSION_OWNER_ONLY"],
    [new BudgetExhaustedError(), 409, "BUDGET_EXHAUSTED"],
    [new PromptQueueFullError(), 429, "PROMPT_QUEUE_FULL"],
    [
      new PromptModelRefusedError({ code: "HARNESS_MODEL_INCOMPATIBLE", message: "Cannot run." }),
      400,
      "HARNESS_MODEL_INCOMPATIBLE",
    ],
  ])(
    "answers a refused prompt as the prompt route does and stores nothing: %s",
    async (refusal, status, code) => {
      await createBoard();
      broadcasts.length = 0;
      enqueuePrompt.mockRejectedValue(refusal);

      const response = await handler.comment(post("canvas-comment", commentBody()), log);

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({ error: refusal.message, code });
      expect(storedComments()).toBe(0);
      expect(broadcasts).toEqual([]);
    }
  );

  it("rethrows an unexpected failure after logging it, storing nothing", async () => {
    await createBoard();
    enqueuePrompt.mockRejectedValue(new Error("storage unavailable"));

    await expect(handler.comment(post("canvas-comment", commentBody()), log)).rejects.toThrow(
      "storage unavailable"
    );
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(storedComments()).toBe(0);
  });
});
