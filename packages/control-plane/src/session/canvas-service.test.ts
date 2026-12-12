import { DatabaseSync } from "node:sqlite";
import { CANVAS_BOARDS_MAX_PER_SESSION } from "@open-inspect/shared/canvas/schema";
import type { ServerMessage } from "@open-inspect/shared/types/server-messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeSqlStorage } from "../node/sqlite-storage";
import {
  CanvasBoardLimitError,
  CanvasBoardNotFoundError,
  CanvasBoardVersionUnknownError,
  CanvasNothingToUndoError,
} from "./canvas-errors";
import { CanvasRepository } from "./canvas-repository";
import { CanvasService } from "./canvas-service";
import { initSchema } from "./schema";

describe("CanvasService", () => {
  let db: DatabaseSync;
  let service: CanvasService;
  let broadcasts: ServerMessage[];
  let nowMs: number;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    const storage = createNodeSqlStorage(db);
    initSchema(storage.sql);
    broadcasts = [];
    nowMs = 1_000;
    let boards = 0;
    let comments = 0;
    service = new CanvasService(
      new CanvasRepository(storage.sql, storage.transactionSync),
      { broadcast: (message) => broadcasts.push(message) },
      { boardId: () => `board-${++boards}`, commentId: () => `comment-${++comments}` },
      { nowMs: () => nowMs }
    );
  });

  afterEach(() => db.close());

  it("creates a board at version 1 with the default size and tells clients", () => {
    const created = service.createBoard({ name: "Settings", html: "<main>one</main>" });

    expect(created).toEqual({
      id: "board-1",
      name: "Settings",
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
      version: 1,
      hasPrevious: false,
      starts: [],
      createdAt: 1_000,
      updatedAt: 1_000,
    });
    expect(service.board("board-1")).toEqual({ ...created, html: "<main>one</main>" });
    expect(broadcasts).toEqual([{ type: "canvas_changed" }]);
  });

  it("places boards saved without a position along the top row, then on a new row", () => {
    const spots = [0, 1, 2, 3, 4].map(() => {
      const { x, y } = service.createBoard({ name: "Screen", html: "<p>x</p>" });
      return { x, y };
    });

    expect(spots).toEqual([
      { x: 0, y: 0 },
      { x: 1520, y: 0 },
      { x: 3040, y: 0 },
      { x: 4560, y: 0 },
      { x: 0, y: 1020 },
    ]);
  });

  it("keeps a position the agent chose and fills in only the missing coordinate", () => {
    service.createBoard({ name: "First", html: "<p>x</p>" });

    expect(service.createBoard({ name: "Placed", html: "<p>x</p>", x: 50, y: 2000 })).toMatchObject(
      { x: 50, y: 2000 }
    );
    expect(service.createBoard({ name: "Half", html: "<p>x</p>", y: 4000 })).toMatchObject({
      x: 1520,
      y: 4000,
    });
  });

  it("refuses a board past the session's limit without storing it", () => {
    for (let index = 0; index < CANVAS_BOARDS_MAX_PER_SESSION; index++) {
      service.createBoard({ name: `Screen ${index}`, html: "<p>x</p>" });
    }
    broadcasts.length = 0;

    expect(() => service.createBoard({ name: "One more", html: "<p>x</p>" })).toThrow(
      CanvasBoardLimitError
    );
    expect(service.state().boards).toHaveLength(CANVAS_BOARDS_MAX_PER_SESSION);
    expect(broadcasts).toEqual([]);
  });

  it("counts a board's version up only when its HTML changes", () => {
    service.createBoard({ name: "Settings", html: "<main>one</main>" });
    nowMs = 2_000;

    expect(service.updateBoard("board-1", { name: "Settings · Empty" })).toMatchObject({
      name: "Settings · Empty",
      version: 1,
      hasPrevious: false,
      updatedAt: 2_000,
    });
    expect(service.updateBoard("board-1", { html: "<main>two</main>" })).toMatchObject({
      version: 2,
      hasPrevious: true,
    });
    expect(broadcasts).toHaveLength(3);
  });

  it("undoes a change as a new version, and a second undo brings the newer page back", () => {
    service.createBoard({ name: "Settings", html: "<main>one</main>" });
    service.updateBoard("board-1", { html: "<main>two</main>" });

    expect(service.undoBoard("board-1")).toMatchObject({ version: 3, hasPrevious: true });
    expect(service.board("board-1").html).toBe("<main>one</main>");
    expect(service.undoBoard("board-1")).toMatchObject({ version: 4 });
    expect(service.board("board-1").html).toBe("<main>two</main>");
  });

  it("refuses to undo a board that was never changed", () => {
    service.createBoard({ name: "Settings", html: "<main>one</main>" });
    broadcasts.length = 0;

    expect(() => service.undoBoard("board-1")).toThrow(CanvasNothingToUndoError);
    expect(broadcasts).toEqual([]);
  });

  it("refuses every operation on a board that is not on the canvas, and never creates it", () => {
    expect(() => service.board("missing")).toThrow(CanvasBoardNotFoundError);
    expect(() => service.updateBoard("missing", { html: "<p>x</p>" })).toThrow(
      CanvasBoardNotFoundError
    );
    expect(() => service.removeBoard("missing")).toThrow(CanvasBoardNotFoundError);
    expect(() => service.undoBoard("missing")).toThrow(CanvasBoardNotFoundError);
    expect(() => service.commentTarget("missing", 1)).toThrow(CanvasBoardNotFoundError);
    expect(service.state()).toEqual({ boards: [], comments: [] });
    expect(broadcasts).toEqual([]);
  });

  it("stores a comment, shows it while the board stays at that version, and tells clients", () => {
    service.createBoard({ name: "Settings", html: "<main>one</main>" });
    broadcasts.length = 0;
    nowMs = 3_000;

    expect(service.commentTarget("board-1", 1)).toMatchObject({ id: "board-1", version: 1 });
    const comment = service.recordComment({
      boardId: "board-1",
      boardVersion: 1,
      anchor: { selector: "main:nth-of-type(1)" },
      body: "Tighten this",
      authorId: "participant-1",
      messageId: "message-1",
    });

    expect(comment).toEqual({
      id: "comment-1",
      boardId: "board-1",
      boardVersion: 1,
      anchor: { selector: "main:nth-of-type(1)" },
      body: "Tighten this",
      authorId: "participant-1",
      messageId: "message-1",
      createdAt: 3_000,
    });
    expect(service.state().comments).toEqual([comment]);
    expect(broadcasts).toEqual([{ type: "canvas_changed" }]);

    service.updateBoard("board-1", { html: "<main>two</main>" });
    expect(service.state().comments).toEqual([]);
  });

  it("refuses a comment on a version the board has not reached", () => {
    service.createBoard({ name: "Settings", html: "<main>one</main>" });

    expect(() => service.commentTarget("board-1", 2)).toThrow(CanvasBoardVersionUnknownError);
  });

  it("removes a board with its comments", () => {
    service.createBoard({ name: "Settings", html: "<main>one</main>" });
    service.recordComment({
      boardId: "board-1",
      boardVersion: 1,
      anchor: {},
      body: "Note",
      authorId: "participant-1",
      messageId: "message-1",
    });
    broadcasts.length = 0;

    service.removeBoard("board-1");

    expect(service.state()).toEqual({ boards: [], comments: [] });
    expect(db.prepare("SELECT COUNT(*) AS n FROM canvas_comments").get()).toEqual({ n: 0 });
    expect(broadcasts).toEqual([{ type: "canvas_changed" }]);
  });
});
