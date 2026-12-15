import type {
  RecurringKind,
  RecurringResponse,
  RecurringSeriesPatch,
  RecurringSeriesResponse,
} from "../api-types";
import { MAX_RECURRING_NAME_LENGTH } from "../constants";
import { toIsoDate } from "../ledger/db";
import { dismissAlert, getSeries, listRecurring, updateSeries } from "../recurring/store";
import type { App } from "./deps";
import { BadRequest, NotFound, optionalIsoDate, readJsonObject } from "./validation";

const KINDS: readonly RecurringKind[] = ["subscription", "bill", "loan", "other"];
const OWNER_STATUSES = ["active", "not_recurring", "cancelled"] as const;

function seriesPatch(body: Record<string, unknown>): RecurringSeriesPatch {
  const patch: RecurringSeriesPatch = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string") throw new BadRequest("name must be a string");
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name === "" || name.length > MAX_RECURRING_NAME_LENGTH) {
      throw new BadRequest(`name must be 1 to ${MAX_RECURRING_NAME_LENGTH} characters`);
    }
    patch.name = name;
  }
  if (body.kind !== undefined) {
    if (typeof body.kind !== "string" || !KINDS.includes(body.kind as RecurringKind)) {
      throw new BadRequest(`kind must be one of ${KINDS.join(", ")}`);
    }
    patch.kind = body.kind as RecurringKind;
  }
  if (body.status !== undefined) {
    if (
      typeof body.status !== "string" ||
      !OWNER_STATUSES.includes(body.status as (typeof OWNER_STATUSES)[number])
    ) {
      throw new BadRequest(`status must be one of ${OWNER_STATUSES.join(", ")}`);
    }
    patch.status = body.status as RecurringSeriesPatch["status"];
  }
  if (Object.keys(patch).length === 0) throw new BadRequest("Send a name, kind or status");
  return patch;
}

export function registerRecurringRoutes(app: App): void {
  /** Recurring payments, what is due, and open alerts. `today` is the owner's date. */
  app.get("/budget/recurring", async (c) => {
    const today = optionalIsoDate(c.req.query("today"), "today") ?? toIsoDate(c.env.now());
    const response: RecurringResponse = await listRecurring(c.env.db, today);
    return c.json(response);
  });

  app.get("/budget/recurring/:id", async (c) => {
    const found = await getSeries(c.env.db, c.req.param("id"));
    if (!found) throw new NotFound("No such recurring payment");
    const response: RecurringSeriesResponse = found;
    return c.json(response);
  });

  /** The owner's correction: a name, a kind, or whether it recurs. Claude never overrides it. */
  app.patch("/budget/recurring/:id", async (c) => {
    const patch = seriesPatch(await readJsonObject(c));
    if (!(await updateSeries(c.env.db, c.req.param("id"), patch, c.env.now()))) {
      throw new NotFound("No such recurring payment");
    }
    return c.json({ ok: true });
  });

  app.post("/budget/recurring/alerts/:id/dismiss", async (c) => {
    if (!(await dismissAlert(c.env.db, c.req.param("id"), c.env.now()))) {
      throw new NotFound("No such alert");
    }
    return c.json({ ok: true });
  });
}
