import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/control-plane", () => ({ controlPlaneUserFetch: vi.fn() }));

import { controlPlaneUserFetch } from "@/lib/control-plane";
import { POST } from "./route";

const request = new Request("http://local", { method: "POST" });

describe("session canvas board undo API route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("asks the control plane to undo the board", async () => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json({ id: "b1", version: 3 }));

    const response = await POST(request, {
      params: Promise.resolve({ id: "session-1", boardId: "b1" }),
    });

    expect(controlPlaneUserFetch).toHaveBeenCalledWith(
      "/sessions/session-1/canvas/boards/b1/undo",
      { method: "POST" }
    );
    await expect(response.json()).resolves.toEqual({ id: "b1", version: 3 });
  });

  it("relays the refusal when there is nothing to undo", async () => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(
      Response.json(
        {
          error: "This board has no earlier version to go back to",
          code: "CANVAS_NOTHING_TO_UNDO",
        },
        { status: 409 }
      )
    );

    const response = await POST(request, {
      params: Promise.resolve({ id: "session-1", boardId: "b1" }),
    });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: "CANVAS_NOTHING_TO_UNDO" });
  });

  it("answers 404 for a board id that is not one path segment", async () => {
    const response = await POST(request, {
      params: Promise.resolve({ id: "session-1", boardId: "a b" }),
    });

    expect(response.status).toBe(404);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });
});
