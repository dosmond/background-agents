import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/control-plane", () => ({ controlPlaneUserFetch: vi.fn() }));

import { controlPlaneUserFetch } from "@/lib/control-plane";
import { BUDGET_TRANSACTION_QUERY, budgetRelay } from "./budget-relay";

const COOKIE = { Cookie: "openinspect.session_token=session" };
const noParams = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.mocked(controlPlaneUserFetch).mockReset();
  vi.mocked(controlPlaneUserFetch).mockResolvedValue(Response.json({ ok: true }));
});

describe("budgetRelay", () => {
  it("passes on only the listed query keys", async () => {
    const { GET } = budgetRelay(() => "/transactions", "transactions", BUDGET_TRANSACTION_QUERY);
    const response = await GET(
      new NextRequest("http://localhost/api/budget/transactions?q=coffee&debug=1&limit=20", {
        headers: COOKIE,
      }),
      noParams
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(controlPlaneUserFetch).toHaveBeenCalledWith(
      "/budget/transactions?q=coffee&limit=20",
      undefined
    );
  });

  it("passes a DELETE's listed query keys", async () => {
    const { DELETE } = budgetRelay(() => "/institutions/i1", "institution", ["keepHistory"]);
    await DELETE(
      new NextRequest("http://localhost/api/budget/institutions/i1?keepHistory=true&x=1", {
        method: "DELETE",
        headers: COOKIE,
      }),
      noParams
    );
    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/budget/institutions/i1?keepHistory=true", {
      method: "DELETE",
    });
  });

  it("encodes path parameters and sends a write's JSON body", async () => {
    const { PATCH } = budgetRelay(
      ({ id }: { id: string }) => `/transactions/${encodeURIComponent(id)}`,
      "transaction"
    );
    await PATCH(
      new NextRequest("http://localhost/api/budget/transactions/a%2Fb", {
        method: "PATCH",
        headers: COOKIE,
        body: '{ "notes": "Birthday" }',
      }),
      { params: Promise.resolve({ id: "a/b" }) }
    );
    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/budget/transactions/a%2Fb", {
      method: "PATCH",
      body: '{"notes":"Birthday"}',
      headers: { "Content-Type": "application/json" },
    });
  });

  it("sends a POST without a body as it is", async () => {
    const { POST } = budgetRelay(() => "/institutions/i-1/sync", "sync");
    await POST(
      new NextRequest("http://localhost/api/budget/institutions/i-1/sync", {
        method: "POST",
        headers: COOKIE,
      }),
      noParams
    );
    expect(controlPlaneUserFetch).toHaveBeenCalledWith("/budget/institutions/i-1/sync", {
      method: "POST",
    });
  });

  it("refuses a body over the limit without reaching the control plane", async () => {
    const { POST } = budgetRelay(() => "/categories", "categories");
    const response = await POST(
      new NextRequest("http://localhost/api/budget/categories", {
        method: "POST",
        headers: COOKIE,
        body: JSON.stringify({ name: "x".repeat(70 * 1024) }),
      }),
      noParams
    );
    expect(response.status).toBe(413);
    expect(controlPlaneUserFetch).not.toHaveBeenCalled();
  });

  it("turns a failure to reach the control plane into a 500", async () => {
    vi.mocked(controlPlaneUserFetch).mockRejectedValue(new Error("network"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = budgetRelay(() => "/institutions", "institutions");
    const response = await GET(
      new NextRequest("http://localhost/api/budget/institutions", { headers: COOKIE }),
      noParams
    );
    expect(response.status).toBe(500);
  });
});
