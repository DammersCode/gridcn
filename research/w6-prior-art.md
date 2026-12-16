# Prior art: tree data, variable row heights, master-detail (W6-12, W6-13, W6-14)

Round 1 read the docs of MUI X, AG Grid, and smaller grids. Round 2 adds TanStack Table, the
WAI-ARIA treegrid and grid patterns, TanStack Virtual, and offset structures for virtual lists. All
sources are documentation pages or tutorials; nobody read library code. Both commercial grids
gate these features, so only API ideas carry over, never code.

## Tree data (W6-12)

- **API shape.** AG Grid takes a parent-id field plus a required `getRowId` ([self-referential](https://www.ag-grid.com/react-data-grid/tree-data-self-referential.md)) or nested records ([nesting](https://www.ag-grid.com/react-data-grid/tree-data-nesting/)). MUI X takes a `path` array per row and creates missing intermediate rows ([MUI tree data](https://mui.com/x/react-data-grid/tree-data)). TanStack Table takes `getSubRows(row)` for nested children and `getExpandedRowModel` ([expanding guide](https://tanstack.com/table/latest/docs/framework/react/guide/expanding)). Strata Grid offers `getChildren` or `getParentId` ([config](https://vadiraja.github.io/strata-grid/api/interfaces/treedataconfig/)).
  Our `getParentId(row)` fits flat server and client data. Nested children are one `flatten` away, so the spec keeps one shape.
- **Expanded state.** TanStack keeps `ExpandedState` as a record, with `state.expanded` plus `onExpandedChange`. Its `true` form (all expanded) comes from the v8 types and is not in the pages read. Our "mode plus exceptions" state covers both and keeps expand all O(1).
- **Filtering.** TanStack filters from the parents down by default: an excluded parent drops its children. `filterFromLeafRows` filters from the leaves up. Our spec keeps every ancestor of a match and shows the path expanded without changing `expanded`. That is the leaf-up behavior, and the spec states it without a flag.
- **ARIA.** The [APG treegrid](https://www.w3.org/WAI/ARIA/apg/patterns/treegrid) uses `aria-level` (one-based), `aria-posinset`, `aria-setsize`, and `aria-expanded`. `aria-expanded` sits on the row when rows take focus and on the first cell when only cells take focus ([example](https://w3c.github.io/wai-website/ARIA/apg/patterns/treegrid/examples/treegrid-1/)). Right Arrow on a collapsed row expands it. The pages read did not list Left Arrow; check the APG page before the keyboard tests.
  Our spec puts the arrows on the tree column cell and sets `aria-expanded` on the cell. That matches the cell-focus variant.
- **Open points for the spec.**
  1. Name the focus model (cells only) in the accessibility section and cite the APG variant.
  2. Decide whether `getParentId` may return `undefined` for a root, as Strata Grid does, or only `null`.

## Variable row heights (W6-13)

- **API shape.** AG Grid: `getRowHeight` returns a positive number or `null`/`undefined` for the default, and `resetRowHeights()` re-runs it ([row height](https://www.ag-grid.com/react-data-grid/row-height.md)). MUI X: `getRowHeight`, `'auto'`, and `getEstimatedRowHeight` ([row height](https://mui.com/x/react-data-grid/row-height/)). Graphite Grid separates heights known ahead of time from `auto` ([docs](https://1771technologies.com/graphitegrid/documentation/row-height)).
  Our spec covers known heights only. Measured auto-height stays out, as in Graphite Grid.
- **Server modes.** AG Grid refuses variable height with the Viewport and Infinite row models. Our spec must say what a lazy hole and a server page do. It already gives a hole the root `rowHeight`; add a line for server paging and `sortMode="server"`.
- **Offsets.** Tutorials and crates agree: keep a prefix sum of heights and binary-search it to find the first visible row, which is O(log n) per scroll tick. A Fenwick tree makes a single height update O(log n), where a plain prefix array rebuilds in O(n) ([prefix sum and Fenwick tree guide](https://learn-infinity-one.vercel.app/courses/advanced-frontend-handbook/browser-architecture-and-rendering/prefix-sum-cache-and-fenwick-tree)). These are tutorials, not canonical references.
  Our spec uses the plain prefix with an O(n) rebuild on a view or height change, and budgets 3 ms at 100k rows. Keep it. A Fenwick tree is the upgrade path if a stream of height changes breaks that budget.
- **TanStack Virtual.** It takes `estimateSize(index)` and `measureElement`, and offsets come from cumulative sizes ([virtualizer API](https://tanstack.com/virtual/latest/docs/api/virtualizer.md)). A scroll adjustment reports an estimate versus actual difference. One report describes an infinite loop in the Vue adapter when the estimate and the measured size disagree. Known heights avoid that class of bug, because those rows are not measured. Rows for which `getRowHeight` returns `"auto"` are measured, so their anchor and resize-loop rules need a spec of their own.
- **Open points for the spec.**
  1. Add the server-paging line.
  2. Decide whether `getRowHeight` needs a `resetRowHeights()` twin. The spec's cache updates touched rows only; a consumer whose heights depend on outside state needs a manual refresh (`AGENTS.md`: every automatic behavior has a manual equivalent).

## Master-detail (W6-14)

- **API shape.** MUI X: `getDetailPanelHeight` returns a number or `"auto"`, default 500 px; the function must be referentially stable for its cache ([master detail](https://mui.com/x/react-data-grid/master-detail/)). AG Grid: 300 px fixed, `auto`, or dynamic; with `auto` the detail grid renders all its rows and does not virtualize ([detail height](https://www.ag-grid.com/react-data-grid/master-detail-height.md)).
  Our `detailHeight` is known per row, as in the MUI number form. Document the stable-reference rule for it.
- **Keys.** MUI toggles with Space on the toggle cell and Ctrl+Enter ([accessibility](https://v6.mui.com/x/react-data-grid/accessibility/)). Our `alt+Enter` is a different chord for the same action. Check it against the browser and OS reservations in `AGENTS.md` before release.
- **Focus.** The APG grid pattern says every cell is focusable or holds a focusable element, and the content decides where focus lands ([grid pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid)). The pages read give no preferred pattern for a detail panel. A Telerik thread shows the usual failure: arrow keys do not cross from the master grid into the detail ([forum](https://www.telerik.com/forums/how-to-navigate-a-detail-template-with-the-keyboard)). Our spec hands focus to the detail cell on open, ignores host events from inside the panel, and returns focus on Escape. That avoids the failure; test it with a form and a nested grid.
- **Open points for the spec.**
  1. Test focus hand-off with a nested grid inside the panel (a Drupal thread calls nested tables a known problem for the pattern).
  2. State that `"auto"` height stays out, and why (AG Grid's cost: no virtualization inside).

## Verdict

- The three specs already match the strong parts of MUI X and AG Grid. No spec needs a redesign.
- Smallest list of spec edits: server paging in W6-13, the focus model name in W6-12, the referential-stability note in W6-14, and a manual refresh for heights.
- Build order stays W6-12, W6-13, W6-14 (the detail needs the expanded state and the heights).
- Not covered: Glide Data Grid, Handsontable, and the Left Arrow rule of the APG treegrid. Read the APG page directly before writing the keyboard tests.
