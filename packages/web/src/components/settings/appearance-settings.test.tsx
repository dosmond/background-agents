// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceSettings } from "./appearance-settings";

expect.extend(matchers);

const themeState = vi.hoisted(() => ({ theme: "system", setTheme: vi.fn() }));
vi.mock("next-themes", () => ({ useTheme: () => themeState }));

beforeEach(() => {
  localStorage.clear();
  themeState.theme = "system";
  themeState.setTheme.mockReset();
});
afterEach(cleanup);

function storedColorSchemeMode() {
  return JSON.parse(localStorage.getItem("syntax-highlight-preferences:v1") ?? "{}")
    .colorSchemeMode;
}

describe("AppearanceSettings", () => {
  it("applies a named palette as a dark theme", async () => {
    const user = userEvent.setup();
    render(<AppearanceSettings />);
    expect(screen.getByLabelText("Color palette")).toHaveTextContent("Default");

    await user.click(screen.getByLabelText("Color palette"));
    await user.click(await screen.findByRole("option", { name: "Tokyo Night" }));

    expect(themeState.setTheme).toHaveBeenCalledWith("tokyonight");
    expect(storedColorSchemeMode()).toBe("dark");
  });

  it("shows an active palette as dark and restores the default palette", async () => {
    themeState.theme = "gruvbox";
    const user = userEvent.setup();
    render(<AppearanceSettings />);
    expect(screen.getByLabelText("Color palette")).toHaveTextContent("Gruvbox");
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByLabelText("Color palette"));
    await user.click(await screen.findByRole("option", { name: "Default" }));
    expect(themeState.setTheme).toHaveBeenLastCalledWith("dark");

    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(themeState.setTheme).toHaveBeenLastCalledWith("light");
    expect(storedColorSchemeMode()).toBe("light");
  });

  it("changes and persists the light and dark themes through their labeled triggers", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<AppearanceSettings />);
    expect(screen.getByLabelText("Light theme")).toHaveTextContent("Atom One Light");
    expect(screen.getByLabelText("Dark theme")).toHaveTextContent("Atom One Dark");

    await user.click(screen.getByLabelText("Light theme"));
    await user.click(await screen.findByRole("option", { name: "GitHub" }));
    await user.click(screen.getByLabelText("Dark theme"));
    await user.click(await screen.findByRole("option", { name: "GitHub Dark" }));

    expect(screen.getByLabelText("Light theme")).toHaveTextContent("GitHub");
    expect(screen.getByLabelText("Dark theme")).toHaveTextContent("GitHub Dark");
    unmount();
    render(<AppearanceSettings />);
    expect(screen.getByLabelText("Light theme")).toHaveTextContent("GitHub");
    expect(screen.getByLabelText("Dark theme")).toHaveTextContent("GitHub Dark");
  });

  it("supports keyboard selection and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<AppearanceSettings />);
    const trigger = screen.getByRole("combobox", { name: "Light theme" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "Atom One Light" })).toHaveFocus()
    );
    await user.keyboard("{ArrowDown}{Enter}");
    expect(trigger).toHaveTextContent("GitHub");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
