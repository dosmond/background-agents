import { useCallback, useEffect, useRef, useState } from "react";

export interface Camera {
  x: number;
  y: number;
  /** Zoom: screen pixels per canvas pixel. */
  z: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Box {
  w: number;
  h: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
const FLY_MS = 360;
/** How long the camera must rest before React hears where it settled. */
const SETTLE_MS = 120;
const DEFAULT_PADDING_PX = 48;
const START: Camera = { x: 0, y: 0, z: 0.5 };

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Fast at first, settling softly, the way a hand stops a sheet of paper. */
const easeOut = (t: number) => 1 - Math.pow(1 - t, 4);

/**
 * The camera that shows `rect` in a box of `box`, with `pad` screen pixels around it, never
 * closer than `maxZoom`.
 */
export function cameraFor(rect: Rect, box: Box, pad = DEFAULT_PADDING_PX, maxZoom = 1): Camera {
  const z = clampZoom(
    Math.min(
      (box.w - pad * 2) / Math.max(rect.w, 1),
      (box.h - pad * 2) / Math.max(rect.h, 1),
      maxZoom
    )
  );
  return { z, x: box.w / 2 - (rect.x + rect.w / 2) * z, y: box.h / 2 - (rect.y + rect.h / 2) * z };
}

/** The box around every rect, or null when there are none. */
export function bounds(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
}

/** `camera` zoomed by `factor`, keeping the screen point (`sx`, `sy`) over the same canvas point. */
export function zoomAbout(camera: Camera, sx: number, sy: number, factor: number): Camera {
  const z = clampZoom(camera.z * factor);
  const k = z / camera.z;
  return { z, x: sx - (sx - camera.x) * k, y: sy - (sy - camera.y) * k };
}

/** Where a screen point, measured from the viewport's corner, sits on the canvas. */
export function toCanvasPoint(camera: Camera, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - camera.x) / camera.z, y: (sy - camera.y) / camera.z };
}

/**
 * Pans and zooms the canvas by moving one element's transform, so a move never re-renders the
 * boards. React hears about the camera only once a move settles (`settled`), to decide which
 * boards run live.
 *
 * `viewport` goes on the element the canvas is seen through, and `world` on the element inside
 * it that holds the boards.
 */
export function useCamera() {
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const cam = useRef<Camera>(START);
  const [settled, setSettled] = useState<Camera>(START);
  const flight = useRef<number | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const paint = useCallback(() => {
    const el = world.current;
    if (!el) return;
    const c = cam.current;
    el.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.z})`;
    el.style.setProperty("--cv-z", String(c.z));
    // The ground keeps one spacing on screen at every zoom and only slides with a pan.
    const ground = viewport.current;
    if (ground) ground.style.backgroundPosition = `${c.x}px ${c.y}px`;
  }, []);

  const settle = useCallback((now = false) => {
    if (idle.current) clearTimeout(idle.current);
    if (now) setSettled({ ...cam.current });
    else idle.current = setTimeout(() => setSettled({ ...cam.current }), SETTLE_MS);
  }, []);

  const stopFlight = useCallback(() => {
    if (flight.current !== null) cancelAnimationFrame(flight.current);
    flight.current = null;
  }, []);

  const set = useCallback(
    (next: Camera, animate = false) => {
      stopFlight();
      const to = { ...next, z: clampZoom(next.z) };
      if (!animate || reducedMotion()) {
        cam.current = to;
        paint();
        settle(true);
        return;
      }
      const from = { ...cam.current };
      const start = performance.now();
      // Zoom moves on a log scale, so zooming in and out feel the same speed.
      const lz0 = Math.log(from.z);
      const lz1 = Math.log(to.z);
      const step = (t: number) => {
        const p = Math.min(1, (t - start) / FLY_MS);
        const e = easeOut(p);
        cam.current = {
          z: Math.exp(lz0 + (lz1 - lz0) * e),
          x: from.x + (to.x - from.x) * e,
          y: from.y + (to.y - from.y) * e,
        };
        paint();
        if (p < 1) {
          flight.current = requestAnimationFrame(step);
          return;
        }
        flight.current = null;
        cam.current = to;
        paint();
        settle(true);
      };
      flight.current = requestAnimationFrame(step);
    },
    [paint, settle, stopFlight]
  );

  const box = useCallback((): Box => {
    const el = viewport.current;
    return el ? { w: el.clientWidth, h: el.clientHeight } : { w: 1, h: 1 };
  }, []);

  /** Zooms by `factor` keeping the screen point (`sx`, `sy`) still. */
  const zoomAt = useCallback(
    (sx: number, sy: number, factor: number, animate = false) => {
      set(zoomAbout(cam.current, sx, sy, factor), animate);
      if (!animate) settle();
    },
    [set, settle]
  );

  const panBy = useCallback(
    (dx: number, dy: number) => {
      stopFlight();
      const c = cam.current;
      cam.current = { ...c, x: c.x + dx, y: c.y + dy };
      paint();
      settle();
    },
    [paint, settle, stopFlight]
  );

  const flyTo = useCallback(
    (rect: Rect, options: { pad?: number; maxZoom?: number; animate?: boolean } = {}) =>
      set(cameraFor(rect, box(), options.pad, options.maxZoom), options.animate ?? true),
    [box, set]
  );

  /** Zooms by `factor` about the middle of the view. */
  const zoomBy = useCallback(
    (factor: number) => {
      const b = box();
      zoomAt(b.w / 2, b.h / 2, factor, true);
    },
    [box, zoomAt]
  );

  /** Where a point of the window sits on the canvas. */
  const toCanvas = useCallback((clientX: number, clientY: number) => {
    const r = viewport.current?.getBoundingClientRect();
    return toCanvasPoint(cam.current, clientX - (r?.left ?? 0), clientY - (r?.top ?? 0));
  }, []);

  useEffect(
    () => () => {
      stopFlight();
      if (idle.current) clearTimeout(idle.current);
    },
    [stopFlight]
  );

  return { viewport, world, cam, settled, zoomAt, zoomBy, panBy, flyTo, toCanvas };
}

export type CameraControls = ReturnType<typeof useCamera>;
