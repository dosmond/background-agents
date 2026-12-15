import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as BudgetAdvisor from "@open-inspect/budget-advisor";
import type { SqlDatabase } from "../db/sql-database";
import type { JobDeps } from "../jobs";
import type { Logger } from "../logger";
import type { Env } from "../types";
import { budgetSyncJobSchema, handleBudgetSyncJob } from "./sync-job";

const runSyncJob = vi.hoisted(() => vi.fn());
vi.mock("@open-inspect/budget-advisor", async (importOriginal) => ({
  ...(await importOriginal<typeof BudgetAdvisor>()),
  runSyncJob,
}));

const message = { institutionId: "inst-1", trigger: "webhook" } as const;
const delivery = { attempts: 2, maxAttempts: 6 };

function jobDeps(env: Partial<Env>): JobDeps {
  return {
    env: { JOBS: { send: vi.fn() }, ...env } as Env,
    db: {} as SqlDatabase,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger,
    correlation: { trace_id: "trace-1", request_id: "request-1" },
  };
}
const withBudget = () => jobDeps({ BUDGET_DB: {} as SqlDatabase });

beforeEach(() => vi.clearAllMocks());

describe("budget.sync payload", () => {
  it("accepts a sync message and nothing else", () => {
    expect(budgetSyncJobSchema.parse(message)).toEqual(message);
    expect(budgetSyncJobSchema.safeParse({ ...message, trigger: "hourly" }).success).toBe(false);
    expect(budgetSyncJobSchema.safeParse({ ...message, institutionId: "" }).success).toBe(false);
    expect(budgetSyncJobSchema.safeParse({ ...message, extra: 1 }).success).toBe(false);
  });

  it("accepts a webhook sync that includes investments", () => {
    const withInvestments = { ...message, includeInvestments: true };
    expect(budgetSyncJobSchema.parse(withInvestments)).toEqual(withInvestments);
    expect(budgetSyncJobSchema.safeParse({ ...message, includeInvestments: "yes" }).success).toBe(
      false
    );
  });
});

describe("handleBudgetSyncJob", () => {
  it("passes the delivery count to Budget and acknowledges what it acknowledges", async () => {
    runSyncJob.mockResolvedValueOnce("ack");
    expect(await handleBudgetSyncJob(message, delivery, withBudget())).toBe("ack");
    expect(runSyncJob).toHaveBeenCalledWith(expect.anything(), message, 2);
  });

  it("retries after the delay Budget chose", async () => {
    runSyncJob.mockResolvedValueOnce({ retryDelayMs: 120_000 });
    expect(await handleBudgetSyncJob(message, delivery, withBudget())).toEqual({
      retry: true,
      delayMs: 120_000,
    });
  });

  it("drops the job on a deployment without Budget, saying why", async () => {
    const deps = jobDeps({});
    expect(await handleBudgetSyncJob(message, delivery, deps)).toBe("ack");
    expect(runSyncJob).not.toHaveBeenCalled();
    expect(deps.log.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ event: "budget.sync_skipped" })
    );
  });
});
