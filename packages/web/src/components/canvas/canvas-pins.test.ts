import type { CanvasBoardSummary, CanvasComment } from "@open-inspect/shared/canvas/schema";
import { describe, expect, it } from "vitest";
import { pinsFor } from "./canvas-pins";

function board(id: string, x: number, version: number): CanvasBoardSummary {
  return {
    id,
    name: `Board ${id}`,
    x,
    y: 100,
    width: 1440,
    height: 900,
    version,
    hasPrevious: version > 1,
    starts: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

function comment(
  id: string,
  boardId: string,
  boardVersion: number,
  anchor: CanvasComment["anchor"] = {}
): CanvasComment {
  return {
    id,
    boardId,
    boardVersion,
    anchor,
    body: "Change this",
    authorId: "participant-1",
    messageId: `message-${id}`,
    createdAt: 1,
  };
}

describe("pinsFor", () => {
  const boards = [board("a", 0, 2), board("b", 2000, 1)];

  it("draws only comments on the version each board is at now", () => {
    const spots = pinsFor(
      [comment("old", "a", 1), comment("now", "a", 2), comment("other", "b", 1)],
      boards
    );

    expect(spots.map((spot) => spot.comment.id)).toEqual(["now", "other"]);
  });

  it("drops comments on boards no longer on the canvas", () => {
    expect(pinsFor([comment("gone", "removed", 1)], boards)).toEqual([]);
  });

  it("pins a comment at the top right of its spot, or of the board for the whole board", () => {
    const [area, point, whole] = pinsFor(
      [
        comment("area", "a", 2, { area: { x: 10, y: 20, w: 300, h: 40 } }),
        comment("point", "a", 2, { area: { x: 50, y: 60, w: 0, h: 0 } }),
        comment("whole", "b", 1),
      ],
      boards
    );

    expect([area.x, area.y]).toEqual([310, 120]);
    expect([point.x, point.y]).toEqual([50, 160]);
    expect([whole.x, whole.y]).toEqual([2000 + 1440, 100]);
  });
});
