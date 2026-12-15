// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AdvisorChatResponse,
  AdvisorChatsResponse,
  ApiAdvisorTurn,
} from "@open-inspect/budget-advisor/api-types";
import { AdvisorChat } from "./advisor-chat";
import { AdvisorNewChat } from "./advisor-new-chat";

expect.extend(matchers);

const state = vi.hoisted(() => ({
  chats: undefined as unknown,
  chat: undefined as unknown,
  push: vi.fn(),
  askAdvisor: vi.fn(),
  askFollowUp: vi.fn(),
  deleteAdvisorChat: vi.fn(),
}));
vi.mock("@/hooks/use-budget", () => ({
  useBudgetAdvisorChats: () => ({ data: state.chats }),
  useBudgetAdvisorChat: () => ({ data: state.chat, error: undefined, loading: false }),
  useBudgetMonth: () => ({ data: undefined }),
  useBudgetActions: () => ({
    askAdvisor: state.askAdvisor,
    askFollowUp: state.askFollowUp,
    deleteAdvisorChat: state.deleteAdvisorChat,
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const TODAY = "2026-12-14";

function turn(extra: Partial<ApiAdvisorTurn> = {}): ApiAdvisorTurn {
  return {
    id: "turn-1",
    question: "Why am I spending more than last month?",
    status: "done",
    answer: "You have spent **$2,941** so far.\n\n{{block:1}}\n\nGroceries is a real change.",
    blocks: [
      {
        number: 1,
        block: {
          kind: "transactions",
          title: "Green Grocer in December",
          items: [
            {
              postedDate: "2026-12-13",
              merchant: "Green Grocer",
              category: "Groceries",
              accountName: "Rewards Card",
              amountCents: -7327,
            },
          ],
          count: 1,
          totalCents: -7327,
          query: "q=Green+Grocer&from=2026-12-01",
        },
      },
    ],
    steps: [{ summary: "Spending from 1 to 14 December: 38 transactions.", transactionCount: 38 }],
    followUps: ["Show the Green Grocer visits"],
    errorCode: null,
    createdAt: "2026-12-14T18:00:00Z",
    finishedAt: "2026-12-14T18:01:00Z",
    ...extra,
  };
}

function chatResponse(turns: ApiAdvisorTurn[]): AdvisorChatResponse {
  return {
    chat: {
      id: "chat-1",
      kind: "chat",
      title: "Why am I spending more than last month?",
      weekOf: null,
      createdAt: "2026-12-14T18:00:00Z",
      updatedAt: "2026-12-14T18:01:00Z",
      answering: turns.some((t) => t.status === "pending" || t.status === "running"),
    },
    turns,
  };
}

beforeEach(() => {
  state.chats = {
    unavailable: null,
    chats: [chatResponse([]).chat],
  } satisfies AdvisorChatsResponse;
  state.chat = chatResponse([turn()]);
  state.push.mockReset();
  state.askAdvisor.mockReset().mockResolvedValue({ chatId: "chat-2", turnId: "turn-2" });
  state.askFollowUp.mockReset().mockResolvedValue({ turnId: "turn-2" });
  state.deleteAdvisorChat.mockReset().mockResolvedValue({ ok: true });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("AdvisorChat", () => {
  it("shows the answer with its blocks, its working and its follow-ups", () => {
    render(<AdvisorChat id="chat-1" today={TODAY} />);
    expect(screen.getByText("$2,941")).toHaveClass("font-semibold");
    expect(screen.getByText("Looked at 38 transactions")).toBeInTheDocument();
    const block = screen
      .getByRole("heading", { name: "Green Grocer in December" })
      .closest("section")!;
    expect(within(block).getByRole("link", { name: "Open in Transactions" })).toHaveAttribute(
      "href",
      "/budget/transactions?q=Green+Grocer&from=2026-12-01"
    );
    expect(within(block).getAllByText("−$73.27").length).toBeGreaterThan(0);
    expect(screen.queryByText(/\{\{block/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show the Green Grocer visits" }));
    expect(state.askFollowUp).toHaveBeenCalledWith("chat-1", "Show the Green Grocer visits", TODAY);
  });

  it("shows progress, and holds questions, while the advisor works", () => {
    state.chat = chatResponse([
      turn({ status: "running", answer: null, followUps: [], finishedAt: null }),
    ]);
    render(<AdvisorChat id="chat-1" today={TODAY} />);
    expect(screen.getByText("Spending from 1 to 14 December: 38 transactions.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Ask the advisor" }).closest("form")!).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("explains a failure and offers to ask again", () => {
    state.chat = chatResponse([
      turn({ status: "failed", answer: null, errorCode: "subscription_unavailable" }),
    ]);
    render(<AdvisorChat id="chat-1" today={TODAY} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/No Claude subscription/);
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(state.askFollowUp).toHaveBeenCalledWith(
      "chat-1",
      "Why am I spending more than last month?",
      TODAY
    );
  });

  it("sends a follow-up with Enter", async () => {
    render(<AdvisorChat id="chat-1" today={TODAY} />);
    const box = screen.getByRole("textbox", { name: "Ask the advisor" });
    fireEvent.change(box, { target: { value: "And groceries?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(state.askFollowUp).toHaveBeenCalledWith("chat-1", "And groceries?", TODAY)
    );
    await waitFor(() => expect(box).toHaveValue(""));
  });
});

describe("AdvisorNewChat", () => {
  it("starts a chat and opens it", async () => {
    render(<AdvisorNewChat today={TODAY} />);
    fireEvent.click(screen.getByRole("button", { name: "Which subscriptions am I paying for?" }));
    await waitFor(() => expect(state.push).toHaveBeenCalledWith("/budget/advisor/chat-2"));
    expect(state.askAdvisor).toHaveBeenCalledWith("Which subscriptions am I paying for?", TODAY);
  });

  it("says so when the advisor is not set up", () => {
    state.chats = { unavailable: "not_configured", chats: [] } satisfies AdvisorChatsResponse;
    render(<AdvisorNewChat today={TODAY} />);
    expect(screen.getByText(/not set up on this deployment/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask the advisor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
