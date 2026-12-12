import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/control-plane", () => ({ controlPlaneUserFetch: vi.fn() }));

import { controlPlaneUserFetch } from "@/lib/control-plane";
import { POST } from "./route";

const comment = {
  boardId: "b1",
  boardVersion: 2,
  anchor: { selector: "main:nth-of-type(1) > button:nth-of-type(1)" },
  body: "Make this the primary action",
  model: "anthropic/claude-sonnet-5-5",
  reasoningEffort: "high",
};

function send(body: unknown, { cookie = true, id = "session-1" } = {}) {
  return POST(
    new NextRequest(`http://localhost/api/sessions/${id}/canvas/comments`, {
      method: "POST",
      headers: cookie ? { Cookie: "openinspect.session_token=test-session" } : {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

describe("session canvas comments API route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("sends the comment, with the composer's model, to the control plane", async () => {
    const stored = { comment: { id: "c1", messageId: "m1", ...comment } };
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json(stored, { status: 201 }));

    const response = await send(comment);

    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/sessions/session-1/canvas/comments", {
      method: "POST",
      body: JSON.stringify(comment),
    });
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual(stored);
  });

  it("refuses a request without a browser session before reading it", async () => {
    const response = await send(comment, { cookie: false });

    expect(response.status).toBe(401);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it("refuses a comment that is not one, naming the field", async () => {
    const response = await send({ ...comment, body: "  " });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringMatching(/^body/) });
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it("refuses a body that is not JSON", async () => {
    const response = await send("{");

    expect(response.status).toBe(400);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it("passes the control plane's refusal through, as when the board was removed", async () => {
    const refusal = { error: "Board not found on this canvas", code: "CANVAS_BOARD_NOT_FOUND" };
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json(refusal, { status: 404 }));

    const response = await send(comment);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual(refusal);
  });

  it("refuses a session id that is not one path segment", async () => {
    const response = await send(comment, { id: "a b" });

    expect(response.status).toBe(400);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });
});
