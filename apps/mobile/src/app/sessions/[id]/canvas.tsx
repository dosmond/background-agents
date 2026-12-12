import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BoardViewer } from "@/components/board-viewer";
import { Icon } from "@/components/icons";
import { EmptyState, ErrorBanner, SkeletonRows } from "@/components/ui";
import type { CanvasBoardSummary } from "@/lib/canvas";
import { haptics } from "@/lib/haptics";
import { isWorking, useCanvas, useSessionSnapshot } from "@/lib/hooks";
import { spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Width of a row's icon, which the separators are inset by. */
const ROW_ICON_SIZE = 20;

function BoardRow({ board, onPress }: { board: CanvasBoardSummary; onPress(): void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
      accessibilityRole="button"
      accessibilityLabel={`${board.name}, version ${board.version}`}
      accessibilityHint="Opens the board"
    >
      <Icon name="canvas" size={ROW_ICON_SIZE} color={colors.textMuted} />
      <View style={styles.rowText}>
        <Text style={styles.name} numberOfLines={2}>
          {board.name}
        </Text>
        <Text style={styles.detail}>
          v{board.version} · {Math.round(board.width)} × {Math.round(board.height)}
        </Text>
      </View>
      <Icon name="chevronRight" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

/**
 * A session's design canvas as a list: every board the agent drew, in reading order, with its
 * name and version. A board opens full screen. The canvas itself, where boards sit side by side
 * and take comments, is in the web app.
 */
export default function CanvasScreen() {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const snapshot = useSessionSnapshot(id);
  const canvas = useCanvas(id, isWorking(snapshot.data));
  const [viewingBoardId, setViewingBoardId] = useState<string | null>(null);

  return (
    <>
      <FlatList
        style={styles.screen}
        data={canvas.boards}
        keyExtractor={(board) => board.id}
        renderItem={({ item }) => (
          <BoardRow
            board={item}
            onPress={() => {
              haptics.tap();
              setViewingBoardId(item.id);
            }}
          />
        )}
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        refreshControl={
          <RefreshControl
            refreshing={canvas.refreshing}
            onRefresh={canvas.refresh}
            tintColor={colors.textMuted}
            colors={[colors.accent]}
            progressBackgroundColor={colors.surfaceRaised}
          />
        }
        ListHeaderComponent={
          <>
            {canvas.error ? (
              <ErrorBanner message={canvas.error} onRetry={() => void canvas.refresh()} />
            ) : null}
            {canvas.loading ? (
              <SkeletonRows count={3} inset={spacing.lg + ROW_ICON_SIZE + spacing.md} />
            ) : null}
          </>
        }
        ListEmptyComponent={
          canvas.data ? (
            <EmptyState
              icon="canvas"
              title="No boards yet"
              detail="Ask the agent for a mockup, and the boards it draws show up here."
            />
          ) : undefined
        }
      />
      {viewingBoardId ? (
        <BoardViewer
          sessionId={id}
          boards={canvas.boards}
          initialBoardId={viewingBoardId}
          onClose={() => setViewingBoardId(null)}
        />
      ) : null}
    </>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: 10,
      minHeight: 56,
    },
    rowText: { flex: 1, gap: 1 },
    name: { ...type.callout, color: colors.text },
    detail: { ...type.caption, color: colors.textFaint, fontVariant: ["tabular-nums"] },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginLeft: spacing.lg + ROW_ICON_SIZE + spacing.md,
    },
  })
);
