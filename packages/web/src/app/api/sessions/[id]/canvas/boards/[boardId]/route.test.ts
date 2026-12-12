import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/control-plane", () => ({ controlPlaneUserFetch: vi.fn() }));

import { controlPlaneUserFetch } from "@/lib/control-plane";
import { GET } from "./route";

const request = new Request("http://local/api/sessions/session-1/canvas/boards/b1");

describe("session canvas board API route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("proxies one board", async () => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json({ id: "b1", html: "<p>" }));

    const response = await GET(request, {
      params: Promise.resolve({ id: "session-1", boardId: "b1" }),
    });

    expect(controlPlaneUserFetch).toHaveBeenCalledWith(
      "/sessions/session-1/canvas/boards/b1",
      undefined
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ id: "b1", html: "<p>" });
  });

  it("answers 404 for a board id that is not one path segment", async () => {
    const response = await GET(request, {
      params: Promise.resolve({ id: "session-1", boardId: "../prompt" }),
    });

    expect(response.status).toBe(404);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it("relays a board that is gone", async () => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(
      Response.json({ error: "Board not found on this canvas" }, { status: 404 })
    );

    const response = await GET(request, {
      params: Promise.resolve({ id: "session-1", boardId: "b1" }),
    });

    expect(response.status).toBe(404);
  });
});
