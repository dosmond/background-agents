import type { TextStyle } from "react-native";

export type { Palette } from "@/lib/palettes";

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
