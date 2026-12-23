import { useEffect, useState } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { Button, IconButton, InlineSpinner } from "@/components/ui";
import { useApi } from "@/lib/auth";
import { openRecording, PLAYBACK_FAILED_MESSAGE, type LocalRecording } from "@/lib/recordings";
import { spacing } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** The player page is a file in the app's cache, and it goes nowhere else. */
const LOCAL_FILES = ["file://*"];

type State =
  | { status: "loading"; fraction: number | null }
  | { status: "ready"; recording: LocalRecording }
  | { status: "failed" };

const LOADING: State = { status: "loading", fraction: null };

/** A recording the agent made, full screen, with the system's playback controls. */
export function VideoViewer({
  sessionId,
  artifactId,
  caption,
  onOpenInBrowser,
  onClose,
}: {
  sessionId: string;
  artifactId: string;
  caption: string;
  /** Offered when the video can't be played here. */
  onOpenInBrowser(): void;
  onClose(): void;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [attempt, setAttempt] = useState(0);

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.caption} numberOfLines={2}>
            {caption}
          </Text>
          <IconButton icon="close" label="Close" onPress={onClose} />
        </View>
        <Player
          key={attempt}
          sessionId={sessionId}
          artifactId={artifactId}
          onRetry={() => setAttempt((count) => count + 1)}
          onOpenInBrowser={onOpenInBrowser}
        />
      </View>
    </Modal>
  );
}

/** One try at downloading and playing the recording. */
function Player({
  sessionId,
  artifactId,
  onRetry,
  onOpenInBrowser,
}: {
  sessionId: string;
  artifactId: string;
  onRetry(): void;
  onOpenInBrowser(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const [state, setState] = useState<State>(LOADING);
  const { background, scheme } = colors;

  useEffect(() => {
    let cancelled = false;
    const update = (next: State) => {
      if (!cancelled) setState(next);
    };
    const { ready, discard } = openRecording(
      api.mediaSource(sessionId, artifactId),
      { background, scheme },
      (fraction) => update({ status: "loading", fraction })
    );
    ready.then(
      (recording) => update({ status: "ready", recording }),
      () => update({ status: "failed" })
    );
    return () => {
      cancelled = true;
      discard();
    };
  }, [api, sessionId, artifactId, background, scheme]);

  if (state.status === "loading") {
    return (
      <View style={styles.message}>
        <InlineSpinner />
        <Text style={styles.hint}>
          {state.fraction === null
            ? "Loading video…"
            : `Loading video… ${Math.round(state.fraction * 100)}%`}
        </Text>
      </View>
    );
  }
  if (state.status === "failed") {
    return (
      <View style={styles.message} accessibilityRole="alert">
        <Text style={styles.hint}>Couldn&apos;t play this video</Text>
        <Button title="Retry" variant="secondary" onPress={onRetry} />
        <Button title="Open in browser" variant="secondary" onPress={onOpenInBrowser} />
      </View>
    );
  }
  const fail = () => setState({ status: "failed" });
  return (
    <WebView
      style={styles.player}
      source={{ uri: state.recording.playerUri }}
      originWhitelist={LOCAL_FILES}
      // iOS lets the page read only itself unless told otherwise; Android reads no files at all.
      allowingReadAccessToURL={state.recording.directoryUri}
      allowFileAccess
      // The tap that opened the viewer asked for it to play.
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      setBuiltInZoomControls
      setDisplayZoomControls={false}
      onMessage={({ nativeEvent }) => {
        if (nativeEvent.data === PLAYBACK_FAILED_MESSAGE) fail();
      }}
      onError={fail}
      onContentProcessDidTerminate={fail}
      onRenderProcessGone={fail}
    />
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    viewer: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      padding: spacing.lg,
    },
    caption: { flex: 1, color: colors.text, fontSize: 14 },
    player: { flex: 1, backgroundColor: colors.background },
    message: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
    hint: { color: colors.textMuted, fontSize: 14 },
  })
);
