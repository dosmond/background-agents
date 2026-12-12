import { describe, expect, it } from "vitest";
import { formatCanvasComment } from "./comment";

const on = { boardId: "board-1", boardVersion: 3 };
const tail = "Read the board with get-canvas before changing it.]";

describe("formatCanvasComment", () => {
  it("puts the person's words first and the place on its own line", () => {
    expect(formatCanvasComment({ ...on, body: "  Make this bigger.\n", anchor: {} })).toBe(
      `Make this bigger.\n\n[Canvas comment on board board-1 (version 3). ${tail}`
    );
  });

  it("names an element by its selector and box", () => {
    const text = formatCanvasComment({
      ...on,
      body: "Wrong label",
      anchor: {
        selector: "main:nth-of-type(1) > button:nth-of-type(2)",
        area: { x: 10, y: 20, w: 120, h: 32 },
      },
    });
    expect(text).toContain(
      "(version 3), the element at main:nth-of-type(1) > button:nth-of-type(2), x 10, y 20, 120 by 32 px."
    );
  });

  it("names a dragged area", () => {
    const text = formatCanvasComment({
      ...on,
      body: "Too crowded",
      anchor: { area: { x: 0, y: 40, w: 600, h: 200 } },
    });
    expect(text).toContain("(version 3), the area at x 0, y 40, 600 by 200 px.");
  });

  it("names a single point", () => {
    const text = formatCanvasComment({
      ...on,
      body: "Here",
      anchor: { area: { x: 5, y: 6, w: 0, h: 0 } },
    });
    expect(text).toContain("(version 3), the point at x 5, y 6.");
  });
});
