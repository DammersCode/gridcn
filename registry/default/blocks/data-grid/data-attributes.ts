import type { ColumnPin } from "./types";
/**
 * Every grid-owned `data-*` DOM attribute, in one place. Each is stamped by exactly one component
 * (noted per entry) and read back by selectors/tests elsewhere — collecting them here means a typo
 * in either place is a compile error instead of a silently-broken selector. Does NOT cover
 * shadcn/Base-UI-owned attributes (`data-slot`, `data-state`, etc.) or plain per-row/column
 * identifiers (`data-column-id`) that carry a consumer value rather than a fixed grid enum.
 */
export const GRID_ATTR = {
  /** cell.tsx: `"start" | "end"` when the column is pinned, absent otherwise. Also stamped boolean-style (`""`/absent) by the selection/fill/presence overlays when their rect falls in a pinned zone. */
  pinned: "data-pinned",
  /** cell.tsx: present (`""`) on a `data-grid-pinned-rows` band cell (rendered via `DataGridCell`'s `pinned` mode). */
  pinnedRow: "data-grid-pinned-row",
  /** rows/spare-row.tsx: present (`""`) on the spare row and its cells. */
  spareRow: "data-spare-row",
  /** rows/spare-row.tsx: present (`""`) on the spare row while it sits at the bottom of the viewport. */
  spareRowStuck: "data-spare-row-stuck",
  /** header.tsx: present (`""`) on the `renderHeaderEnd` track. */
  headerEnd: "data-grid-header-end",
  /** header-cell.tsx: present (`""`) on the title of a string header; a double-click on it renames the column. */
  headerTitle: "data-grid-header-title",
  /** columns/column-rename.tsx: present (`""`) on the inline rename input of a header. */
  headerRenameInput: "data-grid-header-rename",
  /** cell.tsx: present (`""`) on the focused cell. */
  active: "data-active",
  /** cell.tsx: present (`""`) while the cell is in edit mode. */
  editing: "data-editing",
  /** cell.tsx: present (`""`) when the cell matches the current quick-search text. */
  searchMatch: "data-search-match",
  /** row.tsx: the row's view index (number), immune to pinned-top band shifting `aria-rowindex`; read back by `resolve-context-menu-target.ts`. */
  rowIndex: "data-grid-row-index",
  /** header-cell.tsx: present (`""`) while that column's resize handle is being dragged. */
  resizing: "data-resizing",
  /** cell-types/checkbox.tsx: present (`""`) on a checkbox cell's box; a press inside it toggles on the first click. */
  checkboxBox: "data-grid-checkbox",
  /** rows/marker-cell.tsx: present (`""`) on the marker cell of a row that is checked or that a cell range covers. */
  selected: "data-row-selected",
  /** virtualization/use-row-hover.ts: present (`""`) on the body row under the pointer. */
  hovered: "data-hovered",
  /** virtualization/use-scrolled-edges.ts: present (`""`) on the viewport while scrolled away from its inline-start edge. */
  scrolledStart: "data-scrolled-start",
  /** virtualization/use-scrolled-edges.ts: present (`""`) on the viewport while there's more to scroll toward its inline-end edge. */
  scrolledEnd: "data-scrolled-end",
  /** virtualization/use-scrolled-edges.ts: present (`""`) on the viewport while scrolled away from its top edge. */
  scrolledTop: "data-scrolled-top",
  /** virtualization/use-scrolled-edges.ts: present (`""`) on the viewport while there's more to scroll toward its bottom edge. */
  scrolledBottom: "data-scrolled-bottom",

  /** body.tsx: the scrolling row-canvas container. */
  rowsCanvas: "data-grid-rows-canvas",
  /** header.tsx: the sticky header row layer. */
  headerLayer: "data-grid-header-layer",
  /** drop-line.tsx: the drop line of column and row reorder (header.tsx, body.tsx), the sort list, and the filter menu. */
  dropIndicator: "data-grid-drop-indicator",
  /** rows/marker-cell.tsx: the checkbox glyph inside a marker cell (`'checkbox'`/`'both'` modes) — its press keeps the row-select gesture and never arms a reorder. */
  markerCheckbox: "data-grid-marker-checkbox",
  /** rows/marker-cell.tsx: the drag handle inside a marker cell (`'reorder'` mode). */
  reorderHandle: "data-grid-reorder-handle",
  /** overlays.tsx: a touch selection handle; `start` or `end` names the corner it drags. */
  selectionHandle: "data-grid-selection-handle",
  /** header-cell.tsx: the drag handle that arms a column reorder under a coarse pointer. */
  columnReorderHandle: "data-grid-column-reorder-handle",
  /** header-cell.tsx: the column-menu trigger button. */
  headerMenuTrigger: "data-grid-header-menu-trigger",
  /** header-cell.tsx: the container of the header filter slot (`renderHeaderFilter`). */
  headerFilterSlot: "data-grid-header-filter-slot",
  /** Carried by the header-filter add-on's button; use-grid-interaction.ts looks it up for the `openColumnFilter` action. */
  headerFilterTrigger: "data-grid-header-filter-trigger",
  /** Carried by the header-filter add-on's popup portal, so header-cell.tsx's own pointer handlers can ignore events that bubble out of it. */
  headerFilterPopup: "data-grid-header-filter-popup",
  /** data-grid-find-replace/find-replace-panel.tsx: the find and replace panel root; a press inside it keeps the cell range. */
  findReplacePanel: "data-grid-find-replace-panel",
  /** data-grid-comments/comment-popover.tsx: the comments popover popup; a press inside it keeps the cell range. */
  commentsPopup: "data-grid-comments-popup",
  /** data-grid-comments/comments-overlay.tsx: the corner marker of a commented cell (`data-unresolved` while any comment is unresolved). */
  commentMarker: "data-grid-comment-marker",
  /** header-cell.tsx: present (`""`) on a column header whose column has an active filter. */
  filtered: "data-filtered",
  /** use-grid-interaction.ts: set on a menu trigger while the keyboard action programmatically clicks it. */
  keyboardOpen: "data-grid-keyboard-open",
  /** header-cell.tsx: the column resize handle. */
  resizeHandle: "data-grid-resize-handle",
  /** columns/sort-indicator.tsx: `"asc" | "desc"`, the header's own sort-direction arrow. */
  sortIndicator: "data-grid-sort-indicator",
  /** rows/marker-cell.tsx: the row-marker column's per-row cell. */
  markerCell: "data-grid-marker-cell",
  /** rows/marker-cell.tsx: the row-number span inside a marker cell (`'number'`/`'both'` modes). */
  markerNumber: "data-grid-marker-number",
  /** rows/marker-header.tsx: the row-marker column's header cell (select-all checkbox). */
  markerHeader: "data-grid-marker-header",
  /** cell.tsx: present (`""`) on a cell of an unloaded (lazy) hole row — the shimmer block standing in for the row's content. */
  skeleton: "data-skeleton",
  /** rows/loading-skeleton.tsx: the empty-data loading skeleton (`loading && rowCount === 0`). */
  loadingSkeleton: "data-grid-loading-skeleton",
  /** rows/loading-skeleton.tsx: the data-present loading indicator bar (`loading && rowCount > 0`). */
  loadingBar: "data-grid-loading-bar",
  /** root.tsx: the empty-state container (rendered when there are zero rows in view and not loading). */
  emptyState: "data-grid-empty-state",
  /** root.tsx: the consumer `loadingState` node's container (rendered while `loading` is true, in place of the built-in skeleton/bar). */
  loadingState: "data-grid-loading-state",
  /** error-bar.tsx: the `role="alert"` of the error bar (rendered while `error` is set). */
  errorState: "data-grid-error-state",
  /** root.tsx: `"start" | "end" | "top" | "bottom"`, the one cue of that edge while scrolled past it: a shadow at a pinned band (`data-pinned`), else a fade. */
  pinShadow: "data-grid-pin-shadow",
  /** cell-types/date.tsx, cell-types/select.tsx: a cell-type's own editor popup/portal content — `use-grid-interaction.ts` ignores pointer/click events that land inside one. */
  cellEditor: "data-grid-cell-editor",
  /** root.tsx: present (`""`) on the grid root once its first commit settled; cells mounted before that never take focus. */
  settled: "data-grid-settled",
  /** Consumer marker: a press inside an element carrying it keeps the cell range, so an outside toolbar button can read `getSelection()`. */
  keepSelection: "data-grid-keep-selection",
  /** search.tsx, find-replace-panel.tsx: a control group whose focus survives the active cell moving (match stepping). */
  keepFocus: "data-grid-keep-focus",
  /** overlays.tsx: the selection-range overlay(s). */
  selectionOverlay: "data-grid-selection-overlay",
  /** overlays.tsx: the active-cell focus-ring overlay. */
  activeCellOverlay: "data-grid-active-cell-overlay",

  /** data-grid-fill/fill-overlay.tsx: the dashed fill-drag preview rect. */
  fillPreview: "data-grid-fill-preview",
  /** data-grid-fill/fill-overlay.tsx: the draggable fill-handle square at a range's corner. */
  fillHandle: "data-grid-fill-handle",
  /** data-grid-presence/presence-overlay.tsx: one remote user's highlight-range overlay. */
  presenceOverlay: "data-grid-presence-overlay",
  /** data-grid-presence/presence-overlay.tsx: a remote user's name-chip label. */
  presenceLabel: "data-grid-presence-label",
  /** data-grid-pinned-rows/pinned-row-band.tsx: `"top" | "bottom"`, a pinned-row sticky band. */
  pinnedRowBand: "data-grid-pinned-row-band",
  /** data-grid-pinned-rows/pinned-row.tsx: a pinned row's position within its own band (number, 0-based). */
  pinnedRowIndex: "data-grid-pinned-row-index",
  /** data-grid-context-menu/context-menu.tsx: the cell/header context-menu popup content. */
  contextMenu: "data-grid-context-menu",
  /** data-grid-context-menu/header-dropdown.tsx: the column header's dropdown menu content. */
  headerDropdown: "data-grid-header-dropdown",
  /** data-grid-context-menu/header-dropdown.tsx: marks a portal as the header menu popup, so header-cell.tsx's own pointer handlers can ignore events that originate inside it. */
  headerMenuPopup: "data-grid-header-menu-popup",
  /** data-grid-sort-list/sort-list.tsx: the active-sort-count badge on the sort trigger button. */
  sortCount: "data-grid-sort-count",
  /** data-grid-sort-list/sort-list.tsx: the sort-list popup container. */
  sortList: "data-grid-sort-list",
  /** data-grid-sort-list/sort-list.tsx: one reorderable row within the sort list. */
  sortRow: "data-grid-sort-row",
  /** data-grid-toolbar/toolbar.tsx: the toolbar container. `search.tsx` matches it on custom toolbars, so their mod+F capture works without the instance attribute. */
  toolbar: "data-grid-toolbar",
  /** root.tsx and data-grid-toolbar/toolbar.tsx: this provider instance's id (a React `useId` value); scopes `data-grid-toolbar/search.tsx`'s mod+F capture to this grid, never a sibling grid. */
  instance: "data-grid-instance",
  /** rows/detail-row.tsx: the `role="row"` of an open detail row; its value is the owning grid's instance id. That grid ignores the events from inside it; the detail row handles Escape and `toggleDetail` itself. Its panel carries `data-grid-detail-panel`. */
  detail: "data-grid-detail",
  /** data-grid-toolbar/columns-menu.tsx: the show/hide-columns dropdown menu content. */
  columnsMenu: "data-grid-columns-menu",
  /** data-grid-toolbar/filter-menu.tsx: the active-filter-count badge on the filter trigger button. */
  filterCount: "data-grid-filter-count",
  /** data-grid-toolbar/filter-menu.tsx: the filter-list popup container. */
  filterMenu: "data-grid-filter-menu",
  /** data-grid-toolbar/filter-menu.tsx: one reorderable row within the filter list. */
  filterRow: "data-grid-filter-row",
  /** data-grid-toolbar/search.tsx: the quick-search input's container. */
  search: "data-grid-search",
  /** data-grid-toolbar/search.tsx: the search match-count badge ("3/17"). */
  searchCount: "data-grid-search-count",
  /** data-grid-pagination/pagination-footer.tsx: the pagination footer bar container. */
  pagination: "data-grid-pagination",
  /** row.tsx: `saving` while the row's `onSave` promise is pending, `failed` after the server refused it and the grid reverted it. */
  saveStatus: "data-save-status",
  /** row.tsx: present (`""`) on a row that a push changed in a column the server spec reads, until the server delivers it again. */
  rowStale: "data-row-stale",
  /** row.tsx: present (`""`) on a row that a user edit, paste, fill, clear, cut, replace, import, or row operation wrote; an undo, a push, or new `data` clears it. */
  rowChanged: "data-row-changed",
  /** root.tsx: the names of the consumer hooks whose promise is pending, space separated; absent while none is. */
  gatePending: "data-gate-pending",
  /** root.tsx: present (`""`) once the viewport held more rows than the render cap; the root then takes `max-height: var(--grid-fallback-height, 100dvh)`. */
  unbounded: "data-grid-unbounded",
} as const;

/** A key of {@link GRID_ATTR}. */
export type GridAttrName = keyof typeof GRID_ATTR;

/** The attribute string for a given {@link GRID_ATTR} key. */
export type GridAttr = (typeof GRID_ATTR)[GridAttrName];

/**
 * Per-attribute value unions, for the attributes that carry one. Includes the boolean-flag
 * attributes (`isX || undefined` at the SET site): React stringifies a `true` JSX value on a
 * custom `data-*` attribute to the literal DOM string `"true"` (never a bare boolean attribute),
 * which is what `toHaveAttribute(attr, "true")` in tests is actually asserting against.
 */
export type GridAttrValue = {
  [GRID_ATTR.pinned]: ColumnPin | "";
  [GRID_ATTR.pinShadow]: "start" | "end" | "top" | "bottom";
  [GRID_ATTR.pinnedRowBand]: "top" | "bottom";
  [GRID_ATTR.sortIndicator]: "asc" | "desc";
  [GRID_ATTR.active]: "true";
  [GRID_ATTR.editing]: "true";
  [GRID_ATTR.selected]: "true";
  [GRID_ATTR.resizing]: "true";
  [GRID_ATTR.searchMatch]: "true";
  [GRID_ATTR.pinnedRow]: "true";
  [GRID_ATTR.detail]: string;
};

/** Builds a `[data-grid-marker-cell]` / `[data-grid-pin-shadow="start"]` CSS-attribute-selector string for `querySelector`/`closest`. */
export function gridAttrSelector<TName extends GridAttrName>(
  name: TName,
  value?: (typeof GRID_ATTR)[TName] extends keyof GridAttrValue ? GridAttrValue[(typeof GRID_ATTR)[TName]] : never,
): string {
  const attr = GRID_ATTR[name];
  return value === undefined ? `[${attr}]` : `[${attr}="${value}"]`;
}

/** Matches a grid root: `grid`, or `treegrid` while the rows are grouped. */
export const GRID_ROLE_SELECTOR = '[role="grid"],[role="treegrid"]';
