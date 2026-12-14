import { useCallback, useEffect, useRef, useState } from "react";

import type { Api } from "./api";
import { MAX_SUGGESTED_REPOSITORIES, toggleSuggestion, type RepoRef } from "./repo-suggestions";

/**
 * The person's suggested repositories, read from the server, and a toggle that saves at once. A
 * failed save goes back to the last list the server confirmed and reports why.
 */
export function useRepoSuggestions(api: Api) {
  /** Null until loaded. A control plane without the route reads as an empty list. */
  const [suggestions, setSuggestions] = useState<RepoRef[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef<RepoRef[]>([]);
  // Saves run one after another, so a quick second tap can't land before the first.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    api
      .getRepositorySuggestions()
      .then(({ repositories }) => {
        if (cancelled) return;
        saved.current = repositories;
        setSuggestions((current) => current ?? repositories);
      })
      .catch(() => {
        if (!cancelled) setSuggestions((current) => current ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  // What's on screen now, so a toggle builds on the latest list without a state updater.
  const shown = useRef<RepoRef[] | null>(null);
  useEffect(() => {
    shown.current = suggestions;
  }, [suggestions]);

  const toggle = useCallback(
    (repo: RepoRef) => {
      const before = shown.current ?? [];
      const next = toggleSuggestion(before, repo);
      if (next.length === before.length) {
        setError(`You can keep up to ${MAX_SUGGESTED_REPOSITORIES} suggested repositories.`);
        return;
      }
      shown.current = next;
      setSuggestions(next);
      setError(null);
      queue.current = queue.current.then(() =>
        api
          .setRepositorySuggestions(next)
          .then(({ repositories }) => {
            saved.current = repositories;
          })
          .catch((cause: unknown) => {
            shown.current = saved.current;
            setSuggestions(saved.current);
            setError(cause instanceof Error ? cause.message : "Couldn't save your suggestions.");
          })
      );
    },
    [api]
  );

  return { suggestions, toggle, error };
}
