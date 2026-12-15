"use client";

import { useCallback, useState } from "react";
import { BudgetRequestError } from "@/hooks/use-budget";

/**
 * Runs one of the page's writes at a time: which one is under way (by a key the caller picks), and
 * the server's message when it fails.
 */
export function useRecurringAction() {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (key: string, write: () => Promise<unknown>) => {
    setBusyKey(key);
    setError(null);
    try {
      await write();
      return true;
    } catch (caught) {
      setError(
        caught instanceof BudgetRequestError ? caught.message : "Budget could not save that"
      );
      return false;
    } finally {
      setBusyKey(null);
    }
  }, []);
  return { busyKey, error, run };
}
