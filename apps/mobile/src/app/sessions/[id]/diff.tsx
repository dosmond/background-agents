import { useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, View } from "react-native";

import { EmptyState, ErrorBanner } from "@/components/ui";
import { useApi } from "@/lib/auth";
import { parseUnifiedDiff, type DiffLine } from "@/lib/diff";
import { colors, fonts, spacing } from "@/lib/theme";

const ROW_STYLES = {
  add: { backgroundColor: colors.diffAdd, color: colors.diffAddText, marker: "+" },
  remove: { backgroundColor: colors.diffRemove, color: colors.diffRemoveText, marker: "−" },
  context: { backgroundColor: "transparent", color: colors.text, marker: " " },
} as const;

function Row({ line }: { line: DiffLine }) {
  if (line.kind === "hunk") {
    return <Text style={styles.hunk}>{line.text}</Text>;
  }
  if (line.kind === "meta") {
    return <Text style={styles.meta}>{line.text}</Text>;
  }
  const style = ROW_STYLES[line.kind];
  return (
    <View style={[styles.row, { backgroundColor: style.backgroundColor }]}>
      <Text style={styles.number}>{line.oldNumber ?? ""}</Text>
      <Text style={styles.number}>{line.newNumber ?? ""}</Text>
      <Text style={[styles.code, { color: style.color }]}>
        {style.marker} {line.text}
      </Text>
    </View>
  );
}

export default function DiffScreen() {
  const { id, revisionId, fileId, path } = useLocalSearchParams<{
    id: string;
    revisionId: string;
    fileId: string;
    path: string;
  }>();
  const navigation = useNavigation();
  const { api } = useApi();
  const [patch, setPatch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: path?.split("/").pop() ?? "Changes" });
  }, [navigation, path]);

  useEffect(() => {
    api
      .getDiffFile(id, revisionId, fileId)
      .then(setPatch)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "Could not load the file")
      );
  }, [api, id, revisionId, fileId]);

  const lines = useMemo(() => (patch ? parseUnifiedDiff(patch) : []), [patch]);

  if (error) return <ErrorBanner message={error} />;
  if (patch === null)
    return <ActivityIndicator style={{ marginTop: 48 }} color={colors.textMuted} />;
  if (!lines.length)
    return (
      <EmptyState
        title="No textual changes"
        detail="This file changed in a way that has no line diff."
      />
    );

  return (
    <View style={{ flex: 1, backgroundColor: colors.codeBackground }}>
      <Text style={styles.path} numberOfLines={2}>
        {path}
      </Text>
      {/* Horizontal scroll keeps long lines intact instead of wrapping code. */}
      <ScrollView horizontal>
        <FlatList
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => <Row line={item} />}
          initialNumToRender={80}
          contentContainerStyle={{ paddingBottom: 48, minWidth: "100%" }}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  path: {
    color: colors.textMuted,
    fontFamily: fonts.mono,
    fontSize: 12,
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  row: { flexDirection: "row", paddingRight: spacing.lg },
  number: {
    width: 40,
    textAlign: "right",
    color: colors.textFaint,
    fontFamily: fonts.mono,
    fontSize: 11,
    lineHeight: 18,
    paddingRight: 6,
  },
  code: { fontFamily: fonts.mono, fontSize: 12, lineHeight: 18 },
  hunk: {
    color: colors.diffHunk,
    fontFamily: fonts.mono,
    fontSize: 11,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    backgroundColor: "rgba(110, 168, 254, 0.08)",
  },
  meta: {
    color: colors.textFaint,
    fontFamily: fonts.mono,
    fontSize: 11,
    paddingHorizontal: spacing.md,
  },
});
