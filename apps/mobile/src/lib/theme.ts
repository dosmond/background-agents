/**
 * A dark, terminal-adjacent palette in the spirit of Superset: near-black surfaces, quiet borders,
 * one warm accent, and status colors reserved for agent state.
 */
export const colors = {
  background: "#0B0B0D",
  surface: "#141417",
  surfaceRaised: "#1C1C21",
  border: "#26262D",
  text: "#EDEDEF",
  textMuted: "#9A9AA3",
  textFaint: "#62626B",
  accent: "#D7B47A",
  accentText: "#16130D",
  running: "#E8B04B",
  warning: "#E8B04B",
  success: "#4CC38A",
  danger: "#F2555A",
  info: "#6EA8FE",
  codeBackground: "#101013",
  diffAdd: "rgba(76, 195, 138, 0.14)",
  diffAddText: "#7EE2AE",
  diffRemove: "rgba(242, 85, 90, 0.14)",
  diffRemoveText: "#FF8E92",
  diffHunk: "#6EA8FE",
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { sm: 6, md: 10, lg: 14 } as const;

export const fonts = {
  mono: "Menlo",
} as const;
