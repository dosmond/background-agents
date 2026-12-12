"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { SandboxEvent } from "@/types/session";

interface SessionQuestions {
  /**
   * The turn of the session's latest message. A question asked in an earlier turn has been
   * answered: the agent ended that turn to wait, so any later message is its reply.
   */
  latestMessageId: string | null;
  /**
   * Sends an answer as the session's next message, resolving to an error to show, or `null` once
   * it is queued. Absent while the session can't take a message.
   */
  answer: ((text: string) => Promise<string | null>) | null;
}

const SessionQuestionsContext = createContext<SessionQuestions | null>(null);

/** Lets the agent's question cards in the session timeline send the user's answer. */
export function SessionQuestionsProvider({
  latestMessageId,
  answer,
  children,
}: SessionQuestions & { children: ReactNode }) {
  const value = useMemo(() => ({ latestMessageId, answer }), [latestMessageId, answer]);
  return (
    <SessionQuestionsContext.Provider value={value}>{children}</SessionQuestionsContext.Provider>
  );
}

/** Null outside a session page, where question cards are read-only. */
export function useSessionQuestions(): SessionQuestions | null {
  return useContext(SessionQuestionsContext);
}

/** The turn of the newest message sent to the session, queued ones included. */
export function findLatestUserMessageId(events: readonly SandboxEvent[]): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.type === "user_message" && event.messageId) return event.messageId;
  }
  return null;
}
