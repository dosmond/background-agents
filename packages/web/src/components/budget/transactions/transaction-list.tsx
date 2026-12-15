import Link from "next/link";
import { dayHeading, formatCents, formatSignedCents } from "@/lib/budget-format";
import {
  isUncategorised,
  transactionCategory,
  transactionTitle,
  type TransactionDay,
} from "@/lib/budget-transactions";
import { cn } from "@/lib/utils";
import { MerchantLogo } from "../merchant-logo";
import { ClaudeMarker } from "./claude-marker";

/** The transactions a day at a time, each day with what it adds up to. */
export function TransactionList({
  days,
  today,
  openId,
  hrefFor,
}: {
  days: TransactionDay[];
  today: string;
  openId: string | null;
  /** Where a row leads: the same list with that transaction open. */
  hrefFor: (id: string) => string;
}) {
  return (
    <div className="-mx-3">
      <table className="w-full text-sm/6">
        <thead className="sr-only">
          <tr>
            <th scope="col">Transaction</th>
            <th scope="col">Category</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        {days.map((day) => {
          const heading = dayHeading(day.date, today);
          return (
            <tbody key={day.date} className="divide-y divide-border-muted">
              <tr>
                <th scope="colgroup" colSpan={3} className="pt-8 pb-2 text-left font-normal">
                  <div className="flex items-baseline justify-between gap-4 px-3">
                    <p className="text-muted-foreground">
                      <span className="font-semibold text-foreground">{heading.label}</span>
                      {heading.detail ? ` ${heading.detail}` : null}
                    </p>
                    <p className="text-muted-foreground tabular-nums">
                      <span className="sr-only">Day total </span>
                      {formatCents(day.totalCents)}
                    </p>
                  </div>
                </th>
              </tr>
              {day.items.map((transaction) => {
                const uncategorised = isUncategorised(transaction);
                const category = transactionCategory(transaction);
                const open = transaction.id === openId;
                const byClaude = transaction.categorySource === "agent";
                return (
                  <tr
                    key={transaction.id}
                    className={cn("relative hover:bg-muted/50", open && "lg:bg-accent-muted")}
                  >
                    <td className="w-full max-w-0 py-3 pr-4 pl-3">
                      <div className="flex items-start gap-3">
                        <MerchantLogo
                          name={transactionTitle(transaction)}
                          logoUrl={transaction.logoUrl}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">
                            <Link
                              href={hrefFor(transaction.id)}
                              scroll={false}
                              aria-current={open ? "true" : undefined}
                              className="focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                            >
                              <span className="absolute inset-0" />
                              {transactionTitle(transaction)}
                            </Link>
                          </p>
                          <p className="flex items-center gap-2 text-muted-foreground">
                            <span className="truncate">
                              {transaction.accountName}
                              <span className="sm:hidden">
                                {" · "}
                                {uncategorised ? "Uncategorised" : category}
                              </span>
                            </span>
                            {byClaude ? (
                              <ClaudeMarker
                                reason={transaction.categoryReason}
                                className="sm:hidden"
                              />
                            ) : null}
                            {transaction.isPending ? (
                              <span className="inline-flex items-center rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                                Pending
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td
                      className={cn(
                        "py-3 pr-4 align-top whitespace-nowrap max-sm:hidden",
                        uncategorised ? "font-medium text-foreground" : "text-muted-foreground"
                      )}
                    >
                      <span className="inline-flex items-center gap-2">
                        {category}
                        {byClaude ? <ClaudeMarker reason={transaction.categoryReason} /> : null}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-right align-top whitespace-nowrap text-foreground tabular-nums">
                      {formatSignedCents(transaction.amountCents)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
