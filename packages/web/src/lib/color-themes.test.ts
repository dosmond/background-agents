import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  APP_THEMES,
  APP_THEME_CLASSES,
  PALETTE_THEMES,
  colorSchemeOf,
  isPaletteTheme,
  paletteThemeClass,
} from "./color-themes";

const globalsCss = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");

describe("color themes", () => {
  it("maps every theme to the class next-themes applies", () => {
    expect(APP_THEMES).toEqual(["light", "dark", ...PALETTE_THEMES.map((p) => p.id)]);
    expect(APP_THEME_CLASSES).toMatchObject({ light: "light", dark: "dark" });
    for (const palette of PALETTE_THEMES) {
      expect(APP_THEME_CLASSES[palette.id]).toBe(`theme-${palette.id}`);
    }
  });

  it("resolves palettes to the dark color scheme", () => {
    expect(colorSchemeOf("light")).toBe("light");
    expect(colorSchemeOf("dark")).toBe("dark");
    expect(colorSchemeOf("tokyonight")).toBe("dark");
    expect(colorSchemeOf("system")).toBeUndefined();
    expect(colorSchemeOf(undefined)).toBeUndefined();
    expect(colorSchemeOf("solarized")).toBeUndefined();
    expect(isPaletteTheme("gruvbox")).toBe(true);
    expect(isPaletteTheme("dark")).toBe(false);
  });

  it("keeps globals.css palette blocks and the dark variant in sync", () => {
    const darkVariant = /@custom-variant dark \((.*)\);/.exec(globalsCss)?.[1] ?? "";
    for (const palette of PALETTE_THEMES) {
      const className = paletteThemeClass(palette.id);
      expect(globalsCss).toMatch(new RegExp(`^\\.${className} \\{[^}]*--background:`, "m"));
      expect(darkVariant).toContain(`.${className} *`);
    }
  });
});
