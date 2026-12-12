import { describe, expect, it } from "vitest";
import { MAX_ZOOM, MIN_ZOOM, bounds, cameraFor, toCanvasPoint, zoomAbout } from "./use-camera";

describe("cameraFor", () => {
  it("centres a rect in the box with room around it", () => {
    const camera = cameraFor({ x: 100, y: 200, w: 1000, h: 500 }, { w: 600, h: 400 }, 50);

    expect(camera.z).toBeCloseTo(0.5);
    // The rect's middle (600, 450) lands on the box's middle (300, 200).
    expect(camera.x + 600 * camera.z).toBeCloseTo(300);
    expect(camera.y + 450 * camera.z).toBeCloseTo(200);
  });

  it("never zooms closer than asked, however small the rect", () => {
    expect(cameraFor({ x: 0, y: 0, w: 10, h: 10 }, { w: 800, h: 600 }).z).toBe(1);
    expect(cameraFor({ x: 0, y: 0, w: 10, h: 10 }, { w: 800, h: 600 }, 0, 2).z).toBe(2);
  });

  it("stays within the zoom range for a huge or an empty rect", () => {
    expect(cameraFor({ x: 0, y: 0, w: 1e7, h: 1e7 }, { w: 800, h: 600 }).z).toBe(MIN_ZOOM);
    expect(Number.isFinite(cameraFor({ x: 0, y: 0, w: 0, h: 0 }, { w: 800, h: 600 }).z)).toBe(true);
  });
});

describe("bounds", () => {
  it("is the box around every rect", () => {
    expect(
      bounds([
        { x: 0, y: 0, w: 100, h: 50 },
        { x: 200, y: -40, w: 100, h: 50 },
      ])
    ).toEqual({ x: 0, y: -40, w: 300, h: 90 });
  });

  it("is null without rects", () => {
    expect(bounds([])).toBeNull();
  });
});

describe("zoomAbout", () => {
  it("keeps the canvas point under the pointer where it was", () => {
    const before = { x: 40, y: -20, z: 0.5 };
    const under = toCanvasPoint(before, 300, 150);

    const after = zoomAbout(before, 300, 150, 1.6);

    expect(after.z).toBeCloseTo(0.8);
    expect(toCanvasPoint(after, 300, 150).x).toBeCloseTo(under.x);
    expect(toCanvasPoint(after, 300, 150).y).toBeCloseTo(under.y);
  });

  it("stops at the ends of the zoom range without sliding the view", () => {
    const closest = { x: 10, y: 10, z: MAX_ZOOM };

    expect(zoomAbout(closest, 300, 150, 2)).toEqual(closest);
    expect(zoomAbout({ x: 10, y: 10, z: MIN_ZOOM }, 300, 150, 0.5).z).toBe(MIN_ZOOM);
  });
});
