"use client";

import { useState } from "react";
import { toast } from "sonner";
import useSWR, { mutate, useSWRConfig } from "swr";
import {
  childSessionListResponseSchema,
  type ChildSessionListResponse,
} from "@open-inspect/shared/types/sessions";
import { Button } from "@/components/ui/button";
import { browserApiFetch } from "@/lib/browser-api-fetch";
import { sessionActionErrorMessage } from "@/lib/session-action-error";

/** The parent's child list, shared with the parent's own child sessions section. */
const childrenKey = (parentSessionId: string) => `/api/sessions/${parentSessionId}/children`;

/**
 * Whether an agent owns this session: it is a child of another session and has not been taken
 * over or released. A child without a kind predates kinds and is owned. Reads the parent's child
 * list, since ownership lives in the session index rather than in the session's own state.
 */
export function useAgentOwnedChild(sessionId: string, parentSessionId: string | null | undefined) {
  const { fetcher } = useSWRConfig();
  const { data } = useSWR<ChildSessionListResponse>(
    parentSessionId ? childrenKey(parentSessionId) : null,
    fetcher
      ? (key: string) =>
          Promise.resolve(fetcher(key)).then((value) => childSessionListResponseSchema.parse(value))
      : null
  );
  const child = data?.children.find((candidate) => candidate.id === sessionId);
  return Boolean(child && child.childKind !== "handoff");
}

interface OwnedChildBarProps {
  sessionId: string;
  parentSessionId: string;
  onMessageAnyway: () => void;
}

/**
 * Stands in for the composer on a child an agent owns. Taking over makes the child the person's
 * own session; messaging anyway keeps the agent in charge and tells it a person stepped in.
 */
export function OwnedChildBar({ sessionId, parentSessionId, onMessageAnyway }: OwnedChildBarProps) {
  const [takingOver, setTakingOver] = useState(false);

  const takeOver = async () => {
    setTakingOver(true);
    try {
      const response = await browserApiFetch(`/api/sessions/${sessionId}/take-over`, {
        method: "POST",
      });
      if (!response.ok) {
        toast.error(await sessionActionErrorMessage(response, "Failed to take over session"));
        return;
      }
      await mutate(childrenKey(parentSessionId));
      toast.success("This session is yours now. Its results no longer go to the agent.");
    } catch {
      toast.error("Failed to take over session");
    } finally {
      setTakingOver(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pb-3 pt-2 sm:px-6">
      <div
        role="region"
        aria-label="Agent-owned session"
        className="flex flex-col gap-3 rounded-2xl bg-card p-4 ring-1 ring-border sm:flex-row sm:items-center sm:justify-between"
      >
        <p className="text-sm text-muted-foreground">
          An agent is running this session for its parent, and its results go back to that agent.
          Take it over to work in it yourself.
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onMessageAnyway}>
            Message anyway
          </Button>
          <Button size="sm" onClick={takeOver} disabled={takingOver}>
            {takingOver ? "Taking over…" : "Take over"}
          </Button>
        </div>
      </div>
    </div>
  );
}
