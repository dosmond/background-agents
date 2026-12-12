import { describe, expect, it } from "vitest";
import { parseSavedCanvasBoard } from "./tools";

describe("parseSavedCanvasBoard", () => {
  it("reads the board from the first line of the result", () => {
    expect(
      parseSavedCanvasBoard("Saved board b_12 (version 2): Settings · Empty state\nMore detail")
    ).toEqual({ boardId: "b_12", version: 2, name: "Settings · Empty state" });
  });

  it.each([
    undefined,
    null,
    "",
    "Failed to save board: too large",
    "saved board b_12 (version 2): Name",
    "Saved board b_12 (version two): Name",
    "Saved board b_12 (version 2):",
    "Note\nSaved board b_12 (version 2): Name",
  ])("reads nothing from %j", (output) => {
    expect(parseSavedCanvasBoard(output)).toBeNull();
  });
});
