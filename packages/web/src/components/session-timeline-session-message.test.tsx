// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { SessionMessageOrigin } from "@open-inspect/shared/types/session-messages";
import type { SandboxEvent } from "@/types/session";
import { EventItem } from "./session-timeline";

expect.extend(matchers);
afterEach(cleanup);

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  ),
}));

const eventProps = {
  sessionId: "recipient",
  currentParticipantId: "participant-1",
  participantProfiles: {},
  onOpenMedia: () => {},
};

function sessionMessageEvent(
  origin: Partial<SessionMessageOrigin> = {},
  authorParticipantId = "participant-1"
): Extract<SandboxEvent, { type: "user_message" }> {
  return {
    type: "user_message",
    content: '[Message from another session] "Write docs" (session id: s-1)\n\nSchema changed.',
    messageId: "message-1",
    timestamp: 1,
    author: { participantId: authorParticipantId, name: "Dana" },
    sessionMessage: {
      kind: "session_message",
      messageId: "m-1",
      sender: { kind: "session", sessionId: "s-1", title: "Write docs" },
      ...origin,
    },
  };
}

describe("a session message in the recipient's timeline", () => {
  it("renders collapsed as a message from the sending session, linking to it", async () => {
    render(<EventItem {...eventProps} event={sessionMessageEvent()} />);

    const toggle = screen.getByRole("button", { name: /Message from Write docs/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "Open sender" })).toHaveAttribute(
      "href",
      "/session/s-1"
    );
    expect(screen.queryByText(/Schema changed\./)).toBeNull();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Schema changed\./)).toBeInTheDocument();
  });

  it("names an untitled sender by id and marks an urgent message", () => {
    render(
      <EventItem
        {...eventProps}
        event={sessionMessageEvent({
          urgent: true,
          sender: { kind: "session", sessionId: "s-9", title: null },
        })}
      />
    );
    expect(screen.getByRole("button", { name: /Message from s-9/ })).toBeInTheDocument();
    expect(screen.getByText("Urgent")).toBeInTheDocument();
  });

  it("names a person's message as yours, or by their name, without a sender link", () => {
    const fromPerson = { sender: { kind: "person" as const, userId: "u-1" } };
    render(<EventItem {...eventProps} event={sessionMessageEvent(fromPerson)} />);
    expect(screen.getByRole("button", { name: /Message from you/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open sender" })).toBeNull();
    cleanup();

    render(<EventItem {...eventProps} event={sessionMessageEvent(fromPerson, "participant-2")} />);
    expect(screen.getByRole("button", { name: /Message from Dana/ })).toBeInTheDocument();
  });
});
