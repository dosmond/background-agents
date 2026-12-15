import type {
  ApiRecurringAlert,
  ApiRecurringCharge,
  ApiRecurringSeries,
  RecurringAlertKind,
  RecurringKind,
  RecurringResponse,
  RecurringSeriesPatch,
  RecurringStatus,
} from "../api-types";
import {
  NEW_SUBSCRIPTION_WINDOW_DAYS,
  RECURRING_ALERT_WINDOW_DAYS,
  RECURRING_ENDED_AFTER_MISSES,
  RECURRING_LOOKBACK_DAYS,
  RECURRING_PRICE_CHANGE_FRACTION,
  RECURRING_PRICE_CHANGE_MIN_CENTS,
  RECURRING_UPCOMING_DAYS,
} from "../constants";
import {
  addDays,
  newId,
  runInBatches,
  toIsoDate,
  type LedgerDatabase,
  type LedgerStatement,
} from "../ledger/db";
import {
  daysBetween,
  detectSeries,
  dueDates,
  missedCycles,
  overdueDate,
  priceChange,
  withinTolerance,
  type Cadence,
  type Charge,
  type DetectedSeries,
} from "./detect";

/**
 * Recurring series in the ledger: detection's results written down and kept in step with new
 * charges, the alerts they raise, and the owner's view of them. Names, kinds and statuses that
 * Claude or the owner set are never overwritten by detection.
 */

interface SeriesRow {
  id: string;
  name: string;
  kind: RecurringKind;
  status: RecurringStatus;
  decided_by: "detection" | "claude" | "owner";
  cadence: Cadence;
  amount_kind: "fixed" | "variable";
  typical_amount_cents: number;
  monthly_amount_cents: number;
  first_charge_date: string;
  last_charge_date: string;
  next_expected_date: string;
  missed_cycles: number;
  logo_url: string | null;
  website: string | null;
  account_id: string | null;
  review_reason: string | null;
  created_at: string;
  updated_at: string;
}

/** Outgoing charges detection looks at: no transfers, income, pending rows or hidden accounts. */
async function loadCharges(db: LedgerDatabase, today: string): Promise<Charge[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.posted_date, -t.amount_cents AS amount_cents,
         COALESCE(t.merchant_entity_id, t.merchant_key) AS group_key,
         COALESCE(t.merchant_name, t.description) AS name, t.account_id, t.category_id,
         t.logo_url, t.website
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN categories c ON c.id = t.category_id
       WHERE t.amount_cents < 0 AND t.is_pending = 0 AND t.transfer_group_id IS NULL
         AND c.is_income = 0 AND t.category_id != 'transfers' AND a.is_hidden = 0
         AND t.posted_date >= ?`
    )
    .bind(addDays(today, -RECURRING_LOOKBACK_DAYS))
    .all<{
      id: string;
      posted_date: string;
      amount_cents: number;
      group_key: string;
      name: string;
      account_id: string;
      category_id: string;
      logo_url: string | null;
      website: string | null;
    }>();
  return results.map((row) => ({
    id: row.id,
    date: row.posted_date,
    amountCents: row.amount_cents,
    groupKey: row.group_key,
    name: row.name,
    accountId: row.account_id,
    categoryId: row.category_id,
    logoUrl: row.logo_url,
    website: row.website,
  }));
}

/** A first guess at what a series is, from its category; Claude and the owner correct it. */
function guessKind(series: DetectedSeries): RecurringKind {
  const category = series.charges.at(-1)!.categoryId;
  if (category === "debt") return "loan";
  if (["utilities", "housing", "insurance", "government"].includes(category)) return "bill";
  if (["entertainment", "services"].includes(category)) return "subscription";
  return series.amountKind === "fixed" ? "subscription" : "other";
}

interface StoredSeries extends SeriesRow {
  keys: { key: string; merged: boolean }[];
}

async function loadSeries(db: LedgerDatabase): Promise<StoredSeries[]> {
  const { results: rows } = await db.prepare("SELECT * FROM recurring_series").all<SeriesRow>();
  const { results: keys } = await db
    .prepare("SELECT series_id, match_key, merged FROM recurring_series_keys")
    .all<{ series_id: string; match_key: string; merged: number }>();
  return rows.map((row) => ({
    ...row,
    keys: keys
      .filter((key) => key.series_id === row.id)
      .map((key) => ({ key: key.match_key, merged: key.merged === 1 })),
  }));
}

/**
 * Charges under a merchant key that Claude merged into a series count as that series' own
 * merchant, so detection sees one history (and its continuation across the name change)
 * instead of finding the merged merchant again as a new series.
 */
function foldMergedKeys(charges: Charge[], stored: readonly StoredSeries[]): Charge[] {
  const ownKey = new Map<string, string>();
  for (const series of stored) {
    const own = series.keys.find((key) => !key.merged);
    if (!own) continue;
    for (const key of series.keys) if (key.merged) ownKey.set(key.key, own.key);
  }
  if (ownKey.size === 0) return charges;
  return charges.map((charge) => {
    const key = ownKey.get(charge.groupKey);
    return key ? { ...charge, groupKey: key } : charge;
  });
}

/**
 * The stored series a detected one is, if any: one in the same merchant group whose last
 * charge is among the detected charges, else one whose amount it shares. Each stored series is matched at most once.
 */
function matchStored(
  detected: DetectedSeries,
  stored: readonly StoredSeries[],
  taken: ReadonlySet<string>
): StoredSeries | undefined {
  const inGroup = stored.filter(
    (series) => !taken.has(series.id) && series.keys.some((key) => key.key === detected.groupKey)
  );
  return (
    inGroup.find((series) =>
      detected.charges.some(
        (charge) =>
          charge.date === series.last_charge_date &&
          (series.amount_kind === "variable" ||
            withinTolerance(charge.amountCents, series.typical_amount_cents))
      )
    ) ??
    inGroup.find(
      (series) =>
        series.amount_kind === detected.amountKind &&
        (detected.amountKind === "variable" ||
          withinTolerance(detected.typicalAmountCents, series.typical_amount_cents))
    )
  );
}

export interface DetectionResult {
  /** Series detection found this time. */
  found: number;
  /** New series, waiting for Claude's review. */
  created: number;
  /** Alerts raised this time. */
  alerts: number;
}

/**
 * Runs detection over the ledger and brings the stored series in line: new series become
 * candidates, known ones get their figures and charges refreshed, and active ones raise their
 * alerts. Safe to repeat: the same data changes nothing and raises no alert twice.
 */
export async function runDetection(db: LedgerDatabase, now: Date): Promise<DetectionResult> {
  const today = toIsoDate(now);
  const stamp = now.toISOString();
  const stored = await loadSeries(db);
  const detected = detectSeries(foldMergedKeys(await loadCharges(db, today), stored));
  const taken = new Set<string>();
  const statements: LedgerStatement[] = [];
  const alerts: AlertDraft[] = [];
  let created = 0;

  for (const series of detected) {
    const match = matchStored(series, stored, taken);
    const latest = series.charges.at(-1)!;
    const missed = missedCycles(series.cadence, series.nextExpectedDate, today);
    let seriesId: string;
    if (match) {
      taken.add(match.id);
      seriesId = match.id;
      // A cancelled series that charges again is back, and worth telling the owner about.
      const chargedAgain =
        match.status === "cancelled" && series.lastChargeDate > match.last_charge_date;
      statements.push(
        db
          .prepare(
            `UPDATE recurring_series SET cadence = ?, amount_kind = ?, typical_amount_cents = ?,
               monthly_amount_cents = ?, first_charge_date = ?, last_charge_date = ?,
               next_expected_date = ?, missed_cycles = ?, logo_url = ?, website = ?, account_id = ?,
               status = CASE WHEN ? THEN 'active' ELSE status END,
               updated_at = CASE WHEN last_charge_date != ? OR missed_cycles != ? OR ? THEN ? ELSE updated_at END
             WHERE id = ?`
          )
          .bind(
            series.cadence,
            series.amountKind,
            series.typicalAmountCents,
            series.monthlyAmountCents,
            series.firstChargeDate,
            series.lastChargeDate,
            series.nextExpectedDate,
            missed,
            latest.logoUrl ?? match.logo_url,
            latest.website ?? match.website,
            latest.accountId,
            chargedAgain ? 1 : 0,
            series.lastChargeDate,
            missed,
            chargedAgain ? 1 : 0,
            stamp,
            match.id
          )
      );
      if (chargedAgain) {
        alerts.push({
          seriesId,
          kind: "new_subscription",
          date: series.lastChargeDate,
          detail: {},
        });
      }
      if (match.status === "active" || chargedAgain) {
        alerts.push(...seriesAlerts(seriesId, series, missed));
      }
    } else {
      created += 1;
      seriesId = newId();
      statements.push(
        db
          .prepare(
            `INSERT INTO recurring_series (id, name, kind, status, decided_by, cadence, amount_kind,
               typical_amount_cents, monthly_amount_cents, first_charge_date, last_charge_date,
               next_expected_date, missed_cycles, logo_url, website, account_id, created_at, updated_at)
             VALUES (?, ?, ?, 'candidate', 'detection', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            seriesId,
            latest.name,
            guessKind(series),
            series.cadence,
            series.amountKind,
            series.typicalAmountCents,
            series.monthlyAmountCents,
            series.firstChargeDate,
            series.lastChargeDate,
            series.nextExpectedDate,
            missed,
            latest.logoUrl,
            latest.website,
            latest.accountId,
            stamp,
            stamp
          ),
        db
          .prepare("INSERT INTO recurring_series_keys (series_id, match_key) VALUES (?, ?)")
          .bind(seriesId, series.groupKey)
      );
    }
    statements.push(
      db.prepare("DELETE FROM recurring_series_charges WHERE series_id = ?").bind(seriesId),
      ...series.charges.map((charge) =>
        db
          .prepare(
            "INSERT OR IGNORE INTO recurring_series_charges (series_id, transaction_id) VALUES (?, ?)"
          )
          .bind(seriesId, charge.id)
      )
    );
  }

  // Series not found this time keep their figures; only their missed charges move on.
  for (const series of stored) {
    if (taken.has(series.id)) continue;
    const missed = missedCycles(series.cadence, series.next_expected_date, today);
    if (missed !== series.missed_cycles) {
      statements.push(
        db
          .prepare("UPDATE recurring_series SET missed_cycles = ?, updated_at = ? WHERE id = ?")
          .bind(missed, stamp, series.id)
      );
    }
    if (series.status === "active" && missed > 0) {
      alerts.push(missedAlert(series.id, series.cadence, series.next_expected_date));
    }
  }

  await runInBatches(db, statements);
  const raised = await raiseAlerts(
    db,
    alerts.filter((alert) => daysBetween(alert.date, today) <= RECURRING_ALERT_WINDOW_DAYS),
    stamp
  );
  return { found: detected.length, created, alerts: raised };
}

interface AlertDraft {
  seriesId: string;
  kind: RecurringAlertKind;
  date: string;
  detail: Record<string, unknown>;
}

function missedAlert(seriesId: string, cadence: Cadence, nextExpected: string): AlertDraft {
  return {
    seriesId,
    kind: "missed_charge",
    date: overdueDate(cadence, nextExpected),
    detail: { expectedDate: nextExpected },
  };
}

/** An active series' price change and missed charge, as detection sees them now. */
function seriesAlerts(seriesId: string, series: DetectedSeries, missed: number): AlertDraft[] {
  const drafts: AlertDraft[] = [];
  if (series.amountKind === "fixed") {
    const change = priceChange(series.charges, {
      fraction: RECURRING_PRICE_CHANGE_FRACTION,
      minCents: RECURRING_PRICE_CHANGE_MIN_CENTS,
    });
    if (change) {
      drafts.push({
        seriesId,
        kind: "price_change",
        date: change.date,
        detail: { previousCents: change.previousCents, newCents: change.newCents },
      });
    }
  }
  if (missed > 0) drafts.push(missedAlert(seriesId, series.cadence, series.nextExpectedDate));
  return drafts;
}

/** Inserts alerts that were not raised before, and returns how many were new. */
async function raiseAlerts(
  db: LedgerDatabase,
  drafts: AlertDraft[],
  stamp: string
): Promise<number> {
  if (drafts.length === 0) return 0;
  const results = await db.batch(
    drafts.map((draft) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO recurring_alerts (id, series_id, kind, detail, charge_date, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(newId(), draft.seriesId, draft.kind, JSON.stringify(draft.detail), draft.date, stamp)
    )
  );
  return results.reduce((total, result) => total + result.meta.changes, 0);
}

/**
 * Raises a new-subscription alert for a series that has just turned active, when its first
 * charge is recent enough to be news. Dated by its latest charge, the one that made it known.
 */
export async function raiseNewSubscription(
  db: LedgerDatabase,
  seriesId: string,
  now: Date
): Promise<void> {
  const series = await db
    .prepare("SELECT first_charge_date, last_charge_date FROM recurring_series WHERE id = ?")
    .bind(seriesId)
    .first<{ first_charge_date: string; last_charge_date: string }>();
  if (!series) return;
  if (daysBetween(series.first_charge_date, toIsoDate(now)) > NEW_SUBSCRIPTION_WINDOW_DAYS) return;
  await raiseAlerts(
    db,
    [{ seriesId, kind: "new_subscription", date: series.last_charge_date, detail: {} }],
    now.toISOString()
  );
}

// --- the owner's view -----------------------------------------------------------------------

const SERIES_SELECT = `SELECT s.*, a.name AS account_name FROM recurring_series s
  LEFT JOIN accounts a ON a.id = s.account_id`;

function apiSeries(row: SeriesRow & { account_name: string | null }): ApiRecurringSeries {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    decidedBy: row.decided_by,
    cadence: row.cadence,
    amountKind: row.amount_kind,
    typicalAmountCents: row.typical_amount_cents,
    monthlyAmountCents: row.monthly_amount_cents,
    firstChargeDate: row.first_charge_date,
    lastChargeDate: row.last_charge_date,
    nextExpectedDate: row.next_expected_date,
    missedCycles: row.missed_cycles,
    mayHaveEnded: row.missed_cycles >= RECURRING_ENDED_AFTER_MISSES,
    logoUrl: row.logo_url,
    website: row.website,
    accountName: row.account_name,
    reviewReason: row.review_reason,
  };
}

interface AlertRow {
  id: string;
  series_id: string;
  kind: RecurringAlertKind;
  detail: string;
  charge_date: string;
  name: string;
  logo_url: string | null;
}

const ALERT_SELECT = `SELECT al.id, al.series_id, al.kind, al.detail, al.charge_date, s.name, s.logo_url
  FROM recurring_alerts al JOIN recurring_series s ON s.id = al.series_id`;

function apiAlert(row: AlertRow): ApiRecurringAlert {
  const detail = JSON.parse(row.detail) as Record<string, unknown>;
  const number = (value: unknown) => (typeof value === "number" ? value : null);
  return {
    id: row.id,
    seriesId: row.series_id,
    seriesName: row.name,
    logoUrl: row.logo_url,
    kind: row.kind,
    date: row.charge_date,
    previousAmountCents: number(detail.previousCents),
    newAmountCents: number(detail.newCents),
    expectedDate: typeof detail.expectedDate === "string" ? detail.expectedDate : null,
  };
}

/**
 * Open alerts, newest first: not dismissed, and still about the series as it stands (a missed
 * charge stops showing once a charge comes; any alert stops once the series is no longer active).
 */
const OPEN_ALERTS = `al.dismissed_at IS NULL AND s.status = 'active'
  AND (al.kind != 'missed_charge' OR s.missed_cycles > 0)`;

export async function listRecurring(db: LedgerDatabase, today: string): Promise<RecurringResponse> {
  const { results: rows } = await db
    .prepare(`${SERIES_SELECT} WHERE s.status IN ('active', 'unsure', 'cancelled') ORDER BY s.name`)
    .all<SeriesRow & { account_name: string | null }>();
  const series = rows.map(apiSeries);
  const active = series.filter((item) => item.status === "active");
  const running = active.filter((item) => !item.mayHaveEnded);
  const until = addDays(today, RECURRING_UPCOMING_DAYS - 1);
  const items = running
    .flatMap((item) =>
      dueDates(item.cadence, item.nextExpectedDate, today, until).map((date) => ({
        seriesId: item.id,
        name: item.name,
        date,
        amountCents: item.typicalAmountCents,
        logoUrl: item.logoUrl,
        accountName: item.accountName,
      }))
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const { results: alerts } = await db
    .prepare(
      `${ALERT_SELECT} WHERE ${OPEN_ALERTS} ORDER BY al.charge_date DESC, al.created_at DESC`
    )
    .all<AlertRow>();
  const reviewing = await db
    .prepare("SELECT COUNT(*) AS n FROM recurring_series WHERE status = 'candidate'")
    .first<{ n: number }>();
  return {
    monthlyTotalCents: running.reduce((total, item) => total + item.monthlyAmountCents, 0),
    upcoming: {
      days: RECURRING_UPCOMING_DAYS,
      totalCents: items.reduce((total, item) => total + item.amountCents, 0),
      items,
    },
    alerts: alerts.map(apiAlert),
    review: series.filter((item) => item.status === "unsure"),
    reviewingCount: reviewing?.n ?? 0,
    series: active,
    cancelled: series.filter((item) => item.status === "cancelled"),
  };
}

export async function getSeries(
  db: LedgerDatabase,
  id: string
): Promise<{
  series: ApiRecurringSeries;
  charges: ApiRecurringCharge[];
  alerts: ApiRecurringAlert[];
} | null> {
  const row = await db
    .prepare(`${SERIES_SELECT} WHERE s.id = ?`)
    .bind(id)
    .first<SeriesRow & { account_name: string | null }>();
  if (!row) return null;
  const { results: charges } = await db
    .prepare(
      `SELECT t.id, t.posted_date, -t.amount_cents AS amount_cents, t.description, a.name AS account_name
       FROM recurring_series_charges sc
       JOIN transactions t ON t.id = sc.transaction_id
       JOIN accounts a ON a.id = t.account_id
       WHERE sc.series_id = ? ORDER BY t.posted_date DESC`
    )
    .bind(id)
    .all<{
      id: string;
      posted_date: string;
      amount_cents: number;
      description: string;
      account_name: string;
    }>();
  const { results: alerts } = await db
    .prepare(
      `${ALERT_SELECT} WHERE al.series_id = ? AND ${OPEN_ALERTS} ORDER BY al.charge_date DESC`
    )
    .bind(id)
    .all<AlertRow>();
  return {
    series: apiSeries(row),
    charges: charges.map((charge) => ({
      transactionId: charge.id,
      date: charge.posted_date,
      amountCents: charge.amount_cents,
      description: charge.description,
      accountName: charge.account_name,
    })),
    alerts: alerts.map(apiAlert),
  };
}

/**
 * The owner's changes to a series; each makes the owner its decider, so Claude leaves it be.
 * Cancelling closes its open alerts. Returns false when there is no such series.
 */
export async function updateSeries(
  db: LedgerDatabase,
  id: string,
  patch: RecurringSeriesPatch,
  now: Date
): Promise<boolean> {
  const stamp = now.toISOString();
  const sets: string[] = ["decided_by = 'owner'", "updated_at = ?"];
  const values: unknown[] = [stamp];
  if (patch.name !== undefined) {
    sets.push("name = ?");
    values.push(patch.name);
  }
  if (patch.kind !== undefined) {
    sets.push("kind = ?");
    values.push(patch.kind);
  }
  if (patch.status !== undefined) {
    sets.push("status = ?");
    values.push(patch.status);
  }
  const statements = [
    db.prepare(`UPDATE recurring_series SET ${sets.join(", ")} WHERE id = ?`).bind(...values, id),
  ];
  if (patch.status === "cancelled" || patch.status === "not_recurring") {
    statements.push(
      db
        .prepare(
          "UPDATE recurring_alerts SET dismissed_at = ? WHERE series_id = ? AND dismissed_at IS NULL"
        )
        .bind(stamp, id)
    );
  }
  const [result] = await db.batch(statements);
  return result!.meta.changes > 0;
}

export async function dismissAlert(db: LedgerDatabase, id: string, now: Date): Promise<boolean> {
  const result = await db
    .prepare("UPDATE recurring_alerts SET dismissed_at = COALESCE(dismissed_at, ?) WHERE id = ?")
    .bind(now.toISOString(), id)
    .run();
  return result.meta.changes > 0;
}

// --- pushes ---------------------------------------------------------------------------------

/** An alert as a push: the host sends it, honouring the owner's preferences for its kind. */
export interface RecurringAlertPush {
  alertId: string;
  kind: RecurringAlertKind;
  seriesId: string;
  title: string;
  body: string;
}

function dollars(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function shortDate(isoDate: string): string {
  const [, month, day] = isoDate.split("-").map(Number) as [number, number, number];
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${day} ${months[month - 1]}`;
}

const CADENCE_WORDS: Record<Cadence, string> = {
  weekly: "a week",
  biweekly: "every two weeks",
  monthly: "a month",
  quarterly: "a quarter",
  yearly: "a year",
};

export function alertPush(
  alert: ApiRecurringAlert,
  series: { cadence: Cadence; typicalAmountCents: number }
): RecurringAlertPush {
  const base = { alertId: alert.id, kind: alert.kind, seriesId: alert.seriesId };
  switch (alert.kind) {
    case "price_change": {
      const previous = alert.previousAmountCents ?? 0;
      const next = alert.newAmountCents ?? 0;
      return {
        ...base,
        title: `${alert.seriesName} ${next > previous ? "went up" : "went down"}`,
        body: `${dollars(previous)} → ${dollars(next)} on ${shortDate(alert.date)}.`,
      };
    }
    case "missed_charge":
      return {
        ...base,
        title: `${alert.seriesName} didn't charge`,
        body: `It was due around ${shortDate(alert.expectedDate ?? alert.date)}. Did you cancel it?`,
      };
    case "new_subscription":
      return {
        ...base,
        title: `New: ${alert.seriesName}`,
        body: `${dollars(series.typicalAmountCents)} ${CADENCE_WORDS[series.cadence]}, last charged ${shortDate(alert.date)}.`,
      };
  }
}

/**
 * Alerts to push now: raised but never pushed, still open, and about an event in the last
 * `windowDays` days, so a first detection over old history sends nothing.
 */
export async function alertsToPush(
  db: LedgerDatabase,
  today: string,
  windowDays: number
): Promise<RecurringAlertPush[]> {
  const { results } = await db
    .prepare(
      `SELECT al.id, al.series_id, al.kind, al.detail, al.charge_date, s.name, s.logo_url,
         s.cadence, s.typical_amount_cents
       FROM recurring_alerts al JOIN recurring_series s ON s.id = al.series_id
       WHERE al.notified_at IS NULL AND ${OPEN_ALERTS} AND al.charge_date >= ?
       ORDER BY al.charge_date, al.created_at`
    )
    .bind(addDays(today, -windowDays))
    .all<AlertRow & { cadence: Cadence; typical_amount_cents: number }>();
  return results.map((row) =>
    alertPush(apiAlert(row), { cadence: row.cadence, typicalAmountCents: row.typical_amount_cents })
  );
}

export async function markPushed(
  db: LedgerDatabase,
  alertIds: readonly string[],
  now: Date
): Promise<void> {
  await runInBatches(
    db,
    alertIds.map((id) =>
      db
        .prepare("UPDATE recurring_alerts SET notified_at = ? WHERE id = ?")
        .bind(now.toISOString(), id)
    )
  );
}
