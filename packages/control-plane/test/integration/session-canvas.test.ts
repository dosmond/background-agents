import {
  CANVAS_BOARD_REQUEST_MAX_BYTES,
  CANVAS_BOARDS_MAX_PER_SESSION,
  canvasBoardSchema,
  canvasBoardSummarySchema,
  canvasStateSchema,
  createCanvasCommentResponseSchema,
} from "@open-inspect/shared/canvas/schema";
import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CANVAS_COMMENT_REQUEST_MAX_BYTES } from "../../src/routes/session-canvas";
import { cleanD1Tables } from "./cleanup";
import {
  closeWebSocket,
  collectMessages,
  initNamedSession,
  openClientWs,
  queryDO,
  seedSandboxAuth,
  serviceFetch,
} from "./helpers";

const BASE = "https://test.local";
const VIEWER = { userId: "f".repeat(32), role: "viewer" } as const;

/** A session with a sandbox token, and helpers that draw on its canvas as that sandbox. */
async function canvasSession(label: string) {
  const sessionName = `canvas-${label}-${crypto.randomUUID()}`;
  const { stub } = await initNamedSession(sessionName);
  const auth = { authToken: `canvas-token-${label}`, sandboxId: `canvas-sandbox-${label}` };
  await seedSandboxAuth(stub, auth);
  const canvas = `${BASE}/sessions/${sessionName}/canvas`;

  function asSandbox(path: string, method: string, body?: unknown): Promise<Response> {
    return SELF.fetch(`${canvas}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${auth.authToken}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function draw(name: string, html: string) {
    const response = await asSandbox("/boards", "POST", { name, html });
    expect(response.status).toBe(201);
    return canvasBoardSummarySchema.parse(await response.json());
  }

  return { sessionName, stub, auth, canvas, asSandbox, draw };
}

describe("session canvas routes", () => {
  beforeEach(cleanD1Tables);

  it("lets the session's sandbox draw, change and remove boards, and a user read them", async () => {
    const { canvas, asSandbox, draw } = await canvasSession("draw");

    const board = await draw("Settings", "<main>one</main>");
    expect(board).toMatchObject({
      name: "Settings",
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
      version: 1,
      hasPrevious: false,
    });
    expect(board.id).toMatch(/^[0-9a-f]{16}$/);

    const changed = await asSandbox(`/boards/${board.id}`, "PUT", {
      html: "<main>two</main>",
      starts: [{ name: "Signed in", hash: "#home" }],
    });
    expect(changed.status).toBe(200);
    expect(canvasBoardSummarySchema.parse(await changed.json())).toMatchObject({
      id: board.id,
      version: 2,
      hasPrevious: true,
      starts: [{ name: "Signed in", hash: "#home" }],
    });
    const second = await draw("Settings · Empty", "<main>empty</main>");
    expect(second).toMatchObject({ x: 1520, y: 0 });

    const stateResponse = await serviceFetch(canvas);
    expect(stateResponse.status).toBe(200);
    expect(stateResponse.headers.get("Cache-Control")).toBe("private, no-store");
    const stateText = await stateResponse.text();
    expect(stateText).not.toContain("<main>");
    const state = canvasStateSchema.parse(JSON.parse(stateText));
    expect(state.boards.map((item) => [item.id, item.version])).toEqual([
      [board.id, 2],
      [second.id, 1],
    ]);
    expect(state.comments).toEqual([]);

    const one = await serviceFetch(`${canvas}/boards/${board.id}`);
    expect(one.status).toBe(200);
    expect(canvasBoardSchema.parse(await one.json())).toMatchObject({
      id: board.id,
      version: 2,
      html: "<main>two</main>",
    });

    expect((await asSandbox(`/boards/${second.id}`, "DELETE")).status).toBe(204);
    const after = canvasStateSchema.parse(await (await serviceFetch(canvas)).json());
    expect(after.boards.map((item) => item.id)).toEqual([board.id]);
  });

  it("refuses another session's sandbox token and an unauthenticated caller", async () => {
    const mine = await canvasSession("mine");
    const other = await canvasSession("other");
    const board = await mine.draw("Settings", "<main>one</main>");
    const foreign = {
      Authorization: `Bearer ${other.auth.authToken}`,
      "Content-Type": "application/json",
    };

    for (const [path, method, body] of [
      ["/boards", "POST", { name: "Intruder", html: "<p>x</p>" }],
      [`/boards/${board.id}`, "PUT", { html: "<p>x</p>" }],
      [`/boards/${board.id}`, "DELETE", undefined],
    ] as const) {
      for (const headers of [foreign, { "Content-Type": "application/json" }]) {
        const response = await SELF.fetch(`${mine.canvas}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        expect(response.status, `${method} ${path}`).toBe(401);
      }
    }

    const state = canvasStateSchema.parse(await (await serviceFetch(mine.canvas)).json());
    expect(state.boards).toEqual([expect.objectContaining({ id: board.id, version: 1 })]);
  });

  it("lets the sandbox token read the canvas back but keeps undo and comments from it", async () => {
    const { asSandbox, draw } = await canvasSession("scope");
    const board = await draw("Settings", "<main>one</main>");

    const state = await asSandbox("", "GET");
    expect(state.status).toBe(200);
    expect(canvasStateSchema.parse(await state.json()).boards).toEqual([
      expect.objectContaining({ id: board.id, version: 1 }),
    ]);
    const one = await asSandbox(`/boards/${board.id}`, "GET");
    expect(one.status).toBe(200);
    expect(canvasBoardSchema.parse(await one.json())).toMatchObject({
      id: board.id,
      html: "<main>one</main>",
    });
    expect((await asSandbox(`/boards/${board.id}/undo`, "POST")).status).toBe(401);
    expect(
      (
        await asSandbox("/comments", "POST", {
          boardId: board.id,
          boardVersion: 1,
          anchor: {},
          body: "From the agent",
        })
      ).status
    ).toBe(401);
  });

  it("bounds request bodies before parsing them", async () => {
    const { canvas, auth, draw } = await canvasSession("limit");
    const board = await draw("Settings", "<main>one</main>");
    const headers = {
      Authorization: `Bearer ${auth.authToken}`,
      "Content-Type": "application/json",
    };
    const oversized = " ".repeat(CANVAS_BOARD_REQUEST_MAX_BYTES + 1);

    expect(
      (await SELF.fetch(`${canvas}/boards`, { method: "POST", headers, body: oversized })).status
    ).toBe(413);
    expect(
      (
        await SELF.fetch(`${canvas}/boards/${board.id}`, {
          method: "PUT",
          headers,
          body: oversized,
        })
      ).status
    ).toBe(413);
    expect(
      (
        await serviceFetch(`${canvas}/comments`, {
          method: "POST",
          body: " ".repeat(CANVAS_COMMENT_REQUEST_MAX_BYTES + 1),
        })
      ).status
    ).toBe(413);
  });

  it("answers 400 for a board the schema refuses", async () => {
    const { asSandbox } = await canvasSession("invalid");

    for (const body of [
      { html: "<p>x</p>" },
      { name: "Settings", html: "<p>x</p>", width: 10 },
      { name: "Settings", html: "<p>x</p>", id: "chosen" },
    ]) {
      expect((await asSandbox("/boards", "POST", body)).status).toBe(400);
    }
  });

  it("answers 404 for a board that is not on the canvas and never creates one", async () => {
    const { canvas, asSandbox } = await canvasSession("missing");

    expect((await asSandbox("/boards/0123456789abcdef", "PUT", { html: "<p>x</p>" })).status).toBe(
      404
    );
    expect((await asSandbox("/boards/0123456789abcdef", "DELETE")).status).toBe(404);
    expect((await asSandbox("/boards/not%20an%20id", "PUT", { html: "<p>x</p>" })).status).toBe(
      404
    );
    expect((await serviceFetch(`${canvas}/boards/0123456789abcdef`)).status).toBe(404);
    expect(
      (await serviceFetch(`${canvas}/boards/0123456789abcdef/undo`, { method: "POST" })).status
    ).toBe(404);
    const comment = await serviceFetch(`${canvas}/comments`, {
      method: "POST",
      body: JSON.stringify({
        boardId: "0123456789abcdef",
        boardVersion: 1,
        anchor: {},
        body: "Where did it go?",
      }),
    });
    expect(comment.status).toBe(404);

    const state = canvasStateSchema.parse(await (await serviceFetch(canvas)).json());
    expect(state).toEqual({ boards: [], comments: [] });
  });

  it("answers 409 once the canvas holds its limit of boards", async () => {
    const { asSandbox, draw } = await canvasSession("full");
    for (let index = 0; index < CANVAS_BOARDS_MAX_PER_SESSION; index++) {
      await draw(`Screen ${index}`, "<p>x</p>");
    }

    const response = await asSandbox("/boards", "POST", { name: "One more", html: "<p>x</p>" });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: "CANVAS_BOARD_LIMIT" });
  });

  it("undoes a change as a new version, and a second undo restores the newer page", async () => {
    const { canvas, asSandbox, draw } = await canvasSession("undo");
    const board = await draw("Settings", "<main>one</main>");
    const undoUrl = `${canvas}/boards/${board.id}/undo`;

    const nothing = await serviceFetch(undoUrl, { method: "POST" });
    expect(nothing.status).toBe(409);
    await expect(nothing.json()).resolves.toMatchObject({ code: "CANVAS_NOTHING_TO_UNDO" });

    expect(
      (await asSandbox(`/boards/${board.id}`, "PUT", { html: "<main>two</main>" })).status
    ).toBe(200);

    const first = await serviceFetch(undoUrl, { method: "POST" });
    expect(first.status).toBe(200);
    expect(canvasBoardSummarySchema.parse(await first.json())).toMatchObject({ version: 3 });
    await expect(
      (await serviceFetch(`${canvas}/boards/${board.id}`)).json()
    ).resolves.toMatchObject({ version: 3, html: "<main>one</main>" });

    const second = await serviceFetch(undoUrl, { method: "POST" });
    expect(canvasBoardSummarySchema.parse(await second.json())).toMatchObject({ version: 4 });
    await expect(
      (await serviceFetch(`${canvas}/boards/${board.id}`)).json()
    ).resolves.toMatchObject({ version: 4, html: "<main>two</main>" });
  });

  it("sends a comment as exactly one message and stores one comment holding its id", async () => {
    const { canvas, stub, draw } = await canvasSession("comment");
    const board = await draw("Settings", "<main><h1>Settings</h1></main>");

    const response = await serviceFetch(`${canvas}/comments`, {
      method: "POST",
      body: JSON.stringify({
        boardId: board.id,
        boardVersion: 1,
        anchor: {
          selector: "main:nth-of-type(1) > h1:nth-of-type(1)",
          area: { x: 24, y: 32, w: 200, h: 40 },
        },
        body: "  Make this heading smaller  ",
      }),
    });

    expect(response.status).toBe(201);
    const { comment } = createCanvasCommentResponseSchema.parse(await response.json());
    expect(comment).toMatchObject({
      boardId: board.id,
      boardVersion: 1,
      body: "Make this heading smaller",
      anchor: {
        selector: "main:nth-of-type(1) > h1:nth-of-type(1)",
        area: { x: 24, y: 32, w: 200, h: 40 },
      },
    });

    const messages = await queryDO<{
      id: string;
      author_id: string;
      content: string;
      source: string;
    }>(stub, "SELECT id, author_id, content, source FROM messages");
    expect(messages).toEqual([
      {
        id: comment.messageId,
        author_id: comment.authorId,
        source: "web",
        content: `Make this heading smaller\n\n[Canvas comment on board ${board.id} (version 1), the element at main:nth-of-type(1) > h1:nth-of-type(1), x 24, y 32, 200 by 40 px. Read the board with get-canvas before changing it.]`,
      },
    ]);
    expect(
      await queryDO<{ id: string; message_id: string }>(
        stub,
        "SELECT id, message_id FROM canvas_comments"
      )
    ).toEqual([{ id: comment.id, message_id: comment.messageId }]);

    const state = canvasStateSchema.parse(await (await serviceFetch(canvas)).json());
    expect(state.comments).toEqual([comment]);
  });

  it("stores nothing when the session cannot take a message", async () => {
    const { canvas, stub, sessionName, draw } = await canvasSession("archived");
    const board = await draw("Settings", "<main>one</main>");
    expect(
      (await serviceFetch(`${BASE}/sessions/${sessionName}/archive`, { method: "POST" })).status
    ).toBe(200);
    const body = JSON.stringify({ content: "Continue" });
    const prompt = await serviceFetch(`${BASE}/sessions/${sessionName}/prompt`, {
      method: "POST",
      body,
    });

    const response = await serviceFetch(`${canvas}/comments`, {
      method: "POST",
      body: JSON.stringify({ boardId: board.id, boardVersion: 1, anchor: {}, body: "Too late" }),
    });

    expect(response.status).toBe(prompt.status);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual(await prompt.json());
    expect(await queryDO(stub, "SELECT id FROM canvas_comments")).toEqual([]);
    expect(await queryDO(stub, "SELECT id FROM messages")).toEqual([]);
  });

  it("refuses a caller-asserted author on a comment", async () => {
    const { canvas, stub, draw } = await canvasSession("author");
    const board = await draw("Settings", "<main>one</main>");

    const response = await serviceFetch(`${canvas}/comments`, {
      method: "POST",
      body: JSON.stringify({
        boardId: board.id,
        boardVersion: 1,
        anchor: {},
        body: "As someone else",
        authorId: "someone-else",
      }),
    });

    expect(response.status).toBe(400);
    expect(await queryDO(stub, "SELECT id FROM messages")).toEqual([]);
  });

  it("lets a read-only viewer see the canvas but not comment or undo", async () => {
    const { canvas, stub, asSandbox, draw } = await canvasSession("viewer");
    const board = await draw("Settings", "<main>one</main>");
    await asSandbox(`/boards/${board.id}`, "PUT", { html: "<main>two</main>" });

    expect((await serviceFetch(canvas, { as: VIEWER })).status).toBe(200);
    expect((await serviceFetch(`${canvas}/boards/${board.id}`, { as: VIEWER })).status).toBe(200);

    const comment = await serviceFetch(`${canvas}/comments`, {
      method: "POST",
      as: VIEWER,
      body: JSON.stringify({ boardId: board.id, boardVersion: 2, anchor: {}, body: "Hello" }),
    });
    expect(comment.status).toBe(403);
    const undo = await serviceFetch(`${canvas}/boards/${board.id}/undo`, {
      method: "POST",
      as: VIEWER,
    });
    expect(undo.status).toBe(403);

    expect(await queryDO(stub, "SELECT id FROM canvas_comments")).toEqual([]);
    expect(await queryDO(stub, "SELECT id FROM messages")).toEqual([]);
    await expect(
      (await serviceFetch(`${canvas}/boards/${board.id}`)).json()
    ).resolves.toMatchObject({ version: 2, html: "<main>two</main>" });
  });

  it("tells a connected client the canvas changed after a board write", async () => {
    const { sessionName, draw } = await canvasSession("socket");
    const { ws } = await openClientWs(sessionName, { subscribe: true });
    try {
      const collected = collectMessages(ws, { until: (msg) => msg.type === "canvas_changed" });
      await draw("Settings", "<main>one</main>");

      expect(await collected).toContainEqual({ type: "canvas_changed" });
    } finally {
      await closeWebSocket(ws, { bestEffort: true });
    }
  });
});
