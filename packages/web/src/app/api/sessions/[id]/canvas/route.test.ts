import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/control-plane", () => ({ controlPlaneUserFetch: vi.fn() }));

import { controlPlaneUserFetch } from "@/lib/control-plane";
import { GET } from "./route";

const request = new Request("http://local/api/sessions/session-1/canvas");

describe("session canvas API route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("proxies the canvas without caching it", async () => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json({ boards: [], comments: [] }));

    const response = await GET(request, { params: Promise.resolve({ id: "session-1" }) });

    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/sessions/session-1/canvas", undefined);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe("Cookie");
    await expect(response.json()).resolves.toEqual({ boards: [], comments: [] });
  });

  it("relays the control plane's refusal", async () => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(
      Response.json({ error: "Unauthorized" }, { status: 401 })
    );

    const response = await GET(request, { params: Promise.resolve({ id: "session-1" }) });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
  });

  it("refuses a session id that is not one path segment", async () => {
    const response = await GET(request, { params: Promise.resolve({ id: "a/../b" }) });

    expect(response.status).toBe(400);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it("answers 500 when the control plane cannot be reached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(controlPlaneUserFetch).mockRejectedValue(new Error("offline"));

    const response = await GET(request, { params: Promise.resolve({ id: "session-1" }) });

    expect(response.status).toBe(500);
  });
});
