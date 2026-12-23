import { router, Stack, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { Button, IconButton, InlineSpinner } from "@/components/ui";
import { useApi } from "@/lib/auth";
import {
  EXIT_FULLSCREEN_SCRIPT,
  openRecording,
  PLAYER_MESSAGES,
  type LocalRecording,
} from "@/lib/recordings";
import { spacing } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** The player page is a file in the app's cache, and it goes nowhere else. */
const LOCAL_FILES = ["file://*"];

type State =
  | { status: "loading"; fraction: number | null }
  | { status: "ready"; recording: LocalRecording }
  | { status: "failed" };

const LOADING: State = { status: "loading", fraction: null };

/** Whether the video is in fullscreen, and whether the screen is turned sideways for it. */
type Fullscreen = "turned" | "as-is" | null;

/**
 * A recording the agent made, with the system's playback controls. The rest of the app stays
 * upright; this screen turns with the phone, and the fullscreen button turns it for a wide video.
 *
 * A screen and not a modal, because Android can neither rotate a modal on its own nor show a
 * WebView's fullscreen video above one.
 */
export default function VideoScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { connection } = useApi();
  const { id, artifactId, caption } = useLocalSearchParams<{
    id: string;
    artifactId: string;
    caption: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [fullscreen, setFullscreen] = useState<Fullscreen>(null);

  return (
    <View
      style={[
        styles.viewer,
        {
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      {/* iPhone builds only support portrait (app.json), so there is nothing to unlock there. */}
      {Platform.OS === "android" ? (
        <Stack.Screen options={{ orientation: fullscreen === "turned" ? "landscape" : "all" }} />
      ) : null}
      <View style={styles.header}>
        <Text style={styles.caption} numberOfLines={2}>
          {caption}
        </Text>
        <IconButton icon="close" label="Close" onPress={() => router.back()} />
      </View>
      <Player
        key={attempt}
        sessionId={id}
        artifactId={artifactId}
        fullscreen={fullscreen !== null}
        onFullscreenChange={setFullscreen}
        onRetry={() => setAttempt((count) => count + 1)}
        onOpenInBrowser={() =>
          void WebBrowser.openBrowserAsync(
            `${connection.webOrigin}/session/${encodeURIComponent(id)}`
          )
        }
      />
    </View>
  );
}

/** One try at downloading and playing the recording. */
function Player({
  sessionId,
  artifactId,
  fullscreen,
  onFullscreenChange,
  onRetry,
  onOpenInBrowser,
}: {
  sessionId: string;
  artifactId: string;
  fullscreen: boolean;
  onFullscreenChange(fullscreen: Fullscreen): void;
  onRetry(): void;
  onOpenInBrowser(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const [state, setState] = useState<State>(LOADING);
  const webView = useRef<WebView<object>>(null);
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

  // Android's back leaves fullscreen first, and the video after that.
  useEffect(() => {
    if (!fullscreen) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      webView.current?.injectJavaScript(EXIT_FULLSCREEN_SCRIPT);
      return true;
    });
    return () => subscription.remove();
  }, [fullscreen]);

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
  const fail = () => {
    onFullscreenChange(null);
    setState({ status: "failed" });
  };
  const onMessage = (message: string) => {
    if (message === PLAYER_MESSAGES.failed) fail();
    else if (message === PLAYER_MESSAGES.fullscreenTurned) onFullscreenChange("turned");
    else if (message === PLAYER_MESSAGES.fullscreenAsIs) onFullscreenChange("as-is");
    else if (message === PLAYER_MESSAGES.fullscreenExited) onFullscreenChange(null);
  };
  return (
    <WebView
      ref={webView}
      style={styles.player}
      source={{ uri: state.recording.playerUri }}
      originWhitelist={LOCAL_FILES}
      // iOS lets the page read only itself unless told otherwise; Android reads no files at all.
      allowingReadAccessToURL={state.recording.directoryUri}
      allowFileAccess
      // The tap that opened the viewer asked for it to play.
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      setBuiltInZoomControls
      setDisplayZoomControls={false}
      onMessage={({ nativeEvent }) => onMessage(nativeEvent.data)}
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
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    caption: { flex: 1, color: colors.text, fontSize: 14 },
    player: { flex: 1, backgroundColor: colors.background },
    message: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
    hint: { color: colors.textMuted, fontSize: 14 },
  })
);
