// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { SandboxEvent } from "@/types/session";
import { SessionQuestionsProvider } from "@/lib/session-questions";
import { SessionTimeline } from "./session-timeline";

expect.extend(matchers);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  // The timeline is virtualized; give jsdom a viewport so its rows mount.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
});

const database = {
  question: "Which database should the cache use?",
  options: [{ label: "Postgres", description: "Already deployed" }, { label: "Redis" }],
};
const scope = {
  question: "Which parts should change?",
  options: [{ label: "API" }, { label: "UI" }, { label: "Docs" }],
  multiSelect: true,
};

function userMessage(messageId: string, timestamp: number, content = "Add a cache"): SandboxEvent {
  return {
    type: "user_message",
    content,
    messageId,
    timestamp,
    author: { participantId: "participant-1", name: "Daniel" },
  };
}

function askUser(
  questions: unknown[],
  overrides: Partial<Extract<SandboxEvent, { type: "tool_call" }>> = {}
): SandboxEvent {
  return {
    type: "tool_call",
    tool: "ask-user",
    args: { questions },
    callId: "ask-1",
    messageId: "message-1",
    sandboxId: "sandbox-1",
    status: "completed",
    output: "The user now sees your questions.",
    timestamp: 110,
    ...overrides,
  };
}

/** A finished turn: the agent read a file, asked, and wrote its closing message. */
function askedTurn(question: SandboxEvent): SandboxEvent[] {
  return [
    userMessage("message-1", 100),
    {
      type: "tool_call",
      tool: "Read",
      args: { filePath: "/workspace/cache.ts" },
      callId: "read-1",
      messageId: "message-1",
      sandboxId: "sandbox-1",
      timestamp: 105,
    },
    question,
    {
      type: "token",
      messageId: "message-1",
      content: "I need one decision before I continue.",
      sandboxId: "sandbox-1",
      timestamp: 120,
    },
    {
      type: "execution_complete",
      messageId: "message-1",
      success: true,
      sandboxId: "sandbox-1",
      timestamp: 121,
    },
  ];
}

function renderTimeline(
  events: SandboxEvent[],
  answer: ((text: string) => Promise<string | null>) | null = vi.fn(async () => null),
  latestMessageId: string | null = "message-1"
) {
  render(
    <SessionQuestionsProvider latestMessageId={latestMessageId} answer={answer}>
      <SessionTimeline
        events={events}
        sessionId="session-1"
        currentParticipantId={null}
        participantProfiles={{}}
        isProcessing={false}
        showSkeleton={false}
        onLoadOlder={() => {}}
        onOpenMedia={() => {}}
      />
    </SessionQuestionsProvider>
  );
  return answer;
}

const card = () => screen.getByRole("form", { name: "Question from the agent" });

describe("ask-user question cards", () => {
  it("stays in view after the turn's work collapses", () => {
    renderTimeline(askedTurn(askUser([database])));

    expect(screen.getByRole("button", { name: /Worked for/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.queryByRole("button", { name: /Read cache\.ts/ })).not.toBeInTheDocument();
    expect(within(card()).getByText("Which database should the cache use?")).toBeInTheDocument();
    expect(within(card()).getByText("Waiting for your answer")).toBeInTheDocument();
    // Below the agent's closing message, where the turn ends.
    expect(
      screen.getByText("I need one decision before I continue.").compareDocumentPosition(card()) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("sends a lone single-choice question on one click", async () => {
    const answer = renderTimeline(askedTurn(askUser([database])));

    await userEvent.click(within(card()).getByRole("button", { name: /Redis/ }));

    expect(answer).toHaveBeenCalledWith("> Which database should the cache use?\nRedis");
    expect(await within(card()).findByText("Answered")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: /Postgres/ })).toBeDisabled();
  });

  it("sends a typed answer instead of an option", async () => {
    const answer = renderTimeline(askedTurn(askUser([database])));

    await userEvent.type(within(card()).getByLabelText("Your own answer"), "SQLite{Enter}");

    expect(answer).toHaveBeenCalledWith("> Which database should the cache use?\nSQLite");
  });

  it("collects every question's answer before sending them together", async () => {
    const answer = renderTimeline(askedTurn(askUser([database, scope])));
    const send = within(card()).getByRole("button", { name: "Send answers" });

    await userEvent.click(within(card()).getByRole("button", { name: /Postgres/ }));
    expect(answer).not.toHaveBeenCalled();
    expect(send).toBeDisabled();

    await userEvent.click(within(card()).getByRole("button", { name: "API" }));
    await userEvent.click(within(card()).getByRole("button", { name: "Docs" }));
    expect(within(card()).getByRole("button", { name: "Docs" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await userEvent.click(send);

    expect(answer).toHaveBeenCalledWith(
      [
        "> Which database should the cache use?",
        "Postgres",
        "",
        "> Which parts should change?",
        "API, Docs",
      ].join("\n")
    );
  });

  it("shows why an answer was not sent and lets the user try again", async () => {
    const answer = vi
      .fn<(text: string) => Promise<string | null>>()
      .mockResolvedValueOnce("Disconnected before the answer was sent.")
      .mockResolvedValueOnce(null);
    renderTimeline(askedTurn(askUser([database])), answer);

    await userEvent.click(within(card()).getByRole("button", { name: /Redis/ }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "Disconnected before the answer was sent."
    );

    await userEvent.click(within(card()).getByRole("button", { name: /Redis/ }));
    await waitFor(() => expect(within(card()).getByText("Answered")).toBeInTheDocument());
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it("shows a question as answered once a later message was sent", () => {
    renderTimeline(
      [...askedTurn(askUser([database])), userMessage("message-2", 200, "Redis")],
      vi.fn(async () => null),
      "message-2"
    );

    expect(within(card()).getByText("Answered")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: /Redis/ })).toBeDisabled();
    expect(within(card()).queryByLabelText("Your own answer")).not.toBeInTheDocument();
  });

  it("is read-only while the session can't take a message", () => {
    renderTimeline(askedTurn(askUser([database])), null);

    expect(within(card()).getByText("Question")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: /Redis/ })).toBeDisabled();
  });

  it("keeps a failed call as an ordinary tool row", () => {
    renderTimeline([
      userMessage("message-1", 100),
      askUser([{ question: "Which?", options: [] }], { status: "error", output: "not shown" }),
    ]);

    expect(screen.queryByRole("form", { name: "Question from the agent" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Question/ })).toBeInTheDocument();
  });

  it("gives each of two back-to-back questions its own card", () => {
    renderTimeline([
      userMessage("message-1", 100),
      askUser([database]),
      askUser([scope], { callId: "ask-2", timestamp: 111 }),
    ]);

    expect(screen.getAllByRole("form", { name: "Question from the agent" })).toHaveLength(2);
  });
});
