"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRightIcon } from "@/components/ui/icons";
import { useBudgetActions, useBudgetAdvisorChats, useBudgetMonth } from "@/hooks/use-budget";
import { latestBrief, starterQuestions } from "@/lib/budget-advisor";
import { formatDayMonth, formatMonthName } from "@/lib/budget-format";
import { AdvisorComposer } from "./advisor-composer";
import { AdvisorLayout } from "./advisor-layout";

export const ADVISOR_UNAVAILABLE_NOTE =
  "The advisor is not set up on this deployment, so it cannot answer questions yet.";

export function AdvisorNewChat({ today }: { today: string }) {
  const router = useRouter();
  const { askAdvisor } = useBudgetActions();
  const { data } = useBudgetAdvisorChats();
  const { data: month } = useBudgetMonth(today);
  const unavailable = data?.unavailable != null;
  const brief = latestBrief(data?.chats ?? []);
  const starters = starterQuestions(
    month
      ? {
          name: formatMonthName(month.month),
          previousName: formatMonthName(month.previousMonth),
          differenceCents: month.spentCents - month.previousSpentCents,
        }
      : null
  );

  const ask = async (question: string) => {
    try {
      const { chatId } = await askAdvisor(question, today);
      router.push(`/budget/advisor/${encodeURIComponent(chatId)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The advisor could not take that");
      throw error;
    }
  };

  return (
    <AdvisorLayout currentId={null} title="New chat" today={today}>
      <div className="flex flex-1 flex-col justify-center gap-8 pb-16 text-sm/6">
        <div className="flex flex-col gap-2">
          <h2 className="text-2xl font-semibold tracking-tight text-balance text-foreground">
            Ask about your money
          </h2>
          <p className="text-pretty text-muted-foreground">
            Answers are worked out from your own transactions and balances, and show the figures
            they came from.
          </p>
        </div>
        <AdvisorComposer
          placeholder="Ask a question"
          disabled={unavailable}
          disabledReason={unavailable ? ADVISOR_UNAVAILABLE_NOTE : null}
          onAsk={ask}
        />
        <section aria-labelledby="starters-heading">
          <h2 id="starters-heading" className="text-base/7 font-semibold text-foreground">
            From your accounts
          </h2>
          <ul role="list" className="divide-y divide-border-muted pt-1">
            {starters.map((starter) => (
              <li key={starter.question} className="relative flex items-center gap-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">
                    <button
                      type="button"
                      disabled={unavailable}
                      onClick={() => void ask(starter.question).catch(() => undefined)}
                      className="text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-hidden disabled:opacity-50"
                    >
                      <span className="absolute inset-0" />
                      {starter.question}
                    </button>
                  </p>
                  <p className="text-muted-foreground">{starter.note}</p>
                </div>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </li>
            ))}
          </ul>
        </section>
        {brief?.weekOf ? (
          <section aria-labelledby="brief-heading" className="border-t border-border pt-6">
            <div className="flex items-baseline justify-between gap-4">
              <h2 id="brief-heading" className="text-base/7 font-semibold text-foreground">
                Latest brief
              </h2>
              <Link
                href={`/budget/advisor/${encodeURIComponent(brief.id)}`}
                className="font-medium text-accent hover:underline"
              >
                Read it
              </Link>
            </div>
            <p className="pt-1 text-pretty text-muted-foreground">
              Week of {formatDayMonth(brief.weekOf)}
              {brief.answering ? ", still being written" : ""}. Ask about anything in it from there.
            </p>
          </section>
        ) : null}
      </div>
    </AdvisorLayout>
  );
}
