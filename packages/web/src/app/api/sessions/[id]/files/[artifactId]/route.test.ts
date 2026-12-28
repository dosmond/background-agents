import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/control-plane", () => ({
  controlPlaneUserFetch: vi.fn(),
}));

import { controlPlaneUserFetch } from "@/lib/control-plane";
import { GET } from "./route";

function download(id = "session-1", artifactId = "file-1") {
  return GET(new Request("http://localhost/api/sessions/session-1/files/file-1"), {
    params: Promise.resolve({ id, artifactId }),
  });
}

describe("session file download route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("redirects to the signed link without storing it", async () => {
    const url = "https://cp.test/sessions/session-1/files/file-1/content?expires=1&signature=s";
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json({ url, expiresAt: 1 }));

    const response = await download();

    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/sessions/session-1/files/file-1");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(url);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it.each([
    ["../admin", "file-1", "Invalid session ID"],
    ["session-1", "../../admin", "Invalid artifact ID"],
  ])("rejects the ids %s and %s", async (id, artifactId, error) => {
    const response = await download(id, artifactId);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error });
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it.each([401, 404])("passes on a %i", async (status) => {
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(new Response("no", { status }));
    expect((await download()).status).toBe(status);
  });

  it("answers 500 when the control plane is unreachable or its answer is not a link", async () => {
    vi.mocked(controlPlaneUserFetch).mockRejectedValueOnce(new Error("boom"));
    expect((await download()).status).toBe(500);
    vi.mocked(controlPlaneUserFetch).mockResolvedValueOnce(Response.json({ url: 1 }));
    expect((await download()).status).toBe(500);
  });
});
