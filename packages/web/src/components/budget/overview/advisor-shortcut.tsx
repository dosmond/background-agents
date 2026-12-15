"use client";

import Link from "next/link";
import { useBudgetAdvisorChats } from "@/hooks/use-budget";
import { latestBrief } from "@/lib/budget-advisor";
import { formatDayMonth } from "@/lib/budget-format";

/** The latest weekly brief, and a way into the advisor. */
export function AdvisorShortcut() {
  const { data } = useBudgetAdvisorChats();
  if (!data || data.unavailable) return null;
  const brief = latestBrief(data.chats);

  return (
    <section aria-labelledby="advisor-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="advisor-heading" className="text-base/7 font-semibold text-foreground">
          Advisor
        </h2>
        <Link href="/budget/advisor" className="text-sm/6 font-medium text-accent hover:underline">
          Ask a question
        </Link>
      </div>
      <p className="pt-1 text-sm/6 text-pretty text-muted-foreground">
        {brief?.weekOf ? (
          <>
            {brief.answering ? "This week's brief is being written: " : "Your weekly brief: "}
            <Link
              href={`/budget/advisor/${encodeURIComponent(brief.id)}`}
              className="font-medium text-foreground hover:underline"
            >
              week of {formatDayMonth(brief.weekOf)}
            </Link>
            .
          </>
        ) : (
          "A brief on the week before arrives each Monday. Ask about your money any time."
        )}
      </p>
    </section>
  );
}
