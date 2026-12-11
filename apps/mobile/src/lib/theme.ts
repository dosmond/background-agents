import type { TextStyle } from "react-native";

/**
 * A dark, terminal-adjacent palette: near-black surfaces, quiet borders, one warm accent, and
 * status colors reserved for agent state.
 */
export const colors = {
  background: "#0B0B0D",
  surface: "#141417",
  surfaceRaised: "#1C1C21",
  surfacePressed: "#24242A",
  border: "#26262D",
  borderStrong: "#34343C",
  text: "#EDEDEF",
  textMuted: "#9A9AA3",
  textFaint: "#6B6B74",
  accent: "#D7B47A",
  accentText: "#16130D",
  /** The accent as a tint, for selected chips and quiet highlights. */
  accentTint: "rgba(215, 180, 122, 0.14)",
  running: "#E8B04B",
  runningTint: "rgba(232, 176, 75, 0.14)",
  warning: "#E8B04B",
  success: "#4CC38A",
  successTint: "rgba(76, 195, 138, 0.14)",
  danger: "#F2555A",
  dangerTint: "rgba(242, 85, 90, 0.12)",
  info: "#6EA8FE",
  infoTint: "rgba(110, 168, 254, 0.12)",
  codeBackground: "#101013",
  diffAdd: "rgba(76, 195, 138, 0.14)",
  diffAddGutter: "rgba(76, 195, 138, 0.24)",
  diffAddText: "#7EE2AE",
  diffRemove: "rgba(242, 85, 90, 0.14)",
  diffRemoveGutter: "rgba(242, 85, 90, 0.24)",
  diffRemoveText: "#FF8E92",
  diffHunk: "#6EA8FE",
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
