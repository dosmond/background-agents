import { describe, expect, it } from "vitest";
import { windowChromeCss, windowChromeOptions } from "./window-chrome";

describe("window chrome", () => {
  it("hides the title bar only on macOS", () => {
    expect(windowChromeOptions("darwin")).toMatchObject({ titleBarStyle: "hiddenInset" });
    expect(windowChromeOptions("win32")).toEqual({});
    expect(windowChromeOptions("linux")).toEqual({});
  });

  it("lets headers drag the window while their controls stay clickable", () => {
    const css = windowChromeCss("darwin")!;
    expect(css).toMatch(/header, \[data-window-drag\] \{ -webkit-app-region: drag; \}/);
    expect(css).toMatch(/:is\(a, button[^)]*\)[\s\S]*-webkit-app-region: no-drag/);
    expect(css).toMatch(/\[data-window-inset\] \{ margin-left: \d+px; \}/);
    expect(windowChromeCss("win32")).toBeNull();
  });

  it("keeps dialogs and menus clickable where they cover a header", () => {
    expect(windowChromeCss("darwin")).toMatch(
      /\[role="dialog"\], \[role="menu"\], \[role="listbox"\] \{ -webkit-app-region: no-drag; \}/
    );
  });
});
