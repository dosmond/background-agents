import type { BrowserWindowConstructorOptions } from "electron";

/** The window background while a page loads; matches the web app's dark background. */
export const WINDOW_BACKGROUND = "#141211";

/** Width the macOS window controls take at the top left, plus breathing room. */
const TRAFFIC_LIGHT_INSET_PX = 64;

/**
 * On macOS the window has no title bar: its controls sit inside the page's top row, the way
 * native editors do. Elsewhere the platform frame stays.
 */
export function windowChromeOptions(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  if (platform !== "darwin") return {};
  // Centers the controls on the sidebar's 48px header row.
  return { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 17 } };
}

/**
 * Styles the desktop app adds to the web app on macOS. Page headers and the sidebar's top row
 * drag the window, their controls stay clickable, and whatever the page marks with
 * `data-window-inset` moves clear of the window controls.
 */
export function windowChromeCss(platform: NodeJS.Platform): string | null {
  if (platform !== "darwin") return null;
  return `
    header, [data-window-drag] { -webkit-app-region: drag; }
    header :is(a, button, input, textarea, select, label, [role="button"], [role="combobox"], [contenteditable]),
    [data-window-drag] :is(a, button, input, textarea, select, label, [role="button"], [role="combobox"]) {
      -webkit-app-region: no-drag;
    }
    [data-window-inset] { margin-left: ${TRAFFIC_LIGHT_INSET_PX}px; }
  `;
}
