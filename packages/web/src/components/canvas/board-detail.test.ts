import { describe, expect, it } from "vitest";
import { LIVE_BOARDS_MAX, detailFor } from "./board-detail";

const box = { w: 1000, h: 800 };

function board(id: string, x: number, y = 0, width = 400, height = 300) {
  return { id, x, y, width, height };
}

describe("detailFor", () => {
  it("runs a board in view, pictures one nearby, and outlines one far off", () => {
    const detail = detailFor(
      [board("in-view", 100), board("nearby", 2200), board("far", 9000)],
      { x: 0, y: 0, z: 1 },
      box
    );

    expect(detail.get("in-view")).toBe("live");
    expect(detail.get("nearby")).toBe("still");
    expect(detail.get("far")).toBe("outline");
  });

  it("follows the camera", () => {
    const boards = [board("left", 0), board("right", 9000)];

    const detail = detailFor(boards, { x: -9000, y: 0, z: 1 }, box);

    expect(detail.get("left")).toBe("outline");
    expect(detail.get("right")).toBe("live");
  });

  it("keeps a board too small on screen to use as a picture", () => {
    const detail = detailFor([board("tiny", 0)], { x: 0, y: 0, z: 0.1 }, box);

    expect(detail.get("tiny")).toBe("still");
  });

  it("runs only the boards nearest the middle when many are in view", () => {
    const boards = Array.from({ length: LIVE_BOARDS_MAX + 4 }, (_, index) =>
      board(`b${index}`, index * 500)
    );
    // Zoomed out far enough that every board is in view and still wide enough to run.
    const camera = { x: 0, y: 0, z: 0.4 };
    const wide = { w: 2600, h: 800 };

    const detail = detailFor(boards, camera, wide);

    const live = boards.filter((candidate) => detail.get(candidate.id) === "live");
    expect(live).toHaveLength(LIVE_BOARDS_MAX);
    // The view's middle is canvas x 3250, so the boards at either end are the ones left out.
    expect(detail.get("b0")).toBe("still");
    expect(detail.get(`b${boards.length - 1}`)).toBe("still");
    expect(detail.get("b6")).toBe("live");
  });
});
