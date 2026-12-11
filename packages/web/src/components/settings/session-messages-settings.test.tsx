// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { SessionMessagePreferences } from "@open-inspect/shared/types/session-messages";
import { SessionMessagesSettings } from "./session-messages-settings";

const mutate = vi.fn();
const setPreferences = vi.fn();
let preferences: SessionMessagePreferences | undefined;

vi.mock("@/hooks/use-session-message-preferences", () => ({
  useSessionMessagePreferences: () => ({ preferences, loading: false, error: undefined, mutate }),
  setSessionMessagePreferences: (input: SessionMessagePreferences) => setPreferences(input),
}));

expect.extend(matchers);
afterEach(cleanup);

describe("SessionMessagesSettings", () => {
  beforeEach(() => {
    preferences = { mode: "automatic" };
    mutate.mockReset();
    setPreferences.mockReset().mockImplementation(async (input) => input);
  });

  it("shows automatic delivery as on and saves off", async () => {
    render(<SessionMessagesSettings />);
    const toggle = screen.getByRole("switch", {
      name: "Deliver messages between sessions automatically",
    });
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);
    await waitFor(() => expect(setPreferences).toHaveBeenCalledWith({ mode: "off" }));
    expect(mutate).toHaveBeenCalledWith({ mode: "off" }, { revalidate: false });
  });

  it("disables the switch until the setting loads, and reports a failed save", async () => {
    preferences = undefined;
    render(<SessionMessagesSettings />);
    expect(screen.getByRole("switch")).toBeDisabled();
    cleanup();

    preferences = { mode: "off" };
    setPreferences.mockRejectedValue(new Error("Forbidden"));
    render(<SessionMessagesSettings />);
    const toggle = screen.getByRole("switch");
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });
});
