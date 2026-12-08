/**
 * App color themes managed by next-themes.
 *
 * `light` and `dark` are the default palette. The named palettes are LazyVim-style editor
 * palettes; each is a dark theme applied to <html> as a `theme-<id>` class whose CSS variables
 * live in globals.css. Keep PALETTE_THEMES in sync with the palette blocks and the
 * `@custom-variant dark` selector there.
 */

export type ColorScheme = "light" | "dark";

export interface PaletteThemeDefinition {
  id: string;
  label: string;
  description: string;
}

export const PALETTE_THEMES = [
  { id: "tokyonight", label: "Tokyo Night", description: "Cool neon blues" },
  { id: "catppuccin", label: "Catppuccin", description: "Soft pastel contrast" },
  { id: "gruvbox", label: "Gruvbox", description: "Warm retro tones" },
  { id: "kanagawa", label: "Kanagawa", description: "Muted ink palette" },
  { id: "onedark", label: "One Dark", description: "Balanced IDE classic" },
] as const satisfies readonly PaletteThemeDefinition[];

export type PaletteThemeId = (typeof PALETTE_THEMES)[number]["id"];

const PALETTE_THEME_IDS: readonly string[] = PALETTE_THEMES.map((p) => p.id);

/** Every theme next-themes may store, excluding the virtual `system` theme. */
export const APP_THEMES: string[] = ["light", "dark", ...PALETTE_THEME_IDS];

export function paletteThemeClass(id: PaletteThemeId): string {
  return `theme-${id}`;
}

/** next-themes `value` map: theme name -> class applied to <html>. */
export const APP_THEME_CLASSES: Record<string, string> = {
  light: "light",
  dark: "dark",
  ...Object.fromEntries(PALETTE_THEMES.map((p) => [p.id, paletteThemeClass(p.id)])),
};

export function isPaletteTheme(theme: string | undefined): theme is PaletteThemeId {
  return theme !== undefined && PALETTE_THEME_IDS.includes(theme);
}

/**
 * Maps a next-themes theme (resolved or stored) to its light/dark color scheme.
 * Returns undefined for `system` or an unknown/unresolved theme.
 */
export function colorSchemeOf(theme: string | undefined): ColorScheme | undefined {
  if (theme === "light") return "light";
  if (theme === "dark" || isPaletteTheme(theme)) return "dark";
  return undefined;
}
