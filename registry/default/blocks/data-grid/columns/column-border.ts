/**
 * Every cell draws its end line, and its bottom line with `border-b`. An end-pinned cell also draws its start line,
 * on top of the end line of the cell before it, so the band edge stays one line while columns scroll underneath.
 */
export const COLUMN_BORDER =
  "border-e data-[pinned=end]:border-s data-[pinned=end]:-ms-px border-x-[color:var(--grid-column-border,var(--color-border))]";

/** On a row whose last cell touches the frame of the grid: the frame is the end line. */
export const NO_LAST_END_LINE = "[&>:last-child]:border-e-0";

/** The same on the canvas of the rows. */
export const NO_LAST_END_LINE_IN_ROWS = "[&>[role=row]>:last-child]:border-e-0";

/** On a row that touches the frame or a bottom band: the frame or the band is the bottom line. */
export const NO_BOTTOM_LINE = "*:border-b-0";

// shortcut: a clear border cuts one device pixel off the column line from scale 2 on; draw the lines apart from the cells to lift this.
/** The same on a measured row. The line keeps its px, else the row gets shorter and leaves the frame again. */
export const CLEAR_BOTTOM_LINE = "*:border-b-transparent forced-colors:*:border-b-[Canvas]";
