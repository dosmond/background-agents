import { useColors } from "@/lib/theme-context";
import Svg, { Circle, Path, Rect } from "react-native-svg";

/**
 * A small line-icon set drawn with react-native-svg, so icons look the same on Android and iOS
 * without a native icon font. Paths sit on a 24-unit grid with round caps.
 */
const ICONS = {
  plus: <Path d="M12 5v14M5 12h14" />,
  arrowUp: <Path d="M12 19V5M6 11l6-6 6 6" />,
  image: (
    <>
      <Rect x={3.5} y={4.5} width={17} height={15} rx={2.5} />
      <Circle cx={9} cy={10} r={1.6} />
      <Path d="M20.5 15.5l-4.6-4.6a1.5 1.5 0 0 0-2.1 0L5.5 19.2" />
    </>
  ),
  chevronRight: <Path d="M9 6l6 6-6 6" />,
  chevronLeft: <Path d="M15 6l-6 6 6 6" />,
  /** A board on the design canvas: a frame whose edges run past its corners. */
  canvas: <Path d="M7 3v18M17 3v18M3 7h18M3 17h18" />,
  chevronDown: <Path d="M6 9l6 6 6-6" />,
  close: <Path d="M6 6l12 12M18 6L6 18" />,
  check: <Path d="M5 12.5l4.5 4.5L19 7" />,
  search: (
    <>
      <Circle cx={11} cy={11} r={6.5} />
      <Path d="M16 16l4 4" />
    </>
  ),
  settings: (
    <>
      <Path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <Circle cx={16} cy={7} r={2} />
      <Circle cx={8} cy={17} r={2} />
    </>
  ),
  more: (
    <>
      <Circle cx={6} cy={12} r={1.2} />
      <Circle cx={12} cy={12} r={1.2} />
      <Circle cx={18} cy={12} r={1.2} />
    </>
  ),
  branch: (
    <>
      <Circle cx={7} cy={6} r={2} />
      <Circle cx={7} cy={18} r={2} />
      <Circle cx={17} cy={8} r={2} />
      <Path d="M7 8v8M17 10c0 4-10 3-10 6" />
    </>
  ),
  pullRequest: (
    <>
      <Circle cx={7} cy={6} r={2} />
      <Circle cx={7} cy={18} r={2} />
      <Circle cx={17} cy={18} r={2} />
      <Path d="M7 8v8M17 16V9a2 2 0 0 0-2-2h-4M13 5l-2 2 2 2" />
    </>
  ),
  merged: (
    <>
      <Circle cx={7} cy={6} r={2} />
      <Circle cx={7} cy={18} r={2} />
      <Circle cx={17} cy={12} r={2} />
      <Path d="M7 8v8M7 8c0 3 4 4 8 4" />
    </>
  ),
  diff: (
    <>
      <Rect x={4} y={4} width={16} height={16} rx={3} />
      <Path d="M12 8v6M9 11h6M9 17h6" />
    </>
  ),
  external: (
    <Path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />
  ),
  stop: <Rect x={7} y={7} width={10} height={10} rx={2} fill="currentColor" />,
  error: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Path d="M12 8v5M12 16v.01" />
    </>
  ),
  archive: (
    <>
      <Rect x={4} y={5} width={16} height={4} rx={1} />
      <Path d="M6 9v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9M10 13h4" />
    </>
  ),
  unarchive: (
    <>
      <Rect x={4} y={5} width={16} height={4} rx={1} />
      <Path d="M6 9v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9M12 17v-5M9.5 14.5 12 12l2.5 2.5" />
    </>
  ),
  signOut: <Path d="M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h4M14 8l4 4-4 4M18 12H9" />,
  hand: (
    <Path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v6M14 10.5V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5 5 0 0 1-3.9-1.9L4.3 15.3a1.5 1.5 0 0 1 2.3-1.9L8 15" />
  ),
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 20,
  color: colorProp,
  strokeWidth = 1.8,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const colors = useColors();
  const color = colorProp ?? colors.text;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      color={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICONS[name]}
    </Svg>
  );
}
