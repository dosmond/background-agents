import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { ApiError } from "./api";
import type { SessionListItem, SessionSnapshot, SessionStatus } from "./api-types";
import { useApi } from "./auth";

/** Poll interval while the agent is working, so streamed text feels live. */
export const ACTIVE_POLL_INTERVAL_MS = 1_500;
/** Poll interval for an open idle session, so a prompt sent elsewhere shows up quickly. */
export const OPEN_SESSION_POLL_INTERVAL_MS = 5_000;
/** Poll interval for the session list when nothing is running. */
export const IDLE_POLL_INTERVAL_MS = 15_000;

interface PolledResource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  refresh(): Promise<void>;
}

/**
 * Load `load` now, then again every `intervalFor(data)` milliseconds while the screen is focused
 * and the app is in the foreground. A 401 signs the user out: the token was revoked or expired.
 */
function usePolledResource<T>(
  load: () => Promise<T>,
  intervalFor: (data: T | null) => number,
  key: string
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
        timer = setTimeout(tick, intervalRef.current(dataRef.current));
      };
      void tick();

      const subscription = AppState.addEventListener("change", (next) => {
        const wasForeground = foreground;
        foreground = next === "active";
        if (foreground && !wasForeground) {
          if (timer) clearTimeout(timer);
          void tick();
        }
      });
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
        subscription.remove();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fetchOnce, key])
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

/** Sessions grouped the way the list shows them: what needs you, what's running, the rest. */
export function groupSessions(sessions: readonly SessionListItem[]) {
  const working: SessionListItem[] = [];
  const recent: SessionListItem[] = [];
  for (const session of sessions) {
    (session.status === "active" ? working : recent).push(session);
  }
  const byUpdated = (a: SessionListItem, b: SessionListItem) => b.updatedAt - a.updatedAt;
  return { working: working.sort(byUpdated), recent: recent.sort(byUpdated) };
}

export function statusTone(status: SessionStatus): "running" | "success" | "danger" | "muted" {
  if (status === "active") return "running";
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  return "muted";
}
