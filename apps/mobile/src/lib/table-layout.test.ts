import { describe, expect, it } from "vitest";

import { fitColumns, measureColumns, TABLE_CELL_PADDING, TABLE_CHAR_WIDTH } from "./table-layout";

const sum = (widths: number[]) => widths.reduce((total, width) => total + width, 0);

describe("measureColumns", () => {
  it("sizes a column from its longest cell and its longest word", () => {
    const [column] = measureColumns([["Name", "a fairly long cell of text"]]);
    expect(column.preferred).toBe(26 * TABLE_CHAR_WIDTH + TABLE_CELL_PADDING * 2);
    expect(column.narrowest).toBeLessThan(column.preferred);
    expect(column.narrowest).toBeGreaterThanOrEqual(56);
  });

  it("caps a very long cell and a very long word so one column cannot dominate", () => {
    const [column] = measureColumns([["x".repeat(500), "y ".repeat(300)]]);
    expect(column.preferred).toBe(280);
    expect(column.narrowest).toBe(140);
  });

  it("never lets the narrowest width exceed the preferred one", () => {
    const [column] = measureColumns([["ab"]]);
    expect(column.narrowest).toBeLessThanOrEqual(column.preferred);
  });
});

describe("fitColumns", () => {
  const sizes = [
    { preferred: 100, narrowest: 60 },
    { preferred: 200, narrowest: 80 },
  ];

  it("uses the preferred widths until the space is known", () => {
    expect(fitColumns(sizes, null)).toEqual([100, 200]);
  });

  it("stretches to fill the space when everything fits on one line", () => {
    const widths = fitColumns(sizes, 450);
    expect(widths).toEqual([150, 300]);
  });

  it("wraps long cells to fit when only the narrow widths fit", () => {
    const widths = fitColumns(sizes, 220);
    expect(sum(widths)).toBeLessThanOrEqual(220);
    expect(sum(widths)).toBeGreaterThan(215);
    expect(widths[0]).toBeGreaterThanOrEqual(60);
    expect(widths[1]).toBeGreaterThanOrEqual(80);
  });

  it("falls back to the narrow widths, to scroll, when even those do not fit", () => {
    expect(fitColumns(sizes, 100)).toEqual([60, 80]);
  });
});
