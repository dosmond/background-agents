import { StyleSheet, View } from "react-native";

import { SheetSection } from "@/components/picker-sheet";
import { Segmented } from "@/components/ui";
import type { ReasoningConfig } from "@/lib/api-types";
import { effortLabel } from "@/lib/format";
import { spacing } from "@/lib/theme";

/** How hard the chosen model thinks, for the foot of a model sheet. Nothing when it has no say. */
export function EffortPicker({
  config,
  value,
  onChange,
}: {
  config: ReasoningConfig | undefined;
  value: string | undefined;
  onChange(effort: string): void;
}) {
  if (!config || !value || config.efforts.length < 2) return null;
  return (
    <View>
      <SheetSection title="Effort" />
      <Segmented
        value={value}
        onChange={onChange}
        options={config.efforts.map((effort) => ({ value: effort, label: effortLabel(effort) }))}
        fitLabels
        style={styles.segmented}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  segmented: { marginHorizontal: spacing.lg, marginVertical: spacing.xs },
});
