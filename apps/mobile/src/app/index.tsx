import { ActivityIndicator, View } from "react-native";

import { colors } from "@/lib/theme";

/** Shown for a moment while the saved connection loads; AuthGate then navigates away. */
export default function Index() {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.background,
      }}
    >
      <ActivityIndicator color={colors.textMuted} />
    </View>
  );
}
