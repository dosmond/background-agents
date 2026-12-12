/**
 * The app's color themes, matching the web app's (packages/web: `color-themes.ts` lists them and
 * `globals.css` holds their values). Each theme starts from the web's tokens; `derivePalette`
 * turns them into the solid colors React Native draws with, mixing the web's translucent
 * surfaces and borders over the background.
 */

export type ColorScheme = "light" | "dark";

export const THEME_IDS = [
  "light",
  "dark",
  "tokyonight",
  "catppuccin",
  "gruvbox",
  "kanagawa",
  "onedark",
] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** What people pick in Settings: a theme, or follow the phone's light or dark setting. */
export type ThemePreference = ThemeId | "system";

export const DEFAULT_THEME_PREFERENCE: ThemePreference = "system";

export const THEME_OPTIONS: readonly { id: ThemePreference; label: string; description: string }[] =
  [
    { id: "system", label: "System", description: "Follows your phone" },
    { id: "light", label: "Light", description: "Warm paper" },
    { id: "dark", label: "Dark", description: "Warm charcoal" },
    { id: "tokyonight", label: "Tokyo Night", description: "Cool neon blues" },
    { id: "catppuccin", label: "Catppuccin", description: "Soft pastel contrast" },
    { id: "gruvbox", label: "Gruvbox", description: "Warm retro tones" },
    { id: "kanagawa", label: "Kanagawa", description: "Muted ink palette" },
    { id: "onedark", label: "One Dark", description: "Balanced IDE classic" },
  ];

/** The web's tokens for one theme. `border` and `accentMuted` keep the web's alpha. */
interface ThemeTokens {
  scheme: ColorScheme;
  background: string;
  foreground: string;
  card: string;
  popover: string;
  input: string;
  accent: string;
  accentForeground: string;
  accentMuted: string;
  mutedForeground: string;
  secondaryForeground: string;
  border: string;
  success: string;
  warning: string;
  destructive: string;
  info: string;
  /** The web's seventh chart color, used for merged pull requests. */
  violet: string;
}

const WHITE_05 = "rgba(255, 255, 255, 0.05)";
const WHITE_10 = "rgba(255, 255, 255, 0.1)";

const THEME_TOKENS: Record<ThemeId, ThemeTokens> = {
  light: {
    scheme: "light",
    background: "#f8f8f6",
    foreground: "#1a1a1a",
    card: "#f8f8f6",
    popover: "#ffffff",
    input: "#ffffff",
    accent: "#8b7355",
    accentForeground: "#ffffff",
    accentMuted: "rgba(139, 115, 85, 0.1)",
    mutedForeground: "#6b655f",
    secondaryForeground: "#9c9690",
    border: "rgba(0, 0, 0, 0.1)",
    success: "#4d9a5f",
    warning: "#c49135",
    destructive: "#c24a3a",
    info: "#5b82a8",
    violet: "#6a4ce2",
  },
  dark: {
    scheme: "dark",
    background: "#1a1a1a",
    foreground: "#f8f8f6",
    card: WHITE_05,
    popover: "#252525",
    input: "#141414",
    accent: "#a68b6a",
    accentForeground: "#ffffff",
    accentMuted: "rgba(139, 115, 85, 0.2)",
    mutedForeground: "#9c9690",
    secondaryForeground: "#6b655f",
    border: WHITE_10,
    success: "#6aad7a",
    warning: "#d4a54a",
    destructive: "#d4695e",
    info: "#7a9dbd",
    violet: "#9887ef",
  },
  tokyonight: {
    scheme: "dark",
    background: "#1a1b26",
    foreground: "#c0caf5",
    card: "#1f2335",
    popover: "#1f2335",
    input: "#16161e",
    accent: "#7aa2f7",
    accentForeground: "#1a1b26",
    accentMuted: "rgba(122, 162, 247, 0.18)",
    mutedForeground: "#9aa5ce",
    secondaryForeground: "#6f7dab",
    border: "rgba(122, 162, 247, 0.22)",
    success: "#9ece6a",
    warning: "#e0af68",
    destructive: "#f7768e",
    info: "#7dcfff",
    violet: "#bb9af7",
  },
  catppuccin: {
    scheme: "dark",
    background: "#1e1e2e",
    foreground: "#cdd6f4",
    card: "#313244",
    popover: "#313244",
    input: "#181825",
    accent: "#89b4fa",
    accentForeground: "#1e1e2e",
    accentMuted: "rgba(137, 180, 250, 0.18)",
    mutedForeground: "#a6adc8",
    secondaryForeground: "#9399b2",
    border: "rgba(137, 180, 250, 0.22)",
    success: "#a6e3a1",
    warning: "#f9e2af",
    destructive: "#f38ba8",
    info: "#89dceb",
    violet: "#cba6f7",
  },
  gruvbox: {
    scheme: "dark",
    background: "#282828",
    foreground: "#ebdbb2",
    card: "#32302f",
    popover: "#32302f",
    input: "#1d2021",
    accent: "#83a598",
    accentForeground: "#1d2021",
    accentMuted: "rgba(131, 165, 152, 0.2)",
    mutedForeground: "#bdae93",
    secondaryForeground: "#a89984",
    border: "rgba(168, 153, 132, 0.28)",
    success: "#b8bb26",
    warning: "#fabd2f",
    destructive: "#fb4934",
    info: "#83a598",
    violet: "#d3869b",
  },
  kanagawa: {
    scheme: "dark",
    background: "#1f1f28",
    foreground: "#dcd7ba",
    card: "#2a2a37",
    popover: "#2a2a37",
    input: "#16161d",
    accent: "#7e9cd8",
    accentForeground: "#1f1f28",
    accentMuted: "rgba(126, 156, 216, 0.2)",
    mutedForeground: "#a6a69c",
    secondaryForeground: "#8a8a87",
    border: "rgba(126, 156, 216, 0.24)",
    success: "#98bb6c",
    warning: "#ffa066",
    destructive: "#e46876",
    info: "#7fb4ca",
    violet: "#957fb8",
  },
  onedark: {
    scheme: "dark",
    background: "#282c34",
    foreground: "#abb2bf",
    card: "#2f333d",
    popover: "#2f333d",
    input: "#21252b",
    accent: "#61afef",
    accentForeground: "#0f1115",
    accentMuted: "rgba(97, 175, 239, 0.18)",
    mutedForeground: "#9aa2b1",
    secondaryForeground: "#7f8793",
    border: "rgba(97, 175, 239, 0.24)",
    success: "#98c379",
    warning: "#e5c07b",
    destructive: "#e06c75",
    info: "#56b6c2",
    violet: "#c678dd",
  },
};

export interface Palette {
  id: ThemeId;
  scheme: ColorScheme;
  background: string;
  surface: string;
  surfaceRaised: string;
  surfacePressed: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentText: string;
  /** The accent as a tint, for selected chips and quiet highlights. */
  accentTint: string;
  running: string;
  runningTint: string;
  warning: string;
  success: string;
  successTint: string;
  danger: string;
  dangerTint: string;
  info: string;
  infoTint: string;
  merged: string;
  /** Behind sheets and dialogs. */
  overlay: string;
  codeBackground: string;
  diffAdd: string;
  diffAddGutter: string;
  diffAddText: string;
  diffRemove: string;
  diffRemoveGutter: string;
  diffRemoveText: string;
  diffHunk: string;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const value = parseInt(hex[1], 16);
    return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255, a: 1 };
  }
  const rgba = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/.exec(color);
  if (rgba) {
    return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] };
  }
  throw new Error(`Unsupported color: ${color}`);
}

function toHex({ r, g, b }: Rgba): string {
  return `#${[r, g, b]
    .map((channel) => Math.round(channel).toString(16).padStart(2, "0"))
    .join("")}`.toUpperCase();
}

/** Paints `color` (which may be translucent) over an opaque `base`, as the browser would. */
export function over(color: string, base: string): string {
  const top = parseColor(color);
  const bottom = parseColor(base);
  const mix = (a: number, b: number) => a * top.a + b * (1 - top.a);
  return toHex({ r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 });
}

/** `color` at the given opacity, keeping its hue. */
export function withAlpha(color: string, alpha: number): string {
  const { r, g, b } = parseColor(color);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Moves `color` toward `target` by `amount` (0 to 1). */
function blend(color: string, target: string, amount: number): string {
  return over(withAlpha(target, amount), color);
}

export function derivePalette(id: ThemeId): Palette {
  const t = THEME_TOKENS[id];
  const dark = t.scheme === "dark";
  const surface = over(t.card, t.background);
  // Light surfaces sit on the page by darkening a touch; dark ones lift toward the text color.
  const lift = (amount: number) => blend(surface, dark ? t.foreground : "#000000", amount);
  const border = over(t.border, t.background);
  return {
    id,
    scheme: t.scheme,
    background: t.background,
    surface: dark ? surface : blend(t.background, "#000000", 0.03),
    surfaceRaised: dark ? lift(0.04) : over(t.popover, t.background),
    surfacePressed: lift(dark ? 0.09 : 0.06),
    border,
    borderStrong: blend(border, t.foreground, dark ? 0.08 : 0.1),
    text: t.foreground,
    textMuted: t.mutedForeground,
    textFaint: t.secondaryForeground,
    accent: t.accent,
    accentText: t.accentForeground,
    accentTint: t.accentMuted,
    running: t.warning,
    runningTint: withAlpha(t.warning, 0.15),
    warning: t.warning,
    success: t.success,
    successTint: withAlpha(t.success, 0.15),
    danger: t.destructive,
    dangerTint: withAlpha(t.destructive, 0.15),
    info: t.info,
    infoTint: withAlpha(t.info, 0.15),
    merged: t.violet,
    overlay: dark ? "rgba(0, 0, 0, 0.5)" : "rgba(0, 0, 0, 0.35)",
    codeBackground: dark ? over(t.input, t.background) : blend(t.background, "#000000", 0.04),
    diffAdd: withAlpha(t.success, 0.14),
    diffAddGutter: withAlpha(t.success, 0.24),
    diffAddText: dark ? blend(t.success, "#ffffff", 0.2) : blend(t.success, "#000000", 0.2),
    diffRemove: withAlpha(t.destructive, 0.14),
    diffRemoveGutter: withAlpha(t.destructive, 0.24),
    diffRemoveText: dark
      ? blend(t.destructive, "#ffffff", 0.2)
      : blend(t.destructive, "#000000", 0.2),
    diffHunk: t.info,
  };
}

export const PALETTES: Record<ThemeId, Palette> = Object.fromEntries(
  THEME_IDS.map((id) => [id, derivePalette(id)])
) as Record<ThemeId, Palette>;

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || (THEME_IDS as readonly unknown[]).includes(value);
}

/** The theme a preference shows, given the phone's own light or dark setting. */
export function resolveTheme(
  preference: ThemePreference,
  systemScheme: ColorScheme | null | undefined
): ThemeId {
  if (preference !== "system") return preference;
  return systemScheme === "light" ? "light" : "dark";
}
