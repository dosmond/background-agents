import type { TextStyle } from "react-native";

/**
 * The web app's default dark palette (packages/web globals.css, `.dark`), so the phone, the web
 * app and the desktop app (which shows the web app) look like one product: warm neutral grays, a
 * tan accent and muted status colors. The web layers translucent white over #1a1a1a; React Native
 * gets the same values pre-mixed as solid colors.
 */
export const colors = {
  background: "#1A1A1A",
  /** --card: 5% white over the background. */
  surface: "#252525",
  surfaceRaised: "#2B2B2B",
  surfacePressed: "#323232",
  /** --border: 10% white over the background. */
  border: "#313131",
  borderStrong: "#3D3D3D",
  text: "#F8F8F6",
  textMuted: "#9C9690",
  textFaint: "#6B655F",
  accent: "#A68B6A",
  accentText: "#FFFFFF",
  /** The accent as a tint, for selected chips and quiet highlights. */
  accentTint: "rgba(139, 115, 85, 0.2)",
  running: "#D4A54A",
  runningTint: "rgba(212, 165, 74, 0.15)",
  warning: "#D4A54A",
  success: "#6AAD7A",
  successTint: "rgba(106, 173, 122, 0.15)",
  danger: "#D4695E",
  dangerTint: "rgba(212, 105, 94, 0.15)",
  info: "#7A9DBD",
  infoTint: "rgba(122, 157, 189, 0.15)",
  /** Merged pull requests, the web's violet chart color. */
  merged: "#9887EF",
  /** --overlay: behind sheets and dialogs. */
  overlay: "rgba(0, 0, 0, 0.5)",
  codeBackground: "#141414",
  diffAdd: "rgba(106, 173, 122, 0.14)",
  diffAddGutter: "rgba(106, 173, 122, 0.24)",
  diffAddText: "#8FCF9C",
  diffRemove: "rgba(212, 105, 94, 0.14)",
  diffRemoveGutter: "rgba(212, 105, 94, 0.24)",
  diffRemoveText: "#E8958C",
  diffHunk: "#7A9DBD",
} as const;

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 6, md: 10, lg: 14, xl: 20, pill: 999 } as const;

export const fonts = {
  mono: "Menlo",
} as const;

/** The smallest comfortable tap target, in points. */
export const MIN_TAP_TARGET = 44;

/**
 * The type scale. Every text style starts from one of these, so sizes and line heights stay in
 * step across screens. Colors are left to the caller.
 */
export const type = {
  largeTitle: { fontSize: 30, lineHeight: 36, fontWeight: "700", letterSpacing: -0.5 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: "600", letterSpacing: -0.2 },
  headline: { fontSize: 16, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 16, lineHeight: 23 },
  callout: { fontSize: 15, lineHeight: 21 },
  subhead: { fontSize: 14, lineHeight: 19 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
  /** Small, slightly heavier labels: section headers, chip text. */
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600" },
  code: { fontFamily: fonts.mono, fontSize: 12.5, lineHeight: 19 },
} as const satisfies Record<string, TextStyle>;
