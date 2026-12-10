import { describe, expect, it } from "vitest";

import { clampZoom, FITTED, fittedSize, MAX_SCALE, zoomAt } from "./zoom";

// A wide screenshot on a tall phone screen: full width, letterboxed above and below.
const frame = { width: 400, height: 800 };
const image = fittedSize(frame, 2);

describe("fittedSize", () => {
  it("fits a wide image to the width and a tall one to the height", () => {
    expect(image).toEqual({ width: 400, height: 200 });
    expect(fittedSize(frame, 0.25)).toEqual({ width: 200, height: 800 });
  });
});

describe("zoomAt", () => {
  it("keeps the point under the fingers where it is", () => {
    const focal = { x: 300, y: 400 };
    const zoomed = zoomAt(FITTED, 3, focal, frame, image);
    // The image point 100 right of center was under the fingers, and still is.
    expect(frame.width / 2 + zoomed.x + 100 * zoomed.scale).toBe(focal.x);
  });

  it("stops at the largest scale and never shrinks below fitted", () => {
    const center = { x: 200, y: 400 };
    expect(zoomAt(FITTED, 100, center, frame, image).scale).toBe(MAX_SCALE);
    expect(zoomAt(FITTED, 0.1, center, frame, image)).toEqual(FITTED);
  });
});

describe("clampZoom", () => {
  it("lets the image move only as far as it overhangs the screen", () => {
    // At 3x the image is 1200 × 600: it overhangs sideways by 400 each way, and not vertically.
    expect(clampZoom({ scale: 3, x: 999, y: 999 }, frame, image)).toEqual({
      scale: 3,
      x: 400,
      y: 0,
    });
    expect(clampZoom({ scale: 3, x: -999, y: -999 }, frame, image).x).toBe(-400);
  });
});
