import type { ReactNode } from "react";

/** Which inline side a pinned column sticks to; `"start"` and `"end"` flip in a right-to-left page. */
export type ColumnPin = "start" | "end";

/**
 * Plain JSON-serializable snapshot of a grid's column layout (widths/order/pins/hidden) — the save
 * payload for `onColumnLayoutChange`/`defaultColumnLayout`. `widths`
 * holds only columns the user has actually resized (a def's own `width` isn't duplicated in here);
 * `order` is always the full current column-id order, not just the moved one.
 */
export type ColumnLayout = {
  widths: Record<string, number>;
  order: string[];
  pins: Record<string, ColumnPin>;
  hidden: string[];
};

/**
 * A shared header above a run of columns. `children` lists column ids and nested groups; a group
 * keeps its columns next to each other under reorder, hide, pin, and restored layouts. A group id
 * is unique across all groups and columns.
 */
export type ColumnGroupDef = {
  id: string;
  header: string | ReactNode;
  /** Plain text for assistive technology and menus when `header` is a node. */
  headerText?: string | undefined;
  children: readonly (string | ColumnGroupDef)[];
  headerClassName?: string | undefined;
};

/** Options for `actions.autosizeColumns` and the `autosizeOnMount` prop. */
export type AutosizeOptions = {
  /** Column ids to size; hidden, unknown, or non-resizable ids are skipped (unknown ids dev-warn). Default: every visible resizable column. */
  columnIds?: readonly string[] | undefined;
  /** View rows to sample, evenly strided across the view; the mounted window's rows are always included. Default 1000, clamped to [1, 10000]. */
  sampleRows?: number | undefined;
  /** Measure the header text (plus its sort-indicator and header-menu affordances) alongside the cells. Default true. */
  includeHeader?: boolean | undefined;
};
