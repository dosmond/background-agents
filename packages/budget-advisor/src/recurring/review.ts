import type { RecurringKind } from "../api-types";
import { BadRequest, isRecord } from "../api/validation";
import {
  MAX_CATEGORY_REASON_LENGTH,
  MAX_RECURRING_NAME_LENGTH,
  RECURRING_REVIEW_BATCH_SIZE,
  RECURRING_REVIEW_CHARGES,
} from "../constants";
import { placeholders, type LedgerDatabase } from "../ledger/db";
import type { AgentTool } from "../agents/tools";
import { itemsOfRun, runItemIds } from "../agents/runs";
import { raiseNewSubscription } from "./store";

/**
 * Claude's review of what detection found (Sonnet). Detection is good at regular dates and
 * amounts but cannot tell a subscription from a habit, such as coffee every Monday. Claude sees
 * each candidate with its charges and says whether it recurs, gives it a clean name and a kind,
 * or merges it into a series it duplicates. It never touches a series the owner decided.
 */

const RECURRING_KINDS: readonly RecurringKind[] = ["subscription", "bill", "loan", "other"];
const DECISIONS = ["recurring", "not_recurring", "unsure"] as const;
type Decision = (typeof DECISIONS)[number];

/** Candidates waiting for review, oldest first, at most `limit`. */
export async function seriesToReview(
  db: LedgerDatabase,
  limit = RECURRING_REVIEW_BATCH_SIZE
): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM recurring_series WHERE status = 'candidate' AND decided_by != 'owner'
       ORDER BY created_at, id LIMIT ?`
    )
    .bind(limit)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/**
 * After a finished review: candidates Claude left undecided go to the owner, so they are not
 * sent again and again.
 */
export async function settleReviewed(db: LedgerDatabase, runId: string, now: Date): Promise<void> {
  const ids = await runItemIds(db, runId);
  if (ids.length === 0) return;
  await db
    .prepare(
      `UPDATE recurring_series SET status = 'unsure', decided_by = 'claude', updated_at = ?
       WHERE status = 'candidate' AND id IN (${placeholders(ids.length)})`
    )
    .bind(now.toISOString(), ...ids)
    .run();
}

export function reviewSystemPrompt(): string {
  return [
    "You review possible recurring payments found in one person's bank and card transactions.",
    "",
    "Budget's detection found charges from one merchant that repeat at a steady cadence with similar amounts.",
    "For each candidate, decide whether it is really a recurring payment the person has committed to:",
    "- recurring: a subscription, membership, bill, insurance premium, rent, loan or similar commitment that will keep charging.",
    "- not_recurring: habits and coincidences, such as regular coffee, groceries, fuel or rides, that the person chooses each time.",
    "- unsure: you cannot tell; the person will decide.",
    "",
    "For each one, also give:",
    `- name: a clean, short name a person would recognise (at most ${MAX_RECURRING_NAME_LENGTH} characters), such as "Netflix" or "City Power and Light". Drop card numbers, store numbers and payment processor prefixes.`,
    "- kind: subscription (streaming, software, memberships), bill (utilities, phone, internet, insurance, rent), loan (loan, mortgage or credit repayments) or other.",
    "- mergeIntoSeriesId: only when the candidate is the same commitment as one in active_series (the merchant appears under another name). Leave it out otherwise.",
    "- reason: one short, plain line.",
    "",
    "Candidates marked variable change amount from charge to charge: they are often utility bills, but also the likeliest false matches, so look at them carefully.",
    "Save your decisions with review_series, in one call or a few, then reply with one short sentence saying what you decided.",
  ].join("\n");
}

export function reviewPrompt(count: number): string {
  return `Review the ${count} possible recurring payments that candidates returns.`;
}

interface CandidateRow {
  id: string;
  name: string;
  kind: string;
  cadence: string;
  amount_kind: string;
  typical_amount_cents: number;
  monthly_amount_cents: number;
  first_charge_date: string;
  last_charge_date: string;
  next_expected_date: string;
  website: string | null;
  account_name: string | null;
}

const candidates: AgentTool = {
  name: "candidates",
  description:
    "The possible recurring payments to review, each with what detection worked out and its latest charges (newest first). Amounts are in cents, positive is money out.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  async run({ db, runId }) {
    const ids = await runItemIds(db, runId);
    if (ids.length === 0) return [];
    const { results } = await db
      .prepare(
        `SELECT s.id, s.name, s.kind, s.cadence, s.amount_kind, s.typical_amount_cents,
           s.monthly_amount_cents, s.first_charge_date, s.last_charge_date, s.next_expected_date,
           s.website, a.name AS account_name
         FROM recurring_series s LEFT JOIN accounts a ON a.id = s.account_id
         WHERE s.status = 'candidate' AND s.id IN (${placeholders(ids.length)})
         ORDER BY s.created_at, s.id`
      )
      .bind(...ids)
      .all<CandidateRow>();
    const out = [];
    for (const row of results) {
      const { results: charges } = await db
        .prepare(
          `SELECT t.posted_date, -t.amount_cents AS amount_cents, t.description, c.name AS category
           FROM recurring_series_charges sc
           JOIN transactions t ON t.id = sc.transaction_id
           JOIN categories c ON c.id = t.category_id
           WHERE sc.series_id = ? ORDER BY t.posted_date DESC LIMIT ?`
        )
        .bind(row.id, RECURRING_REVIEW_CHARGES)
        .all<{
          posted_date: string;
          amount_cents: number;
          description: string;
          category: string;
        }>();
      out.push({
        id: row.id,
        merchant: row.name,
        cadence: row.cadence,
        variable: row.amount_kind === "variable",
        typicalAmountCents: row.typical_amount_cents,
        monthlyAmountCents: row.monthly_amount_cents,
        firstCharge: row.first_charge_date,
        lastCharge: row.last_charge_date,
        nextExpected: row.next_expected_date,
        website: row.website,
        account: row.account_name,
        detectionGuessedKind: row.kind,
        charges: charges.map((charge) => ({
          date: charge.posted_date,
          amountCents: charge.amount_cents,
          statementText: charge.description,
          category: charge.category,
        })),
      });
    }
    return out;
  },
};

const activeSeries: AgentTool = {
  name: "active_series",
  description:
    "The person's known recurring payments, for spotting a candidate that duplicates one of them.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  async run({ db }) {
    const { results } = await db
      .prepare(
        `SELECT id, name, kind, cadence, typical_amount_cents FROM recurring_series
         WHERE status = 'active' ORDER BY name LIMIT 200`
      )
      .all<{
        id: string;
        name: string;
        kind: string;
        cadence: string;
        typical_amount_cents: number;
      }>();
    return results.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      cadence: row.cadence,
      typicalAmountCents: row.typical_amount_cents,
    }));
  },
};

interface ReviewDecision {
  seriesId: string;
  decision: Decision;
  name: string;
  kind: RecurringKind;
  mergeIntoSeriesId: string | null;
  reason: string;
}

function reviewDecisions(input: Record<string, unknown>): ReviewDecision[] {
  const list = input.decisions;
  if (!Array.isArray(list) || list.length === 0) {
    throw new BadRequest("decisions must be a non-empty list");
  }
  if (list.length > RECURRING_REVIEW_BATCH_SIZE) {
    throw new BadRequest(`Send at most ${RECURRING_REVIEW_BATCH_SIZE} decisions at once`);
  }
  return list.map((item, index) => {
    if (!isRecord(item)) throw new BadRequest(`decisions[${index}] must be an object`);
    const { seriesId, decision, name, kind, mergeIntoSeriesId, reason } = item;
    if (typeof seriesId !== "string") throw new BadRequest(`decisions[${index}] needs a seriesId`);
    if (typeof decision !== "string" || !DECISIONS.includes(decision as Decision)) {
      throw new BadRequest(`decisions[${index}].decision must be one of ${DECISIONS.join(", ")}`);
    }
    if (typeof name !== "string" || name.trim() === "") {
      throw new BadRequest(`decisions[${index}] needs a name`);
    }
    if (typeof kind !== "string" || !RECURRING_KINDS.includes(kind as RecurringKind)) {
      throw new BadRequest(`decisions[${index}].kind must be one of ${RECURRING_KINDS.join(", ")}`);
    }
    if (
      mergeIntoSeriesId !== undefined &&
      mergeIntoSeriesId !== null &&
      typeof mergeIntoSeriesId !== "string"
    ) {
      throw new BadRequest(`decisions[${index}].mergeIntoSeriesId must be a series id`);
    }
    if (typeof reason !== "string" || reason.trim() === "") {
      throw new BadRequest(`decisions[${index}] needs a short reason`);
    }
    return {
      seriesId,
      decision: decision as Decision,
      name: name.trim().replace(/\s+/g, " ").slice(0, MAX_RECURRING_NAME_LENGTH),
      kind: kind as RecurringKind,
      mergeIntoSeriesId: typeof mergeIntoSeriesId === "string" ? mergeIntoSeriesId : null,
      reason: reason.trim().replace(/\s+/g, " ").slice(0, MAX_CATEGORY_REASON_LENGTH),
    };
  });
}

const reviewSeries: AgentTool = {
  name: "review_series",
  description:
    "Saves your decisions. Each names a candidate, says recurring, not_recurring or unsure, gives a clean name, a kind and a one-line reason, and optionally the id of an active series it duplicates.",
  inputSchema: {
    type: "object",
    properties: {
      decisions: {
        type: "array",
        maxItems: RECURRING_REVIEW_BATCH_SIZE,
        items: {
          type: "object",
          properties: {
            seriesId: { type: "string" },
            decision: { type: "string", enum: [...DECISIONS] },
            name: { type: "string", maxLength: MAX_RECURRING_NAME_LENGTH },
            kind: { type: "string", enum: [...RECURRING_KINDS] },
            mergeIntoSeriesId: { type: "string" },
            reason: { type: "string", maxLength: MAX_CATEGORY_REASON_LENGTH },
          },
          required: ["seriesId", "decision", "name", "kind", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["decisions"],
    additionalProperties: false,
  },
  async run({ db, runId, now }, input) {
    const list = reviewDecisions(input);
    const mergeTargets = [
      ...new Set(list.flatMap((item) => (item.mergeIntoSeriesId ? [item.mergeIntoSeriesId] : []))),
    ];
    if (mergeTargets.length > 0) {
      const { results } = await db
        .prepare(
          `SELECT id FROM recurring_series WHERE status = 'active' AND id IN (${placeholders(mergeTargets.length)})`
        )
        .bind(...mergeTargets)
        .all<{ id: string }>();
      const known = new Set(results.map((row) => row.id));
      const unknown = mergeTargets.find((id) => !known.has(id));
      if (unknown) {
        throw new BadRequest(
          `Unknown series "${unknown}": merge only into an id from active_series`
        );
      }
    }
    const ofRun = await itemsOfRun(
      db,
      runId,
      list.map((item) => item.seriesId)
    );
    const stamp = now.toISOString();
    let saved = 0;
    const activated: string[] = [];
    for (const item of list.filter((candidate) => ofRun.has(candidate.seriesId))) {
      // Only a candidate is written: the owner may have decided it since the run started.
      if (item.mergeIntoSeriesId && item.decision === "recurring") {
        const [moved] = await db.batch([
          db
            .prepare(
              `INSERT OR IGNORE INTO recurring_series_keys (series_id, match_key, merged)
               SELECT ?, k.match_key, 1 FROM recurring_series_keys k
               JOIN recurring_series s ON s.id = k.series_id
               WHERE k.series_id = ? AND s.status = 'candidate'`
            )
            .bind(item.mergeIntoSeriesId, item.seriesId),
          db
            .prepare(
              `INSERT OR IGNORE INTO recurring_series_charges (series_id, transaction_id)
               SELECT ?, sc.transaction_id FROM recurring_series_charges sc
               JOIN recurring_series s ON s.id = sc.series_id
               WHERE sc.series_id = ? AND s.status = 'candidate'`
            )
            .bind(item.mergeIntoSeriesId, item.seriesId),
          db
            .prepare("DELETE FROM recurring_series WHERE id = ? AND status = 'candidate'")
            .bind(item.seriesId),
        ]);
        if (moved) saved += 1;
        continue;
      }
      const status =
        item.decision === "recurring"
          ? "active"
          : item.decision === "unsure"
            ? "unsure"
            : "not_recurring";
      const result = await db
        .prepare(
          `UPDATE recurring_series SET status = ?, decided_by = 'claude', name = ?, kind = ?,
             review_reason = ?, updated_at = ?
           WHERE id = ? AND status = 'candidate' AND decided_by != 'owner'`
        )
        .bind(status, item.name, item.kind, item.reason, stamp, item.seriesId)
        .run();
      saved += result.meta.changes;
      if (result.meta.changes > 0 && status === "active") activated.push(item.seriesId);
    }
    for (const id of activated) await raiseNewSubscription(db, id, now);
    const notOfRun = list.filter((item) => !ofRun.has(item.seriesId));
    return {
      saved,
      skipped: list.length - saved,
      ...(notOfRun.length > 0 ? { notInThisRun: notOfRun.map((item) => item.seriesId) } : {}),
    };
  },
};

export const RECURRING_REVIEW_TOOLS: readonly AgentTool[] = [
  candidates,
  activeSeries,
  reviewSeries,
];
