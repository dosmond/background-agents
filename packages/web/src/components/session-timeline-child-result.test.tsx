// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { ChildResultOrigin } from "@open-inspect/shared/types/child-results";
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
  sessionId: "parent",
  currentParticipantId: "participant-1",
  participantProfiles: {},
  onOpenMedia: () => {},
};

function childResultEvent(
  overrides: Partial<ChildResultOrigin> = {}
): Extract<SandboxEvent, { type: "user_message" }> {
  return {
    type: "user_message",
    content: '[Child session result] "Write docs" (child-1) finished.\n\nFinal reply:\nAll done.',
    messageId: "message-1",
    timestamp: 1,
    childResult: {
      kind: "child_result",
      childSessionId: "child-1",
      childTitle: "Write docs",
      terminalMessageId: "child-message-1",
      outcome: "completed",
      personPrompted: false,
      truncated: false,
      ...overrides,
    },
  };
}

describe("a child result in the parent's timeline", () => {
  it("renders collapsed as a result from the child, opening on demand", async () => {
    render(<EventItem {...eventProps} event={childResultEvent()} />);

    const toggle = screen.getByRole("button", { name: /Result from Write docs/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open child" })).toHaveAttribute(
      "href",
      "/session/child-1"
    );
    expect(screen.queryByText(/All done\./)).toBeNull();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/All done\./)).toBeInTheDocument();
  });

  it("names a failure, an untitled child, and a person's prompt", () => {
    render(
      <EventItem
        {...eventProps}
        event={childResultEvent({ outcome: "failed", childTitle: null, personPrompted: true })}
      />
    );

    expect(screen.getByRole("button", { name: /Result from child-1/ })).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("A person also prompted it")).toBeInTheDocument();
  });
});
