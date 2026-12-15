import { describe, expect, it, vi } from "vitest";
import type { Env } from "../types";
import type { SqlDatabase } from "../db/sql-database";
import { BUDGET_ADVISOR_MODEL, budgetAdvisorAccess } from "./advisor";

const SECRET = "modal-api-secret-for-tests";

function env(overrides: Partial<Env> = {}): Env {
  return {
    MODAL_API_SECRET: SECRET,
    MODAL_WORKSPACE: "acme",
    WORKER_URL: "https://api.example.com/",
    ...overrides,
  } as Env;
}

/** Never queried here: these tests stop short of reading the Claude token. */
const DB = {} as SqlDatabase;

describe("budgetAdvisorAccess", () => {
  it.each(["MODAL_API_SECRET", "MODAL_WORKSPACE", "WORKER_URL"] as const)(
    "is null without %s",
    (name) => {
      expect(budgetAdvisorAccess(env({ [name]: undefined }), DB)).toBeNull();
      expect(budgetAdvisorAccess(env({ [name]: "" }), DB)).toBeNull();
    }
  );

  it("starts a turn with a signed request that carries no Claude token", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ success: true }));
    const advisor = budgetAdvisorAccess(env(), DB, fetchImpl)!;
    expect(advisor.model).toBe(BUDGET_ADVISOR_MODEL);

    await advisor.startRun({ runPath: "/budget/advisor/turns/turn-1", token: "turn-token" });

    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://acme--open-inspect-api-start-budget-advisor-turn.modal.run");
    expect(JSON.parse(init.body as string)).toEqual({
      run_path: "/budget/advisor/turns/turn-1",
      turn_token: "turn-token",
      api_base_url: "https://api.example.com",
    });
    // `timestamp.signature`, HMAC-SHA256 of the timestamp with the shared secret.
    const [timestamp, signature] = (init.headers as Record<string, string>)
      .Authorization!.replace("Bearer ", "")
      .split(".");
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const expected = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(timestamp))
    );
    expect(signature).toBe(
      [...expected].map((byte) => byte.toString(16).padStart(2, "0")).join("")
    );
  });

  it("uses MODAL_API_URL in place of the workspace's hosts", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) =>
      Response.json({ success: true })
    );
    await budgetAdvisorAccess(
      env({ MODAL_WORKSPACE: undefined, MODAL_API_URL: "http://127.0.0.1:9000/" }),
      DB,
      fetchImpl
    )!.startRun({ runPath: "/budget/advisor/turns/t", token: "k" });
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://127.0.0.1:9000/api-start-budget-advisor-turn");
  });

  it("fails when the runner refuses the turn", async () => {
    const advisor = budgetAdvisorAccess(
      env(),
      DB,
      vi.fn(async () => new Response("no", { status: 503 }))
    )!;
    await expect(
      advisor.startRun({ runPath: "/budget/advisor/turns/t", token: "k" })
    ).rejects.toThrow("503");
  });
});
