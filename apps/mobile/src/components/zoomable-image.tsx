import { Image, type ImageSource } from "expo-image";
import { StyleSheet, View } from "react-native";
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import {
  clampZoom,
  DOUBLE_TAP_SCALE,
  FITTED,
  fittedSize,
  zoomAt,
  type Size,
  type Zoom,
} from "@/lib/zoom";

/** An image that fits its space, pinches to zoom, drags, and zooms in or out on a double tap. */
export function ZoomableImage({ source }: { source: ImageSource }) {
  const frame = useSharedValue<Size>({ width: 0, height: 0 });
  const aspectRatio = useSharedValue(1);
  const zoom = useSharedValue<Zoom>(FITTED);

  const pinch = usePinchGesture({
    onUpdate: (event) => {
      "worklet";
      const space = frame.get();
      zoom.set(
        zoomAt(
          zoom.get(),
          event.scaleChange,
          { x: event.focalX, y: event.focalY },
          space,
          fittedSize(space, aspectRatio.get())
        )
      );
    },
  });
  const pan = usePanGesture({
    averageTouches: true,
    onUpdate: (event) => {
      "worklet";
      const space = frame.get();
      const { scale, x, y } = zoom.get();
      zoom.set(
        clampZoom(
          { scale, x: x + event.changeX, y: y + event.changeY },
          space,
          fittedSize(space, aspectRatio.get())
        )
      );
    },
  });
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDistance: 24,
    onActivate: (event) => {
      "worklet";
      const space = frame.get();
      const next =
        zoom.get().scale > 1
          ? FITTED
          : zoomAt(
              FITTED,
              DOUBLE_TAP_SCALE,
              { x: event.x, y: event.y },
              space,
              fittedSize(space, aspectRatio.get())
            );
      zoom.set(withTiming({ ...next }));
    },
  });
  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const zoomStyle = useAnimatedStyle(() => {
    const { scale, x, y } = zoom.get();
    return { transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.frame}
        collapsable={false}
        onLayout={({ nativeEvent: { layout } }) =>
          frame.set({ width: layout.width, height: layout.height })
        }
      >
        <Animated.View style={[StyleSheet.absoluteFill, zoomStyle]}>
          <Image
            source={source}
            // Screenshots can show private code, so they are not written to disk.
            cachePolicy="memory"
            // Keep every pixel, so zooming in stays sharp.
            allowDownscaling={false}
            contentFit="contain"
            style={StyleSheet.absoluteFill}
            onLoad={(event) => {
              if (event.source.height) {
                aspectRatio.set(event.source.width / event.source.height);
              }
            }}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, overflow: "hidden" },
});
