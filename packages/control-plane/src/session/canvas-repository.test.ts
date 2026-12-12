import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeSqlStorage } from "../node/sqlite-storage";
import { CanvasRepository, type NewCanvasBoard } from "./canvas-repository";
import { initSchema } from "./schema";
import { SessionStorageIntegrityError } from "./types";

function board(overrides: Partial<NewCanvasBoard> = {}): NewCanvasBoard {
  return {
    id: "board-1",
    name: "Settings",
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    html: "<main>one</main>",
    starts: [],
    ...overrides,
  };
}

describe("CanvasRepository", () => {
  let db: DatabaseSync;
  let canvas: CanvasRepository;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    const storage = createNodeSqlStorage(db);
    initSchema(storage.sql);
    canvas = new CanvasRepository(storage.sql, storage.transactionSync);
  });

  afterEach(() => db.close());

  it("stores a new board at version 1 with nothing to undo to", () => {
    canvas.insertBoard(board({ starts: [{ name: "Signed in", hash: "#home" }] }), 100);

    expect(canvas.getBoard("board-1")).toEqual({
      id: "board-1",
      name: "Settings",
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
      version: 1,
      hasPrevious: false,
      starts: [{ name: "Signed in", hash: "#home" }],
      createdAt: 100,
      updatedAt: 100,
      html: "<main>one</main>",
    });
    expect(canvas.countBoards()).toBe(1);
  });

  it("lists boards oldest first without their HTML", () => {
    canvas.insertBoard(board({ id: "b", name: "Second" }), 200);
    canvas.insertBoard(board({ id: "a", name: "First" }), 100);

    const boards = canvas.listBoards();
    expect(boards.map((item) => item.name)).toEqual(["First", "Second"]);
    expect(boards.every((item) => !("html" in item))).toBe(true);
    expect(canvas.getBoardSummary("a")).toEqual(boards[0]);
  });

  it("answers null for a board that is not on the canvas", () => {
    expect(canvas.getBoard("missing")).toBeNull();
    expect(canvas.getBoardSummary("missing")).toBeNull();
    expect(canvas.updateBoard("missing", { name: "Renamed" }, 1)).toBe(false);
    expect(canvas.swapWithPrevious("missing", 1)).toBe(false);
    expect(canvas.deleteBoard("missing")).toBe(false);
  });

  it("changes fields without counting the version up when the HTML is absent or the same", () => {
    canvas.insertBoard(board(), 100);

    expect(canvas.updateBoard("board-1", { name: "Renamed", x: 40, width: 390 }, 200)).toBe(true);
    expect(canvas.updateBoard("board-1", { html: "<main>one</main>" }, 300)).toBe(true);

    expect(canvas.getBoard("board-1")).toMatchObject({
      name: "Renamed",
      x: 40,
      y: 0,
      width: 390,
      height: 900,
      version: 1,
      hasPrevious: false,
      html: "<main>one</main>",
      createdAt: 100,
      updatedAt: 300,
    });
  });

  it("counts the version up and keeps the replaced page when the HTML differs", () => {
    canvas.insertBoard(board(), 100);

    canvas.updateBoard("board-1", { html: "<main>two</main>", starts: [{ name: "Empty" }] }, 200);
    canvas.updateBoard("board-1", { html: "<main>three</main>" }, 300);

    expect(canvas.getBoard("board-1")).toMatchObject({
      version: 3,
      hasPrevious: true,
      html: "<main>three</main>",
      starts: [{ name: "Empty" }],
    });
    expect(db.prepare("SELECT previous_html FROM canvas_boards").get()).toEqual({
      previous_html: "<main>two</main>",
    });
  });

  it("swaps a board with its previous page as a new version, and back again", () => {
    canvas.insertBoard(board(), 100);
    expect(canvas.swapWithPrevious("board-1", 150)).toBe(false);
    canvas.updateBoard("board-1", { html: "<main>two</main>" }, 200);

    expect(canvas.swapWithPrevious("board-1", 300)).toBe(true);
    expect(canvas.getBoard("board-1")).toMatchObject({
      version: 3,
      hasPrevious: true,
      html: "<main>one</main>",
      updatedAt: 300,
    });

    expect(canvas.swapWithPrevious("board-1", 400)).toBe(true);
    expect(canvas.getBoard("board-1")).toMatchObject({
      version: 4,
      html: "<main>two</main>",
      updatedAt: 400,
    });
  });

  it("lists only the comments written on each board's current version", () => {
    canvas.insertBoard(board(), 100);
    canvas.insertBoard(board({ id: "board-2" }), 100);
    const comment = {
      boardId: "board-1",
      boardVersion: 1,
      anchor: { selector: "main:nth-of-type(1)", area: { x: 4, y: 8, w: 100, h: 40 } },
      body: "Tighten this",
      authorId: "participant-1",
      messageId: "message-1",
    };
    canvas.insertComment({ id: "c-1", ...comment }, 500);
    canvas.insertComment({ id: "c-2", ...comment, boardId: "board-2", anchor: {} }, 400);

    expect(canvas.listCommentsOnCurrentVersions()).toEqual([
      { id: "c-2", ...comment, boardId: "board-2", anchor: {}, createdAt: 400 },
      { id: "c-1", ...comment, createdAt: 500 },
    ]);

    canvas.updateBoard("board-1", { html: "<main>two</main>" }, 600);
    expect(canvas.listCommentsOnCurrentVersions().map((item) => item.id)).toEqual(["c-2"]);
  });

  it("removes a board together with its comments and leaves other boards alone", () => {
    canvas.insertBoard(board(), 100);
    canvas.insertBoard(board({ id: "board-2" }), 100);
    for (const [id, boardId] of [
      ["c-1", "board-1"],
      ["c-2", "board-2"],
    ] as const) {
      canvas.insertComment(
        { id, boardId, boardVersion: 1, anchor: {}, body: "Note", authorId: "p", messageId: "m" },
        200
      );
    }

    expect(canvas.deleteBoard("board-1")).toBe(true);

    expect(canvas.listBoards().map((item) => item.id)).toEqual(["board-2"]);
    expect(db.prepare("SELECT id FROM canvas_comments").all()).toEqual([{ id: "c-2" }]);
  });

  it("does not keep a comment whose board has been removed", () => {
    canvas.insertComment(
      {
        id: "c-1",
        boardId: "gone",
        boardVersion: 1,
        anchor: {},
        body: "Note",
        authorId: "p",
        messageId: "m",
      },
      200
    );

    expect(db.prepare("SELECT COUNT(*) AS n FROM canvas_comments").get()).toEqual({ n: 0 });
  });

  it.each([
    ["start points that are not JSON", "UPDATE canvas_boards SET starts = 'not json'"],
    ["start points of the wrong shape", `UPDATE canvas_boards SET starts = '[{"hash":"#a"}]'`],
    ["a version below 1", "UPDATE canvas_boards SET version = 0"],
  ])("refuses a stored board with %s", (_case, corrupt) => {
    canvas.insertBoard(board(), 100);
    db.exec(corrupt);

    expect(() => canvas.listBoards()).toThrow(SessionStorageIntegrityError);
    expect(() => canvas.getBoard("board-1")).toThrow(SessionStorageIntegrityError);
  });

  it("refuses a stored comment whose anchor is malformed", () => {
    canvas.insertBoard(board(), 100);
    canvas.insertComment(
      {
        id: "c-1",
        boardId: "board-1",
        boardVersion: 1,
        anchor: {},
        body: "Note",
        authorId: "p",
        messageId: "m",
      },
      200
    );
    db.exec(`UPDATE canvas_comments SET anchor = '{"selector":"body { color: red }"}'`);

    expect(() => canvas.listCommentsOnCurrentVersions()).toThrow(SessionStorageIntegrityError);
  });
});
