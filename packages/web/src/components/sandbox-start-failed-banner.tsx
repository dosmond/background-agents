"use client";

import { useState } from "react";
import { browserApiFetch } from "@/lib/browser-api-fetch";

/**
 * Shown when a session's sandbox failed (most often, it never started). Retry starts a fresh one; queued
 * messages then run in it. Without lifecycle permission the banner only explains.
 */
export function SandboxStartFailedBanner({
  sessionId,
  error,
  canRetry,
}: {
  sessionId: string;
  error: string | null;
  canRetry: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function retry() {
    if (pending) return;
    setPending(true);
    setMessage(null);
    try {
      const response = await browserApiFetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/sandbox-retry`,
        { method: "POST" }
      );
      const body = (await response.json().catch(() => ({}))) as {
        retried?: boolean;
        error?: string;
      };
      if (!response.ok) setMessage(body.error ?? "The retry could not be started.");
      else if (!body.retried) setMessage("The sandbox is already starting.");
    } catch {
      setMessage("Couldn't reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-destructive-border bg-destructive-muted px-4 py-3"
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-destructive">The sandbox failed.</p>
        {error && <p className="text-destructive/80">{error}</p>}
        {message && <p className="text-muted-foreground">{message}</p>}
      </div>
      {canRetry && (
        <button
          type="button"
          onClick={() => void retry()}
          disabled={pending}
          className="shrink-0 rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-destructive-foreground transition hover:bg-destructive/90 disabled:opacity-60"
        >
          {pending ? "Retrying…" : "Retry"}
        </button>
      )}
    </div>
  );
}
