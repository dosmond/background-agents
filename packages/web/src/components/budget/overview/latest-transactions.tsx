import Link from "next/link";
import type { ApiTransaction } from "@open-inspect/budget-advisor/api-types";
import { formatCents, shortDay } from "@/lib/budget-format";
import { MerchantLogo } from "../merchant-logo";

export function LatestTransactions({
  transactions,
  today,
}: {
  transactions: ApiTransaction[];
  today: string;
}) {
  return (
    <section aria-labelledby="latest-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="latest-heading" className="text-base/7 font-semibold text-foreground">
          Latest transactions
        </h2>
        <Link
          href="/budget/transactions"
          className="text-sm/6 font-medium text-accent hover:underline"
        >
          See all
        </Link>
      </div>
      {transactions.length === 0 ? (
        <p className="pt-2 text-sm/6 text-muted-foreground">No transactions yet.</p>
      ) : (
        <table className="w-full text-sm/6">
          <thead className="sr-only">
            <tr>
              <th>Transaction</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-muted">
            {transactions.map((transaction) => (
              <tr key={transaction.id}>
                <td className="w-full max-w-0 py-3 pr-4">
                  <div className="flex items-start gap-3">
                    <MerchantLogo
                      name={transaction.merchantName ?? transaction.description}
                      logoUrl={transaction.logoUrl}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/budget/transactions?open=${encodeURIComponent(transaction.id)}`}
                        className="block truncate font-medium text-foreground hover:underline"
                      >
                        {transaction.merchantName ?? transaction.description}
                      </Link>
                      <p className="truncate text-muted-foreground">
                        {[
                          shortDay(transaction.postedDate, today),
                          transaction.isTransfer ? "Transfer" : transaction.categoryName,
                          transaction.isPending ? "Pending" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="py-3 text-right align-top whitespace-nowrap text-foreground tabular-nums">
                  {formatCents(transaction.amountCents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
