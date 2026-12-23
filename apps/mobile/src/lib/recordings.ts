import { Directory, File, Paths } from "expo-file-system";

import type { Palette } from "./theme";

/** What the player page posts to the app. */
export const PLAYER_MESSAGES = {
  /** The phone can't play the file. */
  failed: "playback-failed",
  /**
   * Fullscreen was entered on an upright screen with a video wider than it is tall, so the screen
   * should turn for it.
   */
  fullscreenTurned: "fullscreen-turned",
  /**
   * Fullscreen was entered and the screen fits it already. Android enters by itself when the phone
   * is turned sideways and leaves when it is turned back, which a locked screen would prevent.
   */
  fullscreenAsIs: "fullscreen-as-is",
  fullscreenExited: "fullscreen-exited",
} as const;

/** Run in the player page to leave fullscreen. */
export const EXIT_FULLSCREEN_SCRIPT = "document.exitFullscreen(); true;";

const VIDEO_FILE_NAME = "video.mp4";
const PLAYER_FILE_NAME = "player.html";

/** Where recordings are kept while they are being watched, and never longer. */
const recordingsRoot = () => new Directory(Paths.cache, "recordings");

/** A recording on the phone, ready for a WebView to open. */
export interface LocalRecording {
  /** The page that plays it. */
  playerUri: string;
  /** The directory the page and its video are in, which iOS has to be told the page may read. */
  directoryUri: string;
}

/** The page that plays the video next to it, fitted to the screen. */
export function playerDocument(colors: Pick<Palette, "background" | "scheme">): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">
<style>
  :root { color-scheme: ${colors.scheme}; }
  html, body { height: 100%; margin: 0; background: ${colors.background}; }
  video { display: block; width: 100%; height: 100%; object-fit: contain; }
</style>
</head>
<body>
<video src="${VIDEO_FILE_NAME}" controls autoplay playsinline
  controlslist="nodownload noremoteplayback" disablepictureinpicture
  onerror="window.ReactNativeWebView.postMessage('${PLAYER_MESSAGES.failed}')"></video>
<script>
  document.addEventListener("fullscreenchange", () => {
    const video = document.querySelector("video");
    window.ReactNativeWebView.postMessage(
      !document.fullscreenElement
        ? "${PLAYER_MESSAGES.fullscreenExited}"
        : video.videoWidth > video.videoHeight && screen.width < screen.height
          ? "${PLAYER_MESSAGES.fullscreenTurned}"
          : "${PLAYER_MESSAGES.fullscreenAsIs}"
    );
  });
</script>
</body>
</html>
`;
}

/** How much of a download is done, from 0 to 1, or null when the size isn't known. */
export function downloadFraction(progress: {
  bytesWritten: number;
  totalBytes: number;
}): number | null {
  if (progress.totalBytes <= 0) return null;
  return Math.min(1, progress.bytesWritten / progress.totalBytes);
}

/**
 * Downloads a recording for the time it is being watched.
 *
 * It is played from a file because a video element can't send the token its address needs. A
 * recording can show private code, so `discard` deletes it, and anything left behind by an app
 * that was closed mid-video is deleted when the next one opens.
 */
export function openRecording(
  source: { uri: string; headers: Record<string, string> },
  colors: Pick<Palette, "background" | "scheme">,
  onProgress: (fraction: number | null) => void
): { ready: Promise<LocalRecording>; discard(): void } {
  const abort = new AbortController();
  const directory = new Directory(recordingsRoot(), String(Date.now()));

  const remove = (target: Directory) => {
    try {
      if (target.exists) target.delete();
    } catch {
      // The next recording to open tries again, and the system clears the cache on its own.
    }
  };

  const load = async (): Promise<LocalRecording> => {
    remove(recordingsRoot());
    directory.create({ intermediates: true, idempotent: true });
    try {
      await File.downloadFileAsync(source.uri, new File(directory, VIDEO_FILE_NAME), {
        headers: source.headers,
        idempotent: true,
        signal: abort.signal,
        onProgress: (progress) => onProgress(downloadFraction(progress)),
      });
      abort.signal.throwIfAborted();
      const player = new File(directory, PLAYER_FILE_NAME);
      player.write(playerDocument(colors));
      return { playerUri: player.uri, directoryUri: directory.uri };
    } catch (error) {
      remove(directory);
      throw error;
    }
  };

  return {
    ready: load(),
    discard() {
      abort.abort();
      remove(directory);
    },
  };
}
