import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as BudgetAdvisor from "@open-inspect/budget-advisor";
import type { SqlDatabase } from "../db/sql-database";
import type { Env } from "../types";
import { budgetDeps, budgetPlaidAccess, plaidEnvironment } from "./deps";

const createPlaidClient = vi.hoisted(() => vi.fn(() => ({ plaid: "client" })));
vi.mock("@open-inspect/budget-advisor", async (importOriginal) => ({
  ...(await importOriginal<typeof BudgetAdvisor>()),
  createPlaidClient,
}));

const BUDGET_DB = { prepare: vi.fn(), batch: vi.fn() } as unknown as SqlDatabase;
/** The control plane's own database; never queried here. */
const DB = {} as SqlDatabase;
const send = vi.fn(async () => {});

function env(overrides: Partial<Env> = {}): Env {
  return {
    BUDGET_DB,
    JOBS: { send },
    PLAID_CLIENT_ID: "client-id",
    PLAID_SECRET: "secret",
    BUDGET_TOKEN_ENCRYPTION_KEY: "a2V5",
    WORKER_URL: "https://control-plane.example",
    WEB_APP_URL: "https://app.example",
    ...overrides,
  } as Env;
}

beforeEach(() => vi.clearAllMocks());

describe("budgetDeps", () => {
  it("is null on a deployment without Budget's database", () => {
    expect(budgetDeps(env({ BUDGET_DB: undefined }), DB)).toBeNull();
  });

  it("queues syncs as budget.sync jobs", async () => {
    const deps = budgetDeps(env(), DB)!;
    expect(deps.db).toBe(BUDGET_DB);
    await deps.enqueueSync({ institutionId: "inst-1", trigger: "manual" });
    expect(send).toHaveBeenCalledWith({
      kind: "budget.sync",
      payload: { institutionId: "inst-1", trigger: "manual" },
    });
  });

  it("keeps one webhook verifier, so fetched keys are reused across requests", () => {
    expect(budgetDeps(env(), DB)!.verifyWebhook).toBe(budgetDeps(env(), DB)!.verifyWebhook);
  });
});

describe("budgetPlaidAccess", () => {
  it("gives Plaid the control plane's webhook URL and the web app's return page", () => {
    const access = budgetPlaidAccess(env())!;
    expect(access.tokenEncryptionKey).toBe("a2V5");
    expect(access.environment).toBe("sandbox");
    expect(createPlaidClient).toHaveBeenCalledWith({
      environment: "sandbox",
      clientId: "client-id",
      secret: "secret",
      webhookUrl: "https://control-plane.example/budget/webhooks/plaid",
      redirectUri: "https://app.example/budget/oauth-return",
    });
  });

  it.each([
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
    "BUDGET_TOKEN_ENCRYPTION_KEY",
    "WORKER_URL",
    "WEB_APP_URL",
  ] as const)("is null without %s, empty counting as unset", (name) => {
    expect(budgetPlaidAccess(env({ [name]: undefined }))).toBeNull();
    expect(budgetPlaidAccess(env({ [name]: "" }))).toBeNull();
    expect(createPlaidClient).not.toHaveBeenCalled();
  });
});

describe("plaidEnvironment", () => {
  it("defaults to the sandbox and accepts production", () => {
    expect(plaidEnvironment(undefined)).toBe("sandbox");
    expect(plaidEnvironment("")).toBe("sandbox");
    expect(plaidEnvironment("production")).toBe("production");
  });

  it("refuses anything else rather than guess", () => {
    expect(() => plaidEnvironment("development")).toThrow(
      "PLAID_ENV must be one of sandbox, production"
    );
  });
});
