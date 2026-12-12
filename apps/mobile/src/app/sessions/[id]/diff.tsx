import { useLocalSearchParams, useNavigation } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DiffCounts, EmptyState, ErrorBanner, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/auth";
import {
  diffLineCounts,
  hunkLabel,
  parseUnifiedDiff,
  visibleDiffLines,
  type DiffLine,
} from "@/lib/diff";
import { haptics } from "@/lib/haptics";
import { fonts, radius, spacing, type, type Palette } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

const GUTTER_WIDTH = 44;

function rowStyles(colors: Palette) {
  return {
    add: {
      background: colors.diffAdd,
      gutter: colors.diffAddGutter,
      marker: "+",
      markerColor: colors.diffAddText,
    },
    remove: {
      background: colors.diffRemove,
      gutter: colors.diffRemoveGutter,
      marker: "−",
      markerColor: colors.diffRemoveText,
    },
    context: {
      background: "transparent",
      gutter: "transparent",
      marker: " ",
      markerColor: colors.textFaint,
    },
  } as const;
}

function Row({ line, wrap }: { line: DiffLine; wrap: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  if (line.kind === "hunk") {
    return (
      <View style={styles.hunk}>
        <Text style={styles.hunkText} numberOfLines={1}>
          {hunkLabel(line.text)}
        </Text>
      </View>
    );
  }
  if (line.kind === "meta") {
    return <Text style={styles.meta}>{line.text}</Text>;
  }
  const style = rowStyles(colors)[line.kind];
  // One number column: a removed line has only its old number, every other line its new one.
  const number = line.kind === "remove" ? line.oldNumber : line.newNumber;
  return (
    <View style={[styles.row, { backgroundColor: style.background }]}>
      <Text style={[styles.number, { backgroundColor: style.gutter }]}>{number ?? ""}</Text>
      <Text style={[styles.marker, { color: style.markerColor }]}>{style.marker}</Text>
      <Text style={[styles.code, wrap && styles.codeWrapped]}>{line.text || " "}</Text>
    </View>
  );
}

export default function DiffScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { id, revisionId, fileId, path } = useLocalSearchParams<{
    id: string;
    revisionId: string;
    fileId: string;
    path: string;
  }>();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { api } = useApi();
  const [patch, setPatch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wrap, setWrap] = useState(false);

  const load = useCallback(() => {
    setError(null);
    api
      .getDiffFile(id, revisionId, fileId)
      .then(setPatch)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "Could not load the file")
      );
  }, [api, id, revisionId, fileId]);

  useEffect(load, [load]);

  const lines = useMemo(() => (patch ? visibleDiffLines(parseUnifiedDiff(patch)) : []), [patch]);
  const counts = useMemo(() => diffLineCounts(lines), [lines]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: "Changes",
      headerRight: () => (
        <Pressable
          onPress={() => {
            haptics.select();
            setWrap((value) => !value);
          }}
          accessibilityRole="switch"
          accessibilityState={{ checked: wrap }}
          accessibilityLabel="Wrap long lines"
          hitSlop={8}
          style={[styles.wrapToggle, wrap && styles.wrapToggleOn]}
        >
          <Text style={[styles.wrapToggleText, wrap && { color: colors.accent }]}>Wrap</Text>
        </Pressable>
      ),
    });
  }, [navigation, path, wrap]);

  const slash = path?.lastIndexOf("/") ?? -1;
  const header = (
    <View style={styles.fileHeader}>
      <View style={{ flex: 1 }}>
        {slash > 0 ? (
          <Text style={styles.directory} numberOfLines={1}>
            {path!.slice(0, slash + 1)}
          </Text>
        ) : null}
        <Text style={styles.fileName} numberOfLines={1}>
          {path?.slice(slash + 1)}
        </Text>
      </View>
      <DiffCounts additions={counts.additions} deletions={counts.deletions} />
    </View>
  );

  if (error)
    return (
      <View style={styles.screen}>
        {header}
        <ErrorBanner message={error} onRetry={load} />
      </View>
    );
  if (patch === null)
    return (
      <View style={styles.screen}>
        {header}
        <View style={{ padding: spacing.lg, gap: 10 }}>
          {[80, 60, 72, 45, 66, 52, 30].map((width, index) => (
            <Skeleton key={index} width={`${width}%`} height={11} />
          ))}
        </View>
      </View>
    );
  if (!lines.length)
    return (
      <View style={styles.screen}>
        {header}
        <EmptyState
          icon="diff"
          title="No line changes"
          detail="This file changed in a way that has no line diff, such as a rename or a binary file."
        />
      </View>
    );

  const list = (
    <FlatList
      data={lines}
      keyExtractor={(_, index) => String(index)}
      renderItem={({ item }) => <Row line={item} wrap={wrap} />}
      initialNumToRender={80}
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl, minWidth: "100%" }}
    />
  );

  return (
    <View style={styles.screen}>
      {header}
      {wrap ? (
        list
      ) : (
        // Horizontal scroll keeps long lines intact instead of wrapping code.
        <ScrollView horizontal contentContainerStyle={{ minWidth: "100%" }}>
          {list}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.codeBackground },
    fileHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      backgroundColor: colors.background,
    },
    directory: { fontFamily: fonts.mono, fontSize: 11, color: colors.textFaint },
    fileName: { ...type.headline, fontFamily: fonts.mono, fontSize: 14, color: colors.text },
    wrapToggle: {
      paddingHorizontal: 12,
      height: 30,
      borderRadius: radius.pill,
      justifyContent: "center",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    wrapToggleOn: { backgroundColor: colors.accentTint, borderColor: colors.accent },
    wrapToggleText: { ...type.label, color: colors.textMuted },
    row: { flexDirection: "row", paddingRight: spacing.lg },
    number: {
      width: GUTTER_WIDTH,
      textAlign: "right",
      color: colors.textFaint,
      fontFamily: fonts.mono,
      fontSize: 11,
      lineHeight: 20,
      paddingRight: 8,
    },
    marker: {
      width: 16,
      textAlign: "center",
      fontFamily: fonts.mono,
      fontSize: 12.5,
      lineHeight: 20,
    },
    code: { fontFamily: fonts.mono, fontSize: 12.5, lineHeight: 20, color: colors.text },
    codeWrapped: { flex: 1 },
    hunk: {
      paddingLeft: GUTTER_WIDTH + 16,
      paddingRight: spacing.lg,
      paddingVertical: 7,
      marginTop: spacing.xs,
      backgroundColor: colors.infoTint,
    },
    hunkText: { fontFamily: fonts.mono, fontSize: 11.5, color: colors.diffHunk },
    meta: {
      color: colors.textFaint,
      fontFamily: fonts.mono,
      fontSize: 11,
      lineHeight: 18,
      paddingLeft: GUTTER_WIDTH + 16,
    },
  })
);
