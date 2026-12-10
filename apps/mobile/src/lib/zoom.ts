/**
 * The math of pinching and dragging an image inside a frame. The gesture handlers run on the UI
 * thread, so every function here is a worklet.
 */

export const MAX_SCALE = 6;
export const DOUBLE_TAP_SCALE = 3;

export interface Size {
  width: number;
  height: number;
}

/** How an image is zoomed: scaled about the frame's center, then moved by (x, y). */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}

export const FITTED: Zoom = { scale: 1, x: 0, y: 0 };

/** The size an image of this aspect ratio is drawn at when fitted inside the frame. */
export function fittedSize(frame: Size, aspectRatio: number): Size {
  "worklet";
  const width = Math.min(frame.width, frame.height * aspectRatio);
  return { width, height: width / aspectRatio };
}

/** Keep the scale in range, and let the image move only as far as it overhangs the frame. */
export function clampZoom(zoom: Zoom, frame: Size, image: Size): Zoom {
  "worklet";
  const scale = Math.min(MAX_SCALE, Math.max(1, zoom.scale));
  const maxX = Math.max(0, (image.width * scale - frame.width) / 2);
  const maxY = Math.max(0, (image.height * scale - frame.height) / 2);
  return {
    scale,
    x: Math.min(maxX, Math.max(-maxX, zoom.x)),
    y: Math.min(maxY, Math.max(-maxY, zoom.y)),
  };
}

/** Scale by `factor`, keeping whatever is under `focal` (frame coordinates) where it is. */
export function zoomAt(
  zoom: Zoom,
  factor: number,
  focal: { x: number; y: number },
  frame: Size,
  image: Size
): Zoom {
  "worklet";
  const scale = Math.min(MAX_SCALE, Math.max(1, zoom.scale * factor));
  const applied = scale / zoom.scale;
  const focalX = focal.x - frame.width / 2;
  const focalY = focal.y - frame.height / 2;
  return clampZoom(
    {
      scale,
      x: focalX - (focalX - zoom.x) * applied,
      y: focalY - (focalY - zoom.y) * applied,
    },
    frame,
    image
  );
}
