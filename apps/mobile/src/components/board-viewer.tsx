import { useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Modal,
  Platform,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewProps } from "react-native-webview";

import { Button, IconButton, InlineSpinner } from "@/components/ui";
import { useApi } from "@/lib/auth";
import {
  allowsBoardViewerRequest,
  BOARD_SWIPE_ACTIVATION_DISTANCE,
  BOARD_SWIPE_MAX_VERTICAL_DRIFT,
  BOARD_VIEWER_BASE_URL,
  boardSwipeStep,
  scrollsSideways,
  steppedBoardIndex,
} from "@/lib/board-viewer";
import { boardDocument, type CanvasBoard, type CanvasBoardSummary } from "@/lib/canvas";
import { haptics } from "@/lib/haptics";
import { spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/**
 * Every address passes the WebView's own filter, so each request reaches
 * `allowsBoardViewerRequest`. An address the filter rejects is not just refused: the WebView hands
 * it to the system to open, which would let a board start a phone call or follow one of this
 * app's own links.
 */
const EVERY_ORIGIN = ["*"];

/** No phone numbers, addresses or links detected in a board's text. */
const DATA_DETECTOR_TYPES: WebViewProps["dataDetectorTypes"] = ["none"];

/** New windows are refused natively once a listener is set; there is nothing to do with one. */
function refuseNewWindow() {}

/**
 * A board, live. Its HTML is untrusted, so it is only ever given to the WebView as the document
 * `boardDocument` builds (a sandboxed frame under a policy that loads nothing), and the WebView
 * is set to refuse everything such a page could ask the app for.
 */
function LiveBoard({
  document,
  onSidewaysChange,
  onGone,
}: {
  document: string;
  /** Android: whether the page is zoomed in far enough to scroll sideways. */
  onSidewaysChange(sideways: boolean): void;
  /** The page's process ended, which leaves the view blank. */
  onGone(): void;
}) {
  const styles = useStyles();
  const documentLoaded = useRef(false);
  // Kept the same from one render to the next, so the page is not loaded again.
  const source = useMemo(() => ({ html: document, baseUrl: BOARD_VIEWER_BASE_URL }), [document]);
  return (
    <WebView
      style={styles.board}
      // An HTML string, never an address: the app loads nothing on a board's behalf.
      source={source}
      originWhitelist={EVERY_ORIGIN}
      onShouldStartLoadWithRequest={(request) =>
        allowsBoardViewerRequest(request, documentLoaded.current)
      }
      onLoadEnd={() => {
        documentLoaded.current = true;
      }}
      onOpenWindow={refuseNewWindow}
      javaScriptCanOpenWindowsAutomatically={false}
      // Android. Turning this off is what lets a frame replace the page around it.
      setSupportMultipleWindows
      // A clickable board is a prototype in inline JavaScript.
      javaScriptEnabled
      // No files.
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      // No storage. On iOS `incognito` gives this view a data store of its own that is never
      // written to disk. On Android it would also delete every cookie the app holds, so the
      // settings below are used there instead.
      incognito={Platform.OS === "ios"}
      cacheEnabled={false}
      domStorageEnabled={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      saveFormDataDisabled
      // Nothing of the device's.
      geolocationEnabled={false}
      mediaCapturePermissionGrantType="deny"
      // iOS: no previews of a link's address, and no phone numbers turned into links.
      allowsLinkPreview={false}
      // Always an array: only iOS wraps a single type in one, and Android's native props parser
      // crashes the app on a bare string.
      dataDetectorTypes={DATA_DETECTOR_TYPES}
      // A sideways drag turns to the neighbouring board, not back through a history.
      allowsBackForwardNavigationGestures={false}
      // Fitted to the width, and pinched to zoom. The document names the board's width as its
      // viewport; iPads would otherwise lay it out as a desktop page.
      scalesPageToFit
      setBuiltInZoomControls
      setDisplayZoomControls={false}
      contentMode="mobile"
      // A mockup keeps its own type sizes, whatever the phone's font size setting.
      textZoom={100}
      onScroll={
        Platform.OS === "android"
          ? ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) =>
              onSidewaysChange(
                scrollsSideways(nativeEvent.contentSize.width, nativeEvent.layoutMeasurement.width)
              )
          : undefined
      }
      onContentProcessDidTerminate={onGone}
      onRenderProcessGone={onGone}
    />
  );
}

/** The space a board has: the viewer between its header and footer. */
interface Frame {
  width: number;
  height: number;
}

/** One page of the viewer: the board when it is the one on screen, its name while it slides by. */
function BoardPage({
  sessionId,
  summary,
  active,
  frame,
  onSidewaysChange,
}: {
  sessionId: string;
  summary: CanvasBoardSummary;
  active: boolean;
  frame: Frame;
  onSidewaysChange(sideways: boolean): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const [attempt, setAttempt] = useState(0);
  // What is being loaded: this version of the board, or another try at it.
  const request = `${summary.id}:${summary.version}:${attempt}`;
  const [result, setResult] = useState<{ request: string; board: CanvasBoard | null } | null>(null);
  // Counts the times the page's process ended, so the view is built again.
  const [restarts, setRestarts] = useState(0);

  // Only the board on screen is loaded and run.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    api.getCanvasBoard(sessionId, summary.id).then(
      (board) => {
        if (!cancelled) setResult({ request, board });
      },
      () => {
        if (!cancelled) setResult({ request, board: null });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [api, sessionId, summary.id, active, request]);

  // The version on screen stays there while a newer one loads.
  const board = result?.board ?? null;
  const failed = result !== null && result.board === null && result.request === request;

  const document = useMemo(
    () =>
      board &&
      boardDocument(board.html, { scheme: colors.scheme, title: board.name, ownSize: board }),
    [board, colors.scheme]
  );

  return (
    <View style={frame}>
      {!active ? (
        <View style={styles.message}>
          <Text style={styles.hint} numberOfLines={2}>
            {summary.name}
          </Text>
        </View>
      ) : document ? (
        <LiveBoard
          // A page loads once: another document, or a restart, is another view.
          key={`${board?.version}:${colors.scheme}:${restarts}`}
          document={document}
          onSidewaysChange={onSidewaysChange}
          onGone={() => setRestarts((count) => count + 1)}
        />
      ) : failed ? (
        <View style={styles.message} accessibilityRole="alert">
          <Text style={styles.hint}>Couldn&apos;t load this board</Text>
          <Button
            title="Retry"
            variant="secondary"
            onPress={() => setAttempt((count) => count + 1)}
          />
        </View>
      ) : (
        <View style={styles.message}>
          <InlineSpinner />
        </View>
      )}
    </View>
  );
}

/**
 * A session's boards full screen, one at a time: live, fitted to the screen's width, pinched to
 * zoom, with a swipe (or the arrows) to the neighbouring board. Viewing only: there is no canvas
 * to pan, and no commenting or undo from here.
 */
export function BoardViewer({
  sessionId,
  boards,
  initialBoardId,
  onClose,
}: {
  sessionId: string;
  /** In reading order. The list is live: a board the agent changes loads again. */
  boards: readonly CanvasBoardSummary[];
  initialBoardId: string;
  onClose(): void;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [frame, setFrame] = useState<Frame | null>(null);
  const listRef = useRef<FlatList<CanvasBoardSummary>>(null);
  const [position, setPosition] = useState(() => ({
    boardId: initialBoardId,
    index: Math.max(
      0,
      boards.findIndex((board) => board.id === initialBoardId)
    ),
  }));
  const [sideways, setSideways] = useState(false);
  // The pager reports the end of every scroll, including the ones started here (opening on a
  // board, an arrow), and on opening it reports one before it has moved. Only a drag turns the page.
  const dragged = useRef(false);

  // The board being viewed keeps its place if boards are added around it; if it was removed, the
  // one that took its place is shown.
  const found = boards.findIndex((board) => board.id === position.boardId);
  const index = found >= 0 ? found : steppedBoardIndex(position.index, 0, boards.length);
  const current = boards.at(index);

  const show = (next: number) => {
    const board = boards.at(next);
    if (!board || next === index) return;
    setPosition({ boardId: board.id, index: next });
    setSideways(false);
  };
  const step = (by: number) => {
    const next = steppedBoardIndex(index, by, boards.length);
    if (next === index) return;
    haptics.select();
    show(next);
  };

  // Keeps the pager on the board in view: after an arrow or a swipe, and when the list changes.
  useEffect(() => {
    if (index < boards.length) listRef.current?.scrollToIndex({ index, animated: true });
  }, [index, boards.length, frame]);

  // iOS pages the list natively: a board fitted to the width cannot scroll sideways, so the drag
  // falls through to the pager. Android's pager would instead take the drag from a board that is
  // being scrolled or pinched, so there the pager stays still and this gesture turns the page,
  // unless the board is zoomed in and the drag pans it.
  const swipe = usePanGesture({
    runOnJS: true,
    enabled: Platform.OS === "android" && !sideways && boards.length > 1,
    maxPointers: 1,
    activeOffsetX: [-BOARD_SWIPE_ACTIVATION_DISTANCE, BOARD_SWIPE_ACTIVATION_DISTANCE],
    failOffsetY: [-BOARD_SWIPE_MAX_VERTICAL_DRIFT, BOARD_SWIPE_MAX_VERTICAL_DRIFT],
    onDeactivate: (event) => {
      if (!event.canceled) step(boardSwipeStep(event));
    },
  });

  const pager = frame ? (
    <FlatList
      ref={listRef}
      data={boards}
      extraData={index}
      keyExtractor={(board) => board.id}
      renderItem={({ item, index: page }) => (
        <BoardPage
          sessionId={sessionId}
          summary={item}
          active={page === index}
          frame={frame}
          onSidewaysChange={setSideways}
        />
      )}
      horizontal
      pagingEnabled
      scrollEnabled={Platform.OS === "ios"}
      showsHorizontalScrollIndicator={false}
      initialScrollIndex={index}
      getItemLayout={(_, page) => ({
        length: frame.width,
        offset: frame.width * page,
        index: page,
      })}
      onScrollBeginDrag={() => {
        dragged.current = true;
      }}
      onMomentumScrollEnd={({ nativeEvent }) => {
        if (!dragged.current) return;
        dragged.current = false;
        show(Math.round(nativeEvent.contentOffset.x / frame.width));
      }}
    />
  ) : null;

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {/* A modal is its own native window on Android, so gestures need their own root in it. */}
      <GestureHandlerRootView
        style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      >
        <View style={styles.header}>
          <View style={styles.heading}>
            <Text style={styles.name} numberOfLines={1} accessibilityRole="header">
              {current?.name ?? "Canvas"}
            </Text>
            {current ? (
              <Text style={styles.detail}>
                v{current.version}
                {boards.length > 1 ? ` · ${index + 1} of ${boards.length}` : ""}
              </Text>
            ) : null}
          </View>
          <IconButton icon="close" label="Close" onPress={onClose} />
        </View>

        <GestureDetector gesture={swipe}>
          <View
            style={styles.pager}
            collapsable={false}
            onLayout={({ nativeEvent: { layout } }) =>
              setFrame({ width: layout.width, height: layout.height })
            }
          >
            {boards.length === 0 ? (
              <View style={styles.message}>
                <Text style={styles.hint}>This canvas has no boards now.</Text>
              </View>
            ) : (
              pager
            )}
          </View>
        </GestureDetector>

        {boards.length > 1 ? (
          <View style={styles.footer}>
            <IconButton
              icon="chevronLeft"
              label="Previous board"
              disabled={index === 0}
              onPress={() => step(-1)}
            />
            <IconButton
              icon="chevronRight"
              label="Next board"
              disabled={index === boards.length - 1}
              onPress={() => step(1)}
            />
          </View>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    viewer: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingLeft: spacing.lg,
      paddingRight: spacing.sm,
      paddingVertical: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    heading: { flex: 1, gap: 1 },
    name: { ...type.headline, color: colors.text },
    detail: { ...type.caption, color: colors.textMuted, fontVariant: ["tabular-nums"] },
    pager: { flex: 1 },
    message: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.md,
      padding: spacing.xl,
    },
    hint: { ...type.subhead, color: colors.textMuted, textAlign: "center" },
    // Shows behind a board shorter than the screen.
    board: { backgroundColor: colors.codeBackground },
    footer: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
  })
);
