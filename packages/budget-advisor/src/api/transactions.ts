import { refreshRuleSuggestions } from "../agents/rule-suggestions";
import type { TransactionDetailResponse, TransactionsResponse } from "../api-types";
import { TRANSACTIONS_API_PAGE_SIZE } from "../constants";
import { setManualCategory } from "../ledger/categorize";
import { toIsoDate } from "../ledger/db";
import {
  getTransactionDetail,
  listTransactions,
  setNotes,
  summarizeTransactions,
} from "../ledger/transactions";
import { markTransfer, unmarkTransfer } from "../ledger/transfers";
import type { App } from "./deps";
import {
  BadRequest,
  NotFound,
  optionalBoolean,
  optionalIsoDate,
  readJsonObject,
  requireString,
} from "./validation";

export function registerTransactionRoutes(app: App): void {
  app.get("/budget/transactions", async (c) => {
    const query = c.req.query();
    const limit = query.limit === undefined ? TRANSACTIONS_API_PAGE_SIZE : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > TRANSACTIONS_API_PAGE_SIZE) {
      throw new BadRequest(`limit must be between 1 and ${TRANSACTIONS_API_PAGE_SIZE}`);
    }
    if (
      query.uncategorised !== undefined &&
      query.uncategorised !== "true" &&
      query.uncategorised !== "false"
    ) {
      throw new BadRequest('uncategorised must be "true" or "false"');
    }
    const filters = {
      q: query.q?.trim() || undefined,
      accountId: query.accountId || undefined,
      categoryId: query.categoryId || undefined,
      from: optionalIsoDate(query.from, "from"),
      to: optionalIsoDate(query.to, "to"),
      uncategorised: query.uncategorised === "true",
    };
    const cursor = query.cursor || undefined;
    const page = await listTransactions(c.env.db, { ...filters, cursor, limit });
    const response: TransactionsResponse = {
      ...page,
      summary: cursor ? null : await summarizeTransactions(c.env.db, filters),
    };
    return c.json(response);
  });

  app.get("/budget/transactions/:id", async (c) => {
    const detail = await getTransactionDetail(c.env.db, c.req.param("id"), toIsoDate(c.env.now()));
    if (!detail) throw new NotFound("No such transaction");
    const response: TransactionDetailResponse = detail;
    return c.json(response);
  });

  /** Changes the owner-controlled fields of a transaction: category, notes, transfer marking. */
  app.patch("/budget/transactions/:id", async (c) => {
    const id = c.req.param("id");
    const body = await readJsonObject(c);
    const saveRule = optionalBoolean(body.saveRule, "saveRule") ?? false;
    const isTransfer = optionalBoolean(body.isTransfer, "isTransfer");
    const hasNotes = body.notes !== undefined;
    if (hasNotes && body.notes !== null && typeof body.notes !== "string") {
      throw new BadRequest("notes must be a string or null");
    }
    if (body.categoryId === undefined && !hasNotes && isTransfer === undefined) {
      throw new BadRequest("Nothing to change: give categoryId, notes or isTransfer");
    }
    if (saveRule && body.categoryId === undefined) {
      throw new BadRequest("saveRule needs a categoryId");
    }

    let found = true;
    if (body.categoryId !== undefined) {
      const categoryId = requireString(body.categoryId, "categoryId");
      found = await setManualCategory(c.env.db, id, categoryId, { saveRule, now: c.env.now() });
    }
    if (found && hasNotes) found = await setNotes(c.env.db, id, body.notes as string | null);
    if (found && isTransfer !== undefined) {
      found = isTransfer ? await markTransfer(c.env.db, id) : await unmarkTransfer(c.env.db, id);
    }
    if (!found) throw new NotFound("No such transaction");
    // A manual category is evidence for a rule suggestion, or against one.
    if (body.categoryId !== undefined) await refreshRuleSuggestions(c.env.db, c.env.now());
    return c.json({ ok: true });
  });
}
