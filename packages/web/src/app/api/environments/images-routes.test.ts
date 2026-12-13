import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/server-auth-session", () => ({
  getServerAuthSession: vi.fn(),
}));

vi.mock("@/lib/control-plane", () => ({
  controlPlaneUserFetch: vi.fn(),
}));

import { getServerAuthSession } from "@/lib/server-auth-session";
import { controlPlaneUserFetch } from "@/lib/control-plane";
import { POST as triggerBuild } from "./[id]/images/trigger/route";

const request = {} as NextRequest;
const params = { params: Promise.resolve({ id: "env-1" }) };

describe("POST /api/environments/[id]/images/trigger", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("posts to the unified environment trigger route", async () => {
    vi.mocked(getServerAuthSession).mockResolvedValue({ user: { id: "12345" } } as never);
    vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json({ ok: true }));

    const response = await triggerBuild(request, params);

    expect(response.status).toBe(200);
    expect(getServerAuthSession).not.toHaveBeenCalled();
    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/image-builds/trigger/environment/env-1", {
      method: "POST",
    });
  });
});
