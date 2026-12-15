"use client";

import { useState } from "react";
import type { ApiRuleSuggestion } from "@open-inspect/budget-advisor/api-types";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { BudgetRequestError, useBudgetActions, useBudgetRuleSuggestions } from "@/hooks/use-budget";
import { MerchantLogo } from "../merchant-logo";

/**
 * Rules Budget suggests above the transactions: a merchant whose last few transactions all went
 * to one category, by the owner's hand or the categoriser's. Shows nothing when there are none.
 */
export function RuleSuggestions() {
  const { data } = useBudgetRuleSuggestions();
  const { acceptRuleSuggestion, dismissRuleSuggestion } = useBudgetActions();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const suggestions = data?.suggestions ?? [];
  if (suggestions.length === 0) return null;

  async function act(suggestion: ApiRuleSuggestion, accept: boolean) {
    setBusyId(suggestion.id);
    setError(null);
    try {
      await (accept ? acceptRuleSuggestion : dismissRuleSuggestion)(suggestion.id);
    } catch (caught) {
      setError(
        caught instanceof BudgetRequestError ? caught.message : "Budget could not save that"
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="rule-suggestions-heading" className="pt-6 text-sm/6">
      <h2 id="rule-suggestions-heading" className="font-semibold text-foreground">
        Suggested rules
      </h2>
      <ul className="mt-2 divide-y divide-border-muted rounded-md border border-border">
        {suggestions.map((suggestion) => (
          <li key={suggestion.id} className="flex items-center gap-3 px-3 py-3 max-sm:flex-wrap">
            <MerchantLogo name={suggestion.merchantName} logoUrl={suggestion.logoUrl} />
            <p className="min-w-0 flex-1 text-pretty text-muted-foreground">
              Always put{" "}
              <span className="font-medium text-foreground">{suggestion.merchantName}</span> in{" "}
              <span className="font-medium text-foreground">{suggestion.categoryName}</span>? You or
              Claude put its last {suggestion.transactionCount} there.
            </p>
            <div className="flex shrink-0 gap-2 max-sm:w-full max-sm:justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busyId !== null}
                onClick={() => void act(suggestion, false)}
                aria-label={`Dismiss the rule for ${suggestion.merchantName}`}
              >
                Dismiss
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busyId !== null}
                onClick={() => void act(suggestion, true)}
                aria-label={`Add the rule for ${suggestion.merchantName}`}
              >
                Add rule
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {error ? (
        <ErrorBanner role="alert" className="mt-3">
          {error}
        </ErrorBanner>
      ) : null}
    </section>
  );
}
