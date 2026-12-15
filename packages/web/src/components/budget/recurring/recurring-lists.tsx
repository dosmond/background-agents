"use client";

import { useState } from "react";
import Link from "next/link";
import type { ApiRecurringSeries, RecurringResponse } from "@open-inspect/budget-advisor/api-types";
import { Collapse } from "@/components/ui/collapse";
import { ChevronDownIcon } from "@/components/ui/icons";
import { formatDayMonth, formatWholeCents } from "@/lib/budget-format";
import {
  CADENCE_LABELS,
  dueAmount,
  dueDay,
  groupByKind,
  groupUpcoming,
  nextChargeText,
  recurringAmount,
} from "@/lib/budget-recurring";
import { cn } from "@/lib/utils";
import { MerchantLogo } from "../merchant-logo";
import { ClaudeMarker } from "../transactions/claude-marker";

const ROW_LINK =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** A name that opens the payment; the whole row is its target. */
function RowLink({ href, open, children }: { href: string; open: boolean; children: string }) {
  return (
    <Link href={href} scroll={false} aria-current={open ? "true" : undefined} className={ROW_LINK}>
      <span className="absolute inset-0" />
      {children}
    </Link>
  );
}

export function MayHaveEndedMarker() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
      May have ended
    </span>
  );
}

/** Charges due over the next days, a day at a time. */
export function UpcomingCharges({
  upcoming,
  series,
  today,
  openId,
  hrefFor,
}: {
  upcoming: RecurringResponse["upcoming"];
  /** The active payments, to tell which charges vary. */
  series: ApiRecurringSeries[];
  today: string;
  openId: string | null;
  hrefFor: (id: string) => string;
}) {
  const days = groupUpcoming(upcoming.items);
  return (
    <section aria-labelledby="recurring-upcoming-heading" className="text-sm/6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="recurring-upcoming-heading" className="text-base/7 font-semibold text-foreground">
          Upcoming
        </h2>
        <p className="text-muted-foreground">Next {upcoming.days} days</p>
      </div>
      {days.length === 0 ? (
        <p className="pt-2 text-muted-foreground">Nothing due in the next {upcoming.days} days.</p>
      ) : (
        <div className="-mx-3">
          <table className="w-full">
            <thead className="sr-only">
              <tr>
                <th scope="col">Payment</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            {days.map((day) => (
              <tbody key={day.date} className="divide-y divide-border-muted">
                <tr>
                  <th scope="colgroup" colSpan={2} className="pt-5 pb-1 text-left font-normal">
                    <p className="px-3 font-semibold text-foreground">{dueDay(day.date, today)}</p>
                  </th>
                </tr>
                {day.items.map((item) => {
                  const open = item.seriesId === openId;
                  return (
                    <tr
                      key={`${item.seriesId}-${item.date}`}
                      className={cn("relative hover:bg-muted/50", open && "lg:bg-accent-muted")}
                    >
                      <td className="w-full max-w-0 py-2.5 pr-4 pl-3">
                        <div className="flex items-center gap-3">
                          <MerchantLogo name={item.name} logoUrl={item.logoUrl} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-foreground">
                              <RowLink href={hrefFor(item.seriesId)} open={open}>
                                {item.name}
                              </RowLink>
                            </p>
                            {item.accountName ? (
                              <p className="truncate text-muted-foreground">{item.accountName}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap text-foreground tabular-nums">
                        {dueAmount(item, series)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}

function SeriesRows({
  series,
  today,
  openId,
  hrefFor,
  muted = false,
}: {
  series: ApiRecurringSeries[];
  today: string;
  openId: string | null;
  hrefFor: (id: string) => string;
  muted?: boolean;
}) {
  return (
    <tbody className="divide-y divide-border-muted">
      {series.map((item) => {
        const open = item.id === openId;
        const faded = muted || item.mayHaveEnded;
        const when = muted
          ? `Last charged ${formatDayMonth(item.lastChargeDate)}`
          : item.mayHaveEnded
            ? null
            : nextChargeText(item, today);
        return (
          <tr
            key={item.id}
            className={cn("relative hover:bg-muted/50", open && "lg:bg-accent-muted")}
          >
            <td className="w-full max-w-0 py-3 pr-4 pl-3">
              <div className="flex items-start gap-3">
                <MerchantLogo
                  name={item.name}
                  logoUrl={item.logoUrl}
                  className={cn("mt-1", faded && "opacity-60")}
                />
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "flex items-center gap-2 font-medium",
                      faded ? "text-muted-foreground" : "text-foreground"
                    )}
                  >
                    <span className="truncate">
                      <RowLink href={hrefFor(item.id)} open={open}>
                        {item.name}
                      </RowLink>
                    </span>
                    {item.decidedBy === "claude" && !muted ? (
                      <ClaudeMarker
                        reason={item.reviewReason}
                        decided="decided this recurs"
                        className="shrink-0"
                      />
                    ) : null}
                  </p>
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <span className="truncate">
                      {[CADENCE_LABELS[item.cadence], when].filter(Boolean).join(" · ")}
                    </span>
                    {item.mayHaveEnded && !muted ? <MayHaveEndedMarker /> : null}
                  </p>
                </div>
              </div>
            </td>
            <td
              className={cn(
                "py-3 pr-3 text-right align-top whitespace-nowrap tabular-nums",
                faded ? "text-muted-foreground" : "text-foreground"
              )}
            >
              {recurringAmount(item)}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}

/** Every active payment by kind, each kind with what it comes to a month. */
export function AllRecurring({
  series,
  today,
  openId,
  hrefFor,
}: {
  series: ApiRecurringSeries[];
  today: string;
  openId: string | null;
  hrefFor: (id: string) => string;
}) {
  const groups = groupByKind(series);
  return (
    <section aria-labelledby="recurring-all-heading" className="text-sm/6">
      <h2 id="recurring-all-heading" className="text-base/7 font-semibold text-foreground">
        All recurring payments
      </h2>
      {groups.length === 0 ? (
        <p className="pt-2 text-muted-foreground">None confirmed yet.</p>
      ) : (
        groups.map((group) => (
          <div key={group.kind} className="pt-5">
            <div className="flex items-baseline justify-between gap-4 border-b border-border pb-1">
              <h3 className="font-semibold text-foreground">{group.label}</h3>
              <p className="text-muted-foreground tabular-nums">
                {formatWholeCents(
                  group.items
                    .filter((item) => !item.mayHaveEnded)
                    .reduce((sum, item) => sum + item.monthlyAmountCents, 0)
                )}{" "}
                a month
              </p>
            </div>
            <div className="-mx-3">
              <table className="w-full">
                <caption className="sr-only">{group.label}</caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">Payment</th>
                    <th scope="col">Amount</th>
                  </tr>
                </thead>
                <SeriesRows series={group.items} today={today} openId={openId} hrefFor={hrefFor} />
              </table>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/** Payments the owner cancelled, folded away at the end. Nothing when there are none. */
export function CancelledRecurring({
  cancelled,
  today,
  openId,
  hrefFor,
}: {
  cancelled: ApiRecurringSeries[];
  today: string;
  openId: string | null;
  hrefFor: (id: string) => string;
}) {
  const [open, setOpen] = useState(false);
  if (cancelled.length === 0) return null;
  return (
    <section aria-labelledby="recurring-cancelled-heading" className="text-sm/6">
      <h2 id="recurring-cancelled-heading">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="recurring-cancelled"
          onClick={() => setOpen((value) => !value)}
          className="flex items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground"
        >
          Cancelled ({cancelled.length})
          <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
      </h2>
      <Collapse open={open} id="recurring-cancelled">
        <div className="-mx-3 pt-2">
          <table className="w-full">
            <caption className="sr-only">Cancelled</caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">Payment</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <SeriesRows series={cancelled} today={today} openId={openId} hrefFor={hrefFor} muted />
          </table>
        </div>
      </Collapse>
    </section>
  );
}
