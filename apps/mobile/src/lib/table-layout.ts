/**
 * Column widths for a Markdown table on a narrow screen. Each column has a width it would like
 * (its longest cell on one line) and the least it can have without breaking a word. The table
 * fills the space it is given: stretched when everything fits, with long cells wrapping when
 * only the narrow widths fit, and scrolling sideways only when even those do not.
 */

/** About how wide one character of table text is, in points. */
export const TABLE_CHAR_WIDTH = 7;
/** Space either side of a cell's text. */
export const TABLE_CELL_PADDING = 10;

const MIN_COLUMN_WIDTH = 56;
/** One long text column must not squeeze the rest. */
const MAX_PREFERRED_WIDTH = 280;
/** A word longer than this wraps mid-word instead of forcing the table to scroll. */
const MAX_WORD_WIDTH = 140;

export interface ColumnSize {
  /** The width that shows the longest cell on one line. */
  preferred: number;
  /** The width that keeps the longest word whole. */
  narrowest: number;
}

/** Size each column from the plain text of its cells. */
export function measureColumns(columns: readonly (readonly string[])[]): ColumnSize[] {
  return columns.map((cells) => {
    const longest = Math.max(0, ...cells.map((text) => text.length));
    const longestWord = Math.max(
      0,
      ...cells.flatMap((text) => text.split(/\s+/).map((word) => word.length))
    );
    const padding = TABLE_CELL_PADDING * 2;
    // Words are measured a little wide: header text is bold and digits are wide.
    const narrowest = Math.min(
      MAX_WORD_WIDTH,
      Math.max(MIN_COLUMN_WIDTH, longestWord * (TABLE_CHAR_WIDTH + 2) + padding)
    );
    // A column never wants less than its longest word needs.
    const preferred = Math.max(
      narrowest,
      Math.min(
        MAX_PREFERRED_WIDTH,
        Math.max(MIN_COLUMN_WIDTH, longest * TABLE_CHAR_WIDTH + padding)
      )
    );
    return { preferred, narrowest };
  });
}

/** Whole-point column widths for `available` points; the preferred widths until it is known. */
export function fitColumns(sizes: readonly ColumnSize[], available: number | null): number[] {
  const preferred = sizes.reduce((sum, size) => sum + size.preferred, 0);
  const narrowest = sizes.reduce((sum, size) => sum + size.narrowest, 0);
  if (available === null || available <= 0) return sizes.map((size) => size.preferred);
  if (preferred <= available) {
    return sizes.map((size) => Math.floor((size.preferred * available) / preferred));
  }
  if (narrowest <= available) {
    const share = (available - narrowest) / (preferred - narrowest);
    return sizes.map((size) =>
      Math.floor(size.narrowest + (size.preferred - size.narrowest) * share)
    );
  }
  return sizes.map((size) => size.narrowest);
}
