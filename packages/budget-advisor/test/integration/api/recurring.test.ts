import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { runAgentsJob } from "../../../src/agents/jobs";
import type { RecurringResponse, RecurringSeriesResponse } from "../../../src/api-types";
import { RECURRING_REVIEW_MODEL } from "../../../src/constants";
import { runDetection } from "../../../src/recurring/store";
import { resetLedger, seedAccount, seedInstitution, seedTransaction } from "../helpers";
import { NOW, testApp, type TestApp } from "./harness";

let accountId: string;

beforeEach(async () => {
  await resetLedger();
  accountId = await seedAccount(await seedInstitution(), { name: "Rewards Card" });
});

/** One charge per date, each `amountCents` out (positive). */
async function charges(
  merchantName: string,
  dates: string[],
  amountCents: number | number[],
  categoryId = "entertainment"
): Promise<string[]> {
  const ids: string[] = [];
  for (const [index, postedDate] of dates.entries()) {
    const amount = Array.isArray(amountCents) ? amountCents[index]! : amountCents;
    ids.push(
      await seedTransaction(accountId, {
        merchantName,
        description: merchantName.toUpperCase(),
        postedDate,
        amountCents: -amount,
        categoryId,
        categorySource: "plaid",
      })
    );
  }
  return ids;
}

async function seriesRows() {
  const { results } = await env.DB.prepare(
    "SELECT id, name, kind, status, decided_by, cadence, typical_amount_cents, last_charge_date, next_expected_date, missed_cycles FROM recurring_series ORDER BY name"
  ).all<{
    id: string;
    name: string;
    kind: string;
    status: string;
    decided_by: string;
    cadence: string;
    typical_amount_cents: number;
    last_charge_date: string;
    next_expected_date: string;
    missed_cycles: number;
  }>();
  return results;
}

async function seriesNamed(name: string) {
  const found = (await seriesRows()).find((row) => row.name === name);
  if (!found) throw new Error(`No series named ${name}`);
  return found;
}

function runner(app: TestApp, runId: string, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  return {
    context: () => app.api(`/budget/agent-runs/${runId}/context`, { headers }),
    tool: (name: string, input: unknown = {}) =>
      app.api(`/budget/agent-runs/${runId}/tools/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      }),
    finish: (body: unknown) =>
      app.api(`/budget/agent-runs/${runId}/finish`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
  };
}

/** Starts the review run through the job and returns the runner's view of it. */
async function startReview(app: TestApp) {
  expect(await runAgentsJob(app.deps)).toMatchObject({ recurringReview: "started" });
  const started = app.advisor.runs.at(-1)!;
  const kind = await env.DB.prepare("SELECT kind FROM agent_runs WHERE id = ?")
    .bind(started.runId)
    .first<{ kind: string }>();
  expect(kind?.kind).toBe("recurring_review");
  return { ...started, runner: runner(app, started.runId, started.token) };
}

function patch(app: TestApp, id: string, body: unknown) {
  return app.api(`/budget/recurring/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

async function recurring(app: TestApp): Promise<RecurringResponse> {
  const response = await app.api("/budget/recurring?today=2026-03-20");
  expect(response.status).toBe(200);
  return (await response.json()) as RecurringResponse;
}

describe("detection", () => {
  it("finds series as candidates, records their charges, and changes nothing when run again", async () => {
    const streamflix = await charges(
      "Streamflix",
      ["2026-01-15", "2026-02-15", "2026-03-15"],
      1599
    );
    await charges("Corner Shop", ["2026-01-03", "2026-01-29", "2026-03-11"], [820, 1450, 390]);

    expect(await runDetection(env.DB, NOW)).toEqual({ found: 1, created: 1, alerts: 0 });
    expect(await seriesRows()).toEqual([
      expect.objectContaining({
        name: "Streamflix",
        kind: "subscription",
        status: "candidate",
        decided_by: "detection",
        cadence: "monthly",
        typical_amount_cents: 1599,
        last_charge_date: "2026-03-15",
        next_expected_date: "2026-04-15",
        missed_cycles: 0,
      }),
    ]);
    const { results } = await env.DB.prepare(
      "SELECT transaction_id FROM recurring_series_charges ORDER BY transaction_id"
    ).all<{ transaction_id: string }>();
    expect(results.map((row) => row.transaction_id)).toEqual([...streamflix].sort());

    expect(await runDetection(env.DB, NOW)).toEqual({ found: 1, created: 0, alerts: 0 });
    expect(await seriesRows()).toHaveLength(1);
  });

  it("leaves out transfers and hidden accounts", async () => {
    const hidden = await seedAccount(await seedInstitution(), { isHidden: true });
    for (const postedDate of ["2026-01-15", "2026-02-15", "2026-03-15"]) {
      await seedTransaction(hidden, { merchantName: "Hidden Sub", postedDate, amountCents: -999 });
      await seedTransaction(accountId, {
        merchantName: "Card Payment",
        postedDate,
        amountCents: -50000,
        transferGroupId: `t-${postedDate}`,
      });
      await seedTransaction(accountId, {
        merchantName: "Savings",
        postedDate,
        amountCents: -20000,
        categoryId: "transfers",
      });
    }
    expect(await runDetection(env.DB, NOW)).toMatchObject({ found: 0 });
  });

  it("keeps a series the owner named and decided, and follows its new charges", async () => {
    await charges("Streamflix", ["2025-12-15", "2026-01-15", "2026-02-15"], 1599);
    await runDetection(env.DB, new Date("2026-02-20T12:00:00Z"));
    const { id } = await seriesNamed("Streamflix");
    const app = testApp();
    expect((await patch(app, id, { name: "Streamflix Premium", kind: "other" })).status).toBe(200);
    expect((await patch(app, id, { status: "not_recurring" })).status).toBe(200);

    await charges("Streamflix", ["2026-03-15"], 1599);
    expect(await runDetection(env.DB, NOW)).toMatchObject({ created: 0 });
    expect(await seriesRows()).toEqual([
      expect.objectContaining({
        id,
        name: "Streamflix Premium",
        kind: "other",
        status: "not_recurring",
        decided_by: "owner",
        last_charge_date: "2026-03-15",
      }),
    ]);
  });
});

describe("Claude's review", () => {
  it("gives the runner Sonnet, the review tools and the candidates with their charges", async () => {
    await charges("Streamflix", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    const app = testApp();
    const { runner: run } = await startReview(app);
    const context = (await (await run.context()).json()) as {
      model: string;
      tools: Array<{ name: string }>;
      prompt: string;
    };
    expect(context.model).toBe(RECURRING_REVIEW_MODEL);
    expect(context.tools.map((tool) => tool.name)).toEqual([
      "candidates",
      "active_series",
      "review_series",
    ]);
    expect(context.prompt).toContain("1 possible recurring payments");

    const { result } = (await (await run.tool("candidates")).json()) as {
      result: Array<{ merchant: string; cadence: string; charges: Array<{ date: string }> }>;
    };
    expect(result).toEqual([
      expect.objectContaining({ merchant: "Streamflix", cadence: "monthly", variable: false }),
    ]);
    expect(result[0]!.charges.map((charge) => charge.date)).toEqual([
      "2026-03-15",
      "2026-02-15",
      "2026-01-15",
    ]);
  });

  it("saves decisions, leaves the undecided to the owner, and raises a new subscription", async () => {
    await charges("STREAMFLIX*COM 8834", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    await charges(
      "Bean There",
      ["2026-02-23", "2026-03-02", "2026-03-09", "2026-03-16"],
      450,
      "dining"
    );
    await charges("Mystery Ltd", ["2026-01-10", "2026-02-10", "2026-03-10"], 2500, "other");
    const app = testApp();
    const { runner: run } = await startReview(app);
    const streamflix = await seriesNamed("STREAMFLIX*COM 8834");
    const coffee = await seriesNamed("Bean There");
    const mystery = await seriesNamed("Mystery Ltd");

    const response = await run.tool("review_series", {
      decisions: [
        {
          seriesId: streamflix.id,
          decision: "recurring",
          name: "Streamflix",
          kind: "subscription",
          reason: "A streaming subscription",
        },
        {
          seriesId: coffee.id,
          decision: "not_recurring",
          name: "Bean There",
          kind: "other",
          reason: "Coffee bought each week",
        },
      ],
    });
    expect(await response.json()).toEqual({ result: { saved: 2, skipped: 0 } });
    expect((await run.finish({ answer: "One subscription, one habit." })).status).toBe(200);

    expect(await seriesNamed("Streamflix")).toMatchObject({
      status: "active",
      decided_by: "claude",
      kind: "subscription",
    });
    expect((await seriesRows()).find((row) => row.id === coffee.id)).toMatchObject({
      status: "not_recurring",
    });
    expect((await seriesRows()).find((row) => row.id === mystery.id)).toMatchObject({
      status: "unsure",
      decided_by: "claude",
    });

    const view = await recurring(app);
    expect(view.series.map((series) => series.name)).toEqual(["Streamflix"]);
    expect(view.series[0]!.reviewReason).toBe("A streaming subscription");
    expect(view.review.map((series) => series.name)).toEqual(["Mystery Ltd"]);
    expect(view.reviewingCount).toBe(0);
    expect(view.alerts).toEqual([
      expect.objectContaining({
        kind: "new_subscription",
        seriesName: "Streamflix",
        date: "2026-03-15",
      }),
    ]);
    // The finished review pushed the new subscription.
    expect(app.pushes).toEqual([
      [
        expect.objectContaining({
          kind: "new_subscription",
          seriesId: streamflix.id,
          title: "New: Streamflix",
          body: "$15.99 a month, last charged 15 Mar.",
        }),
      ],
    ]);
  });

  it("never changes a series the owner decided while the run was open", async () => {
    await charges("Streamflix", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    const app = testApp();
    const { runner: run } = await startReview(app);
    const { id } = await seriesNamed("Streamflix");
    await patch(app, id, { status: "cancelled" });

    const response = await run.tool("review_series", {
      decisions: [
        { seriesId: id, decision: "recurring", name: "SF", kind: "bill", reason: "Guess" },
        { seriesId: "not-in-run", decision: "recurring", name: "X", kind: "bill", reason: "Guess" },
      ],
    });
    expect(await response.json()).toEqual({
      result: { saved: 0, skipped: 2, notInThisRun: ["not-in-run"] },
    });
    expect(await seriesNamed("Streamflix")).toMatchObject({
      status: "cancelled",
      decided_by: "owner",
      kind: "subscription",
    });
  });

  it("merges a candidate into the active series it duplicates, for good", async () => {
    await charges("Fitlife", ["2025-10-15", "2025-11-15", "2025-12-15"], 4500, "personal-care");
    await runDetection(env.DB, new Date("2025-12-20T12:00:00Z"));
    const fitlife = await seriesNamed("Fitlife");
    const app = testApp();
    await patch(app, fitlife.id, { status: "active" });

    await charges(
      "Fitlife Club",
      ["2026-01-15", "2026-02-15", "2026-03-15"],
      4500,
      "personal-care"
    );
    const { runner: run } = await startReview(app);
    const club = await seriesNamed("Fitlife Club");
    const active = (await (await run.tool("active_series")).json()) as {
      result: Array<{ id: string }>;
    };
    expect(active.result.map((series) => series.id)).toEqual([fitlife.id]);

    const unknownTarget = await run.tool("review_series", {
      decisions: [
        {
          seriesId: club.id,
          decision: "recurring",
          name: "Fitlife",
          kind: "subscription",
          mergeIntoSeriesId: "nope",
          reason: "Same gym",
        },
      ],
    });
    expect(await unknownTarget.json()).toEqual({
      toolError: 'Unknown series "nope": merge only into an id from active_series',
    });

    const merged = await run.tool("review_series", {
      decisions: [
        {
          seriesId: club.id,
          decision: "recurring",
          name: "Fitlife",
          kind: "subscription",
          mergeIntoSeriesId: fitlife.id,
          reason: "The same gym under a new name",
        },
      ],
    });
    expect(await merged.json()).toEqual({ result: { saved: 1, skipped: 0 } });
    expect((await seriesRows()).map((row) => row.id)).toEqual([fitlife.id]);

    // The next detection follows both names as one series and finds nothing new.
    expect(await runDetection(env.DB, NOW)).toMatchObject({ found: 1, created: 0 });
    expect(await seriesRows()).toEqual([
      expect.objectContaining({ id: fitlife.id, status: "active", last_charge_date: "2026-03-15" }),
    ]);
    const detail = (await (
      await app.api(`/budget/recurring/${fitlife.id}`)
    ).json()) as RecurringSeriesResponse;
    expect(detail.charges).toHaveLength(6);
  });

  it("checks its decisions", async () => {
    await charges("Streamflix", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    const app = testApp();
    const { runner: run } = await startReview(app);
    const { id } = await seriesNamed("Streamflix");
    const bad = await run.tool("review_series", {
      decisions: [{ seriesId: id, decision: "maybe", name: "S", kind: "bill", reason: "?" }],
    });
    expect(await bad.json()).toEqual({
      toolError: "decisions[0].decision must be one of recurring, not_recurring, unsure",
    });
  });
});

describe("alerts and pushes", () => {
  /** A monthly series the owner confirmed, found as of `asOf`. */
  async function activeSeries(
    name: string,
    dates: string[],
    amountCents: number | number[],
    asOf: string
  ): Promise<string> {
    await charges(name, dates, amountCents);
    await runDetection(env.DB, new Date(`${asOf}T12:00:00Z`));
    const { id } = await seriesNamed(name);
    await patch(testApp(), id, { status: "active" });
    return id;
  }

  it("raises a price change once and pushes it once", async () => {
    const id = await activeSeries(
      "Streamflix",
      ["2025-12-15", "2026-01-15", "2026-02-15"],
      999,
      "2026-02-20"
    );
    await charges("Streamflix", ["2026-03-15"], 1299);
    const app = testApp();
    const result = await runAgentsJob(app.deps);
    expect(result).toMatchObject({ recurring: { alerts: 1 }, pushed: 1 });
    expect(app.pushes).toEqual([
      [
        expect.objectContaining({
          kind: "price_change",
          seriesId: id,
          title: "Streamflix went up",
          body: "$9.99 → $12.99 on 15 Mar.",
        }),
      ],
    ]);
    expect(await runAgentsJob(app.deps)).toMatchObject({ recurring: { alerts: 0 }, pushed: 0 });

    const view = await recurring(app);
    expect(view.alerts).toEqual([
      expect.objectContaining({
        kind: "price_change",
        previousAmountCents: 999,
        newAmountCents: 1299,
      }),
    ]);
    const dismiss = await app.api(`/budget/recurring/alerts/${view.alerts[0]!.id}/dismiss`, {
      method: "POST",
    });
    expect(dismiss.status).toBe(200);
    expect((await recurring(app)).alerts).toEqual([]);
    expect(
      (await app.api("/budget/recurring/alerts/nope/dismiss", { method: "POST" })).status
    ).toBe(404);
  });

  it("raises missed charges, stops counting a series that may have ended, and pushes nothing old", async () => {
    await activeSeries("Gym", ["2025-11-10", "2025-12-10", "2026-01-10"], 4500, "2026-01-20");
    const app = testApp();
    expect(await runAgentsJob(app.deps)).toMatchObject({ recurring: { alerts: 1 }, pushed: 0 });
    const view = await recurring(app);
    expect(view.alerts).toEqual([
      expect.objectContaining({
        kind: "missed_charge",
        seriesName: "Gym",
        expectedDate: "2026-02-10",
      }),
    ]);
    expect(view.series[0]).toMatchObject({ missedCycles: 2, mayHaveEnded: true });
    expect(view.monthlyTotalCents).toBe(0);
    expect(view.upcoming.items).toEqual([]);
  });

  it("marks alerts pushed even when the push fails", async () => {
    await activeSeries("Streamflix", ["2025-12-15", "2026-01-15", "2026-02-15"], 999, "2026-02-20");
    await charges("Streamflix", ["2026-03-15"], 1299);
    const app = testApp();
    app.failPush = true;
    expect(await runAgentsJob(app.deps)).toMatchObject({ pushed: 1 });
    app.failPush = false;
    expect(await runAgentsJob(app.deps)).toMatchObject({ pushed: 0 });
  });

  it("closes a series' alerts when the owner cancels it", async () => {
    const id = await activeSeries(
      "Streamflix",
      ["2025-12-15", "2026-01-15", "2026-02-15"],
      999,
      "2026-02-20"
    );
    await charges("Streamflix", ["2026-03-15"], 1299);
    const app = testApp({}, { withoutPush: true });
    expect(await runAgentsJob(app.deps)).toMatchObject({ recurring: { alerts: 1 }, pushed: 0 });
    await patch(app, id, { status: "cancelled" });
    const view = await recurring(app);
    expect(view.alerts).toEqual([]);
    expect(view.cancelled.map((series) => series.id)).toEqual([id]);
  });
});

describe("routes", () => {
  it("lists totals and what is due over the next days", async () => {
    await charges("Streamflix", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    await charges("Cloud Drive", ["2025-04-01"], 9999);
    await runDetection(env.DB, NOW);
    const app = testApp();
    await patch(app, (await seriesNamed("Streamflix")).id, { status: "active" });

    const view = await recurring(app);
    expect(view.monthlyTotalCents).toBe(1599);
    expect(view.upcoming).toEqual({
      days: 30,
      totalCents: 1599,
      items: [
        expect.objectContaining({ name: "Streamflix", date: "2026-04-15", amountCents: 1599 }),
      ],
    });
  });

  it("shows one series with its charges, newest first", async () => {
    await charges("Streamflix", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    await runDetection(env.DB, NOW);
    const { id } = await seriesNamed("Streamflix");
    const app = testApp();
    const response = await app.api(`/budget/recurring/${id}`);
    expect(response.status).toBe(200);
    const detail = (await response.json()) as RecurringSeriesResponse;
    expect(detail.series).toMatchObject({ id, name: "Streamflix", accountName: "Rewards Card" });
    expect(detail.charges.map((charge) => charge.date)).toEqual([
      "2026-03-15",
      "2026-02-15",
      "2026-01-15",
    ]);
    expect((await app.api("/budget/recurring/nope")).status).toBe(404);
  });

  it("checks the owner's changes", async () => {
    await charges("Streamflix", ["2026-01-15", "2026-02-15", "2026-03-15"], 1599);
    await runDetection(env.DB, NOW);
    const { id } = await seriesNamed("Streamflix");
    const app = testApp();
    expect((await patch(app, id, {})).status).toBe(400);
    expect((await patch(app, id, { kind: "hobby" })).status).toBe(400);
    expect((await patch(app, id, { status: "candidate" })).status).toBe(400);
    expect((await patch(app, id, { name: " " })).status).toBe(400);
    expect((await patch(app, "nope", { name: "X" })).status).toBe(404);
    expect((await patch(app, id, { name: "  Stream   Flix " })).status).toBe(200);
    expect(await seriesNamed("Stream Flix")).toMatchObject({ decided_by: "owner" });
    expect((await app.api("/budget/recurring?today=soon")).status).toBe(400);
  });
});
