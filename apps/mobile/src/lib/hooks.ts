import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { ApiError } from "./api";
import { currentInterval, noteInteraction, onAttentionReturn } from "./attention";
import type {
  ChildSessionSummary,
  SessionDiffFile,
  SessionDiffRepository,
  SessionDiffState,
  SessionListItem,
  SessionSnapshot,
  SessionStatus,
} from "./api-types";
import { useApi } from "./auth";
import { appendPage, OVERVIEW_TRANSACTION_COUNT } from "./budget";
import { ADVISOR_POLL_INTERVAL_MS, hasOpenTurn } from "./budget-advisor";
import type {
  BudgetInstitution,
  BudgetTransaction,
  MonthOverviewResponse,
  TransactionsResponse,
} from "./budget-types";
import { readingOrder } from "./canvas";
import { deriveSubagents, subagentFeed } from "./subagents";

/** Poll interval while the agent is working, so streamed text feels live. */
export const ACTIVE_POLL_INTERVAL_MS = 1_500;
/** Poll interval for an open idle session, so a prompt sent elsewhere shows up quickly. */
export const OPEN_SESSION_POLL_INTERVAL_MS = 5_000;
/** Poll interval for the session list when nothing is running. */
export const IDLE_POLL_INTERVAL_MS = 15_000;
/**
 * How often the subagent list, child sessions and a subagent's feed refresh while work runs. Slower
 * than the session itself: each poll is a Worker request, and the deployment runs on a request cap.
 */
export const SUBAGENT_POLL_INTERVAL_MS = 5_000;
/**
 * How often a session's canvas refreshes while the agent works. The app has no socket to hear
 * `canvas_changed` on, and each poll is a Worker request, so this is slower than the session.
 */
export const CANVAS_POLL_INTERVAL_MS = 5_000;

interface PolledResource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  refresh(): Promise<void>;
}

/**
 * Load `load` now, then again every `intervalFor(data)` milliseconds while the screen is focused
 * and the app is in the foreground, slowed down while nobody is using the app (see attention.ts).
 * A 401 signs the user out: the token was revoked or expired.
 *
 * `intervalFor` may return `null` to stop polling. A change of `wakeKey` loads again at once and
 * resumes polling without clearing the data (a change of `key` clears it).
 */
function usePolledResource<T>(
  load: () => Promise<T>,
  intervalFor: (data: T | null) => number | null,
  key: string,
  wakeKey = ""
): PolledResource<T> {
  const { signOut } = useApi();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const dataRef = useRef<T | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const intervalRef = useRef(intervalFor);
  intervalRef.current = intervalFor;

  const fetchOnce = useCallback(async () => {
    try {
      const next = await loadRef.current();
      dataRef.current = next;
      setData(next);
      setError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.isUnauthorized) {
        await signOut("Your access expired or was revoked. Sign in again.");
        return;
      }
      setError(cause instanceof Error ? cause.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }, [signOut]);

  useEffect(() => {
    dataRef.current = null;
    setData(null);
    setLoading(true);
  }, [key]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let foreground = AppState.currentState === "active";

      const tick = async () => {
        if (cancelled) return;
        if (foreground) await fetchOnce();
        if (cancelled) return;
        const interval = intervalRef.current(dataRef.current);
        if (interval !== null) timer = setTimeout(tick, currentInterval(interval));
      };
      void tick();

      const tickNow = () => {
        if (timer) clearTimeout(timer);
        void tick();
      };
      const subscription = AppState.addEventListener("change", (next) => {
        const wasForeground = foreground;
        foreground = next === "active";
        if (foreground && !wasForeground) {
          noteInteraction();
          tickNow();
        }
      });
      const stopWaking = onAttentionReturn(tickNow);
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
        subscription.remove();
        stopWaking();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fetchOnce, key, wakeKey])
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await fetchOnce();
    setRefreshing(false);
  }, [fetchOnce]);

  return { data, error, loading, refreshing, refresh };
}

export function isWorking(snapshot: SessionSnapshot | null): boolean {
  if (!snapshot) return false;
  const { session, promptQueue } = snapshot;
  return (
    Boolean(session.isProcessing) ||
    promptQueue.length > 0 ||
    ["pending", "spawning", "connecting", "warming"].includes(session.sandboxStatus)
  );
}

/**
 * Whether an agent owns this child session, read once from its parent's child list (ownership is
 * kept there, not in the session itself). A child without a kind predates kinds and is owned.
 */
export function useAgentOwnedChild(sessionId: string, parentSessionId: string | null | undefined) {
  const { api } = useApi();
  const resource = usePolledResource(
    async () => {
      if (!parentSessionId) return false;
      const { children } = await api.listChildren(parentSessionId);
      const child = children.find((candidate) => candidate.id === sessionId);
      return Boolean(child && child.childKind !== "handoff");
    },
    () => null,
    `owned-child:${sessionId}:${parentSessionId ?? ""}`
  );
  return { agentOwned: resource.data ?? false, refresh: resource.refresh };
}

export function useSessionSnapshot(sessionId: string) {
  const { api } = useApi();
  return usePolledResource(
    () => api.getSession(sessionId),
    (snapshot) => (isWorking(snapshot) ? ACTIVE_POLL_INTERVAL_MS : OPEN_SESSION_POLL_INTERVAL_MS),
    `session:${sessionId}`
  );
}

export type SessionFilter = "recent" | "archived";

export function useSessionList(filter: SessionFilter) {
  const { api } = useApi();
  return usePolledResource<SessionListItem[]>(
    async () => {
      if (filter === "archived")
        return (await api.listSessions({ status: "archived", limit: 100 })).sessions;
      const { sessions } = await api.listSessions({ limit: 100 });
      return sessions.filter(
        (session) => session.status !== "archived" && !session.parentSessionId
      );
    },
    (sessions) =>
      sessions?.some((session) => session.status === "active") ? 5_000 : IDLE_POLL_INTERVAL_MS,
    `sessions:${filter}`
  );
}

export function statusTone(status: SessionStatus): "running" | "success" | "danger" | "muted" {
  if (status === "active") return "running";
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  return "muted";
}

/** How often a live elapsed time ticks. */
export const ELAPSED_TICK_INTERVAL_MS = 1_000;

/** The current time, ticking every `ELAPSED_TICK_INTERVAL_MS` while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), ELAPSED_TICK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * A session's subagents and child sessions. The subagent reports are polled at the active cadence
 * while the session works, and once more when it stops; they are merged with any the snapshot's
 * timeline already holds, along with its `task` calls for runtimes that send no reports.
 */
export function useSubagents(sessionId: string, snapshot: SessionSnapshot | null) {
  const { api } = useApi();
  const working = isWorking(snapshot);
  const resource = usePolledResource(
    async () => {
      const [reports, children] = await Promise.all([
        api.listAllEvents(sessionId, { type: "subagent" }),
        // A failed child list should not hide the subagents.
        api.listChildren(sessionId).then(
          (result) => result.children,
          (cause: unknown) => {
            if (cause instanceof ApiError && cause.isUnauthorized) throw cause;
            return [] as ChildSessionSummary[];
          }
        ),
      ]);
      return { reports: reports.map((row) => row.data), children };
    },
    () => (working ? SUBAGENT_POLL_INTERVAL_MS : null),
    `subagents:${sessionId}`,
    String(working)
  );

  const reports = resource.data?.reports;
  const subagents = useMemo(
    () =>
      deriveSubagents(
        [
          ...(snapshot?.timeline.events ?? []).map(
            (envelope) => envelope.event as Record<string, unknown>
          ),
          ...(reports ?? []),
        ],
        { working }
      ),
    [snapshot, reports, working]
  );
  return { subagents, children: resource.data?.children ?? [], refresh: resource.refresh };
}

/**
 * The boards on a session's design canvas, in reading order. Polled while the session works, and
 * once more when it stops, since only the agent draws. `refresh` reloads on demand, which picks up
 * an undo made on the web while the session is idle.
 */
export function useCanvas(sessionId: string, working: boolean) {
  const { api } = useApi();
  const resource = usePolledResource(
    () => api.getCanvas(sessionId),
    () => (working ? CANVAS_POLL_INTERVAL_MS : null),
    `canvas:${sessionId}`,
    String(working)
  );
  const boards = useMemo(() => readingOrder(resource.data?.boards ?? []), [resource.data]);
  return { ...resource, boards };
}

/**
 * One subagent's feed: its tool calls and the `task` call that ran it, polled at the active
 * cadence while the subagent runs, and once more when it stops.
 */
export function useSubagentFeed(
  sessionId: string,
  messageId: string,
  taskCallId: string,
  running: boolean
) {
  const { api } = useApi();
  return usePolledResource(
    async () => {
      const rows = await api.listAllEvents(sessionId, { type: "tool_call", messageId });
      return subagentFeed(
        rows.map((row) => row.data),
        taskCallId
      );
    },
    () => (running ? SUBAGENT_POLL_INTERVAL_MS : null),
    `subagent-feed:${sessionId}:${messageId}:${taskCallId}`,
    String(running)
  );
}

/** One changed file of a session's current diff, with the repository it belongs to. */
export interface DiffFileRow {
  repository: SessionDiffRepository;
  file: SessionDiffFile;
  revisionId: string;
}

/** The files a diff state lists, and their line totals. */
export function diffSummary(state: SessionDiffState | null) {
  const current = state?.current;
  const rows: DiffFileRow[] = current
    ? current.repositories.flatMap((repository) =>
        (repository.files ?? []).map((file) => ({
          repository,
          file,
          revisionId: current.revisionId,
        }))
      )
    : [];
  let additions = 0;
  let deletions = 0;
  for (const { file } of rows) {
    additions += file.additions ?? 0;
    deletions += file.deletions ?? 0;
  }
  return {
    rows,
    additions,
    deletions,
    multiRepo: (current?.repositories.length ?? 0) > 1,
  };
}

/**
 * A session's changed files. Not polled: it loads when the session opens and again each time the
 * agent stops working, which is when the changes settle. `refresh` reloads on demand (pull to
 * refresh, or opening the Changes tab while the agent works).
 */
export function useSessionDiff(sessionId: string, working: boolean) {
  const { api } = useApi();
  const [data, setData] = useState<SessionDiffState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [stops, setStops] = useState(0);
  const wasWorking = useRef(working);

  useEffect(() => {
    if (wasWorking.current && !working) setStops((count) => count + 1);
    wasWorking.current = working;
  }, [working]);

  const load = useCallback(async () => {
    try {
      setData(await api.getDiff(sessionId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load changes");
    }
  }, [api, sessionId]);

  useEffect(() => {
    void load();
  }, [load, stops]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  return { data, error, loading: data === null && error === null, refreshing, refresh };
}

/**
 * Whether this sign-in can open Budget: the token's grant names budget.access and its owner is
 * the Owner. Asked once per sign-in; any refusal, or a deployment without Budget, hides it.
 */
export function useBudgetAccess(): boolean {
  const { api } = useApi();
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api.listAdvisorChats().then(
      () => !cancelled && setAllowed(true),
      () => !cancelled && setAllowed(false)
    );
    return () => {
      cancelled = true;
    };
  }, [api]);
  return allowed;
}

export interface BudgetOverview {
  month: MonthOverviewResponse;
  institutions: BudgetInstitution[];
  /** This month's newest transactions. */
  latest: BudgetTransaction[];
}

/** Budget's overview for `today`, loaded on focus and by pulling; bank data moves at sync. */
export function useBudgetOverview(today: string) {
  const { api } = useApi();
  return usePolledResource<BudgetOverview>(
    async () => {
      const [month, { institutions }, { items }] = await Promise.all([
        api.getBudgetMonth(today),
        api.getBudgetInstitutions(),
        api.listBudgetTransactions({
          from: `${today.slice(0, 7)}-01`,
          to: today,
          limit: OVERVIEW_TRANSACTION_COUNT,
        }),
      ]);
      return { month, institutions, latest: items };
    },
    () => null,
    `budget-overview:${today}`
  );
}

/** Rules Budget suggests, loaded on focus; they change only when categories do. */
export function useRuleSuggestions() {
  const { api } = useApi();
  return usePolledResource(
    () => api.listRuleSuggestions(),
    () => null,
    "rule-suggestions"
  );
}

/** Recurring payments as of `today`, loaded on focus and by pulling; they change at sync. */
export function useRecurring(today: string) {
  const { api } = useApi();
  return usePolledResource(
    () => api.getRecurring(today),
    () => null,
    `budget-recurring:${today}`
  );
}

export type RecurringResource = ReturnType<typeof useRecurring>;

/** One recurring payment with its charges and open alerts, loaded on focus and by pulling. */
export function useRecurringSeries(seriesId: string) {
  const { api } = useApi();
  return usePolledResource(
    () => api.getRecurringSeries(seriesId),
    () => null,
    `budget-recurring-series:${seriesId}`
  );
}

/** The advisor's chats and briefs, checked every few seconds while one is being answered. */
export function useAdvisorChats() {
  const { api } = useApi();
  return usePolledResource(
    () => api.listAdvisorChats(),
    (data) => (data?.chats.some((chat) => chat.answering) ? ADVISOR_POLL_INTERVAL_MS : null),
    "advisor-chats"
  );
}

/**
 * One chat, checked every ADVISOR_POLL_INTERVAL_MS while a turn is pending or running. `wake`
 * loads it again at once and resumes checking, as after asking a question.
 */
export function useAdvisorChat(chatId: string) {
  const { api } = useApi();
  const [wakeCount, setWakeCount] = useState(0);
  const resource = usePolledResource(
    () => api.getAdvisorChat(chatId),
    (data) => (hasOpenTurn(data?.turns) ? ADVISOR_POLL_INTERVAL_MS : null),
    `advisor-chat:${chatId}`,
    String(wakeCount)
  );
  const wake = useCallback(() => setWakeCount((count) => count + 1), []);
  return { ...resource, wake };
}

/**
 * Budget's transactions matching `q`, a page at a time. A change of `q` starts again from the
 * first page; `loadMore` follows `nextCursor`.
 */
export function useBudgetTransactions(q: string) {
  const { api, signOut } = useApi();
  const [data, setData] = useState<TransactionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // An answer to an earlier search is dropped when it arrives after a later one was asked.
  const generation = useRef(0);

  const fail = useCallback(
    async (cause: unknown) => {
      if (cause instanceof ApiError && cause.isUnauthorized) {
        await signOut("Your access expired or was revoked. Sign in again.");
        return;
      }
      setError(cause instanceof Error ? cause.message : "Something went wrong");
    },
    [signOut]
  );

  const loadFirst = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const page = await api.listBudgetTransactions({ q });
      if (mine !== generation.current) return;
      setData(page);
      setError(null);
    } catch (cause) {
      if (mine === generation.current) await fail(cause);
    }
  }, [api, q, fail]);

  // A new search keeps the rows shown until its first page arrives.
  useEffect(() => {
    void loadFirst();
  }, [loadFirst]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await loadFirst();
    setRefreshing(false);
  }, [loadFirst]);

  const loadMore = useCallback(async () => {
    const cursor = data?.nextCursor;
    if (!cursor || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    try {
      const page = await api.listBudgetTransactions({ q, cursor });
      if (mine !== generation.current) return;
      setData((current) => (current ? appendPage(current, page) : page));
    } catch (cause) {
      if (mine === generation.current) await fail(cause);
    } finally {
      setLoadingMore(false);
    }
  }, [api, q, data?.nextCursor, loadingMore, fail]);

  const loading = data === null && error === null;
  return { data, error, loading, refreshing, loadingMore, refresh, loadMore };
}
