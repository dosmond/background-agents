"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type {
  ApiRecurringCharge,
  RecurringKind,
  RecurringSeriesPatch,
  RecurringSeriesResponse,
} from "@open-inspect/budget-advisor/api-types";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BudgetRequestError, useBudgetActions, useBudgetRecurringSeries } from "@/hooks/use-budget";
import { formatCents, formatCompactCents, formatDayMonth } from "@/lib/budget-format";
import { niceTicks } from "@/lib/budget-overview";
import {
  CADENCE_LABELS,
  chargeDate,
  nextChargeText,
  RECURRING_KIND_LABELS,
  RECURRING_KINDS,
  RECURRING_STATUS_LABELS,
  recurringAmount,
  recurringAmountPer,
} from "@/lib/budget-recurring";
import { MerchantLogo } from "../merchant-logo";
import { ClaudeMarker } from "../transactions/claude-marker";
import { CloseButton } from "../transactions/transaction-detail";
import { AlertList } from "./recurring-alerts";
import { MayHaveEndedMarker } from "./recurring-lists";
import { useRecurringAction } from "./use-recurring-action";

/** The most charges the chart draws: the latest ones. */
const CHART_CHARGE_COUNT = 12;

type OwnerStatus = NonNullable<RecurringSeriesPatch["status"]>;

const STATUS_BUTTONS: Array<{ status: OwnerStatus; label: string }> = [
  { status: "active", label: "Recurring" },
  { status: "cancelled", label: "Cancelled" },
  { status: "not_recurring", label: "Not recurring" },
];

/** One recurring payment: what it is, Claude's reason, its alerts and charges, and its controls. */
export function RecurringDetail({
  id,
  today,
  onClose,
}: {
  id: string;
  today: string;
  onClose: () => void;
}) {
  const { data, error } = useBudgetRecurringSeries(id);

  // On a phone the open payment takes the list's place, so show it from the top.
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.matchMedia?.("(min-width: 64rem)").matches) return;
    asideRef.current?.scrollIntoView?.({ block: "start" });
  }, [id]);

  return (
    <aside
      ref={asideRef}
      id="recurring-detail"
      aria-labelledby="recurring-detail-heading"
      className="min-w-0 max-lg:w-full lg:sticky lg:top-26 lg:max-h-[calc(100dvh-8rem)] lg:w-88 lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-border lg:pr-1 lg:pb-6 lg:pl-10"
    >
      {data ? (
        // A fresh form for each payment, so nothing typed for one carries over to the next.
        <DetailBody key={data.series.id} detail={data} today={today} onClose={onClose} />
      ) : (
        <div className="flex items-start justify-between gap-4">
          <h2 id="recurring-detail-heading" className="text-xl/8 font-semibold text-foreground">
            {error ? (
              "Payment not found"
            ) : (
              <span className="sr-only">Loading recurring payment</span>
            )}
          </h2>
          <CloseButton onClose={onClose} />
        </div>
      )}
    </aside>
  );
}

function DetailBody({
  detail,
  today,
  onClose,
}: {
  detail: RecurringSeriesResponse;
  today: string;
  onClose: () => void;
}) {
  const { series, charges, alerts } = detail;
  const { updateRecurringSeries } = useBudgetActions();
  const status = useRecurringAction();
  const [name, setName] = useState(series.name);
  const [kind, setKind] = useState<RecurringKind>(series.kind);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const patch: RecurringSeriesPatch = {};
  const trimmedName = name.trim().replace(/\s+/g, " ");
  if (trimmedName && trimmedName !== series.name) patch.name = trimmedName;
  if (kind !== series.kind) patch.kind = kind;
  const changed = Object.keys(patch).length > 0;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      await updateRecurringSeries(series.id, patch);
      setSaved(true);
    } catch (caught) {
      setSaveError(
        caught instanceof BudgetRequestError ? caught.message : "Budget could not save that"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <MerchantLogo name={series.name} logoUrl={series.logoUrl} className="mt-0.5 size-10" />
        <div className="min-w-0 flex-1">
          <h2
            id="recurring-detail-heading"
            className="truncate text-xl/8 font-semibold text-foreground"
          >
            {series.name}
          </h2>
          <p className="text-sm/6 text-muted-foreground">
            {[
              RECURRING_KIND_LABELS[series.kind].one,
              CADENCE_LABELS[series.cadence],
              series.accountName,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <p className="pt-4 text-4xl font-semibold tracking-tight text-foreground tabular-nums">
        {recurringAmount(series)}
      </p>
      <div className="flex flex-col gap-1 pt-1 text-sm/6 text-muted-foreground">
        <p>
          {series.amountKind === "variable"
            ? `It varies: ${recurringAmountPer(series)}.`
            : `${recurringAmountPer(series)}.`}{" "}
          {series.status === "active" && !series.mayHaveEnded
            ? `${nextChargeText(series, today)}.`
            : null}
        </p>
        {series.status !== "active" ? (
          <p className="font-medium text-foreground">{RECURRING_STATUS_LABELS[series.status]}</p>
        ) : null}
        {series.mayHaveEnded && series.status === "active" ? (
          <p className="flex items-center gap-2">
            <MayHaveEndedMarker />
            <span>
              No charge since {formatDayMonth(series.lastChargeDate)}: {series.missedCycles} missed.
            </span>
          </p>
        ) : null}
        {series.reviewReason ? (
          <p className="flex items-start gap-2 pt-1 text-pretty">
            <ClaudeMarker reason={null} decided="says" className="mt-0.5 shrink-0" />
            <span>{series.reviewReason}</span>
          </p>
        ) : null}
        {series.decidedBy === "owner" ? (
          <p className="text-pretty">You decided this one; Budget leaves it as you set it.</p>
        ) : null}
      </div>

      {alerts.length > 0 ? (
        <section aria-labelledby="recurring-detail-alerts" className="pt-6 text-sm/6">
          <h3 id="recurring-detail-alerts" className="pb-2 font-medium text-foreground">
            Alerts
          </h3>
          <AlertList alerts={alerts} series={[series]} compact />
        </section>
      ) : null}

      <form onSubmit={save} className="flex flex-col gap-6 pt-8 text-sm/6">
        <div className="flex flex-col gap-2">
          <label htmlFor="recurring-name" className="font-medium text-foreground">
            Name
          </label>
          <Input
            id="recurring-name"
            type="text"
            value={name}
            onChange={(event) => {
              setSaved(false);
              setName(event.target.value);
            }}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="recurring-kind" className="font-medium text-foreground">
            Kind
          </label>
          <Select
            value={kind}
            onValueChange={(value) => {
              setSaved(false);
              setKind(value as RecurringKind);
            }}
          >
            <SelectTrigger id="recurring-kind" aria-label="Kind" className="h-9 py-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RECURRING_KINDS.map((option) => (
                <SelectItem key={option} value={option}>
                  {RECURRING_KIND_LABELS[option].one}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {saveError ? <ErrorBanner role="alert">{saveError}</ErrorBanner> : null}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!changed || saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
          {saved ? (
            <p role="status" className="text-muted-foreground">
              Saved.
            </p>
          ) : null}
        </div>
      </form>

      <section aria-labelledby="recurring-status-heading" className="pt-6 text-sm/6">
        <h3 id="recurring-status-heading" className="font-medium text-foreground">
          Mark as
        </h3>
        <div className="flex flex-wrap gap-2 pt-2">
          {STATUS_BUTTONS.filter((button) => button.status !== series.status).map((button) => (
            <Button
              key={button.status}
              type="button"
              variant="outline"
              size="sm"
              disabled={status.busyKey !== null}
              onClick={() =>
                void status.run(button.status, () =>
                  updateRecurringSeries(series.id, { status: button.status })
                )
              }
            >
              {status.busyKey === button.status ? "Saving…" : button.label}
            </Button>
          ))}
        </div>
        {status.error ? (
          <ErrorBanner role="alert" className="mt-3">
            {status.error}
          </ErrorBanner>
        ) : null}
      </section>

      <ChargeHistory charges={charges} today={today} />
    </>
  );
}

/** The latest charges as bars, oldest on the left, then every charge as a list. */
function ChargeHistory({ charges, today }: { charges: ApiRecurringCharge[]; today: string }) {
  const recent = charges.slice(0, CHART_CHARGE_COUNT).reverse();
  const ticks = niceTicks(0, Math.max(0, ...recent.map((charge) => charge.amountCents)), 2);
  const max = ticks.at(-1) ?? 0;
  const height = (cents: number) => (max ? (Math.max(0, cents) / max) * 100 : 0);

  return (
    <section
      aria-labelledby="recurring-charges-heading"
      className="mt-8 border-t border-border pt-6 text-sm/6"
    >
      <h3 id="recurring-charges-heading" className="font-medium text-foreground">
        Charges
      </h3>
      {charges.length === 0 ? (
        <p className="pt-2 text-muted-foreground">No charges yet.</p>
      ) : (
        <>
          {recent.length > 1 ? (
            <figure className="pt-3">
              <figcaption className="sr-only">
                The last {recent.length} charges, oldest first:{" "}
                {recent
                  .map((charge) => `${charge.date}: ${formatCents(charge.amountCents)}`)
                  .join(", ")}
                .
              </figcaption>
              <div className="flex items-start justify-between text-xs/4 text-muted-foreground tabular-nums">
                <span>{formatCompactCents(max)}</span>
              </div>
              <div
                aria-hidden="true"
                className="relative mt-1 flex h-20 items-end gap-1 border-b border-border-muted"
              >
                {recent.map((charge) => (
                  <div
                    key={charge.transactionId}
                    title={`${formatDayMonth(charge.date)}: ${formatCents(charge.amountCents)}`}
                    className="flex h-full min-w-0 flex-1 items-end justify-center"
                  >
                    <div
                      className="h-(--h) w-full max-w-4 rounded-t-[2px] bg-chart-1"
                      style={{ "--h": `${height(charge.amountCents)}%` } as CSSProperties}
                    />
                  </div>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="flex justify-between pt-1 text-xs/4 text-muted-foreground"
              >
                <span>{chargeDate(recent[0]!.date, today)}</span>
                <span>{chargeDate(recent.at(-1)!.date, today)}</span>
              </div>
            </figure>
          ) : null}
          <table className="mt-3 w-full">
            <caption className="sr-only">Every charge, newest first</caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Account</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-muted">
              {charges.map((charge) => (
                <tr key={charge.transactionId}>
                  <td className="py-2 pr-3 whitespace-nowrap text-foreground">
                    {chargeDate(charge.date, today)}
                  </td>
                  <td className="w-full max-w-0 truncate py-2 pr-3 text-muted-foreground">
                    {charge.accountName}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap text-foreground tabular-nums">
                    {formatCents(charge.amountCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
