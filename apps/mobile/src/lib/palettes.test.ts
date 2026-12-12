import { describe, expect, it } from "vitest";

import {
  PALETTES,
  THEME_IDS,
  THEME_OPTIONS,
  isThemePreference,
  over,
  resolveTheme,
  withAlpha,
} from "./palettes";

const SOLID = /^#[0-9A-F]{6}$/;

describe("palettes", () => {
  it("mixes translucent colors the way the browser paints them", () => {
    expect(over("rgba(255, 255, 255, 0.05)", "#1a1a1a")).toBe("#252525");
    expect(over("rgba(255, 255, 255, 0.1)", "#1a1a1a")).toBe("#313131");
    expect(over("#7aa2f7", "#000000")).toBe("#7AA2F7");
  });

  it("keeps a color's hue when changing its opacity", () => {
    expect(withAlpha("#d4a54a", 0.15)).toBe("rgba(212, 165, 74, 0.15)");
  });

  it("gives every theme solid surfaces, borders and text", () => {
    for (const id of THEME_IDS) {
      const palette = PALETTES[id];
      for (const key of ["surface", "surfaceRaised", "surfacePressed", "border", "borderStrong"])
        expect(palette[key as keyof typeof palette], `${id}.${key}`).toMatch(SOLID);
    }
  });

  it("matches the web's default dark theme", () => {
    expect(PALETTES.dark).toMatchObject({
      scheme: "dark",
      background: "#1a1a1a",
      surface: "#252525",
      border: "#313131",
      text: "#f8f8f6",
      accent: "#a68b6a",
    });
    expect(PALETTES.light.scheme).toBe("light");
    expect(PALETTES.tokyonight.background).toBe("#1a1b26");
  });

  it("offers System plus every theme in the picker", () => {
    expect(THEME_OPTIONS.map((option) => option.id)).toEqual(["system", ...THEME_IDS]);
  });

  it("follows the phone for System and defaults to dark when the phone does not say", () => {
    expect(resolveTheme("system", "light")).toBe("light");
    expect(resolveTheme("system", "dark")).toBe("dark");
    expect(resolveTheme("system", null)).toBe("dark");
    expect(resolveTheme("gruvbox", "light")).toBe("gruvbox");
  });

  it("accepts only known stored preferences", () => {
    expect(isThemePreference("catppuccin")).toBe(true);
    expect(isThemePreference("system")).toBe(true);
    expect(isThemePreference("solarized")).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });
});
