# Changelog

All notable changes to gridcn are documented here. Since gridcn ships through the shadcn registry
rather than npm, there is no package semver — this file, plus each item's stable file layout, is
the upgrade story. Re-run `npx shadcn add @gridcn/<item>` to pick up changes; the CLI skips identical files and
asks before overwriting a file that differs.

The format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 2.5.2 - 2026-12-26

- Fixed popups that ran past the edge of a low window, so their last rows and buttons were out of reach: the filter menu, its value list, the header filter, the sort list, the comments popover, and the date, date-time, lookup, and multi-select editors. The popup ends at the window edge and its list, thread, or calendar scrolls with an edge fade. In the filter, sort, date, lookup, and multi-select popups the input and the buttons around the list stay in view.
- Fixed the keyboard in the scrolled part of a popup: the active option of the `lookup` editor, a sort row moved with the arrow keys, and the calendar day that Shift+Tab reaches scroll into view.

## 2.5.1 - 2026-12-25

- Fixed a decimal with a very small fraction, such as `2.000000000000000000001`, in a `decimal` column without `scale`: the query layer answered the number `2` in rows, group keys, and aggregates. A grouped grid then threw, because the key `2` came twice. The value comes as its text. (#149)
- Fixed the query layer on SQLite for a decimal in a TEXT column: a group of a whole number opened with no rows, and `equals`, `notEquals`, and the set filters missed values such as `2` or `0.00001`. (#149)
- Fixed a bulk write on SQLite that took a row the user had excluded: with a decimal primary key stored as a text such as `2.0` or `2.50`, `excludedIds` did not match the row. (#149)

## 2.5.0 - 2026-12-25

- Added tree rows to the query layer. Set `parentKey: true` on the parent id column of the column map, and `fetchRows` of the Drizzle, Kysely, Prisma, and Supabase adapters answers the `tree` requests of `useDataGridServerRows`. Each row carries `childCount` for `hasChildren`. A filter or a search keeps the parents of a match at every level. Without `parentKey`, a `tree` request stays `unsupported`. (#109)
- The Prisma adapter answers a filter or a search on a tree with `unsupported`. The Supabase adapter needs `rpc` for a tree: run `grid-query.sql` again after the update.
- Added to `data-grid-server-query-sdk`: the `treeFilter` capability, the `kept` test, `TreePlan`, `RowsPlan.tree`, and an optional `table` in `SqlAlgebra`. An adapter of your own answers trees without a filter as soon as it answers groups.
- Changed the message of the `unsupported` error for a `tree` request: it names `parentKey`.
- Fixed endless requests of a server tree in `useDataGridServerRows`: when a filter, a search, or an empty table left no top-level row, the grid asked again without a pause and kept the old rows on screen.
- Fixed `selection` of the Drizzle and Kysely adapters on PostgreSQL for a `real` or `char(n)` primary key: selected ids matched no row.

## 2.4.1 - 2026-12-25

- Fixed the custom headers of `data-grid-custom-headers-demo` and `data-grid-playground-demo`: in a narrow column the text ends with an ellipsis, as a string header does. It wrapped and left the header row.
- Fixed the double frame in five demos whose grid sits in a box with its own border, such as `data-grid-date-picker-demo`.
- Fixed double lines in the grid. One line shows between the last column and an end-pinned column, between the last row and the bottom pinned rows, and where the last column, row, or band meets the grid frame. A grid whose `className` removes the frame shows no line at that edge, and a border from `cellClassName` does not show there either.
- Changed the line above the bottom band of a plugin with `rowBands.bottom`: the band draws it. If your `render` draws no line, give each row of the band a top border. The pinned rows add-on does this.
- Fixed blurred lines at a fractional display scale such as 125% or 150%: a scroll to the end, a scaled scroll range, and rows of odd heights put the lines between two device pixels.

## 2.4.0 - 2026-12-25

- Added a growing sheet: `spareRow="grow"` and `spareColumn="grow"` show blank rows and columns around the data, and more follow as the user scrolls or moves the cursor. A write into a blank cell creates every row and column up to it as one change and one undo step. A paste past the edge and a fill down do the same. A number shows a fixed count. (#114)
- A drag of the fill handle to the right over blank columns creates the columns it covers and fills them, as one change and one undo.
- Added `enablePasteNewColumns`: with `false`, a paste past the last column is cut also while blank columns show.
- Changed Tab in a grid with `spareColumn`: it moves the cell. Escape, then Tab leaves the grid. Other grids keep their Tab.
- Added to `data-grid-sdk`: `blankRowsOf`, `blankColumnsOf`, `addBlankColumnsOf`, `applyCellUpdatesInPlace`, `BLANK_COLUMN_WIDTH`, `useDataGridLayoutGeometry`, `History.top`, and an optional `end` for `applyInlineScrollDelta`. An inserted column in `onColumnAction` carries `grown: true` when a write past the last column asked for it.
- **Breaking:** `ColumnInsertAt` requires `count`, the number of columns to add. Code that builds the object by hand, such as a test, needs the field. An `insert` that ignores it still works: the grid calls it again for the missing columns. <!-- row: column-insert-count -->
- Fixed a row that vanished while its save was pending: with `useDataGridServerRows({ mode: "scroll" })` and a `totalRowCount`, a reload dropped a new last row until the save settled. Two rows typed one after the other could reach the server with the same `index`, and so in reverse order.
- Fixed a lost edit in a new last row of `useDataGridServerRows({ mode: "scroll" })` with a `totalRowCount`: an edit made while the row was still saving disappeared when an older answer arrived, and the next save sent the row without it.
- Fixed Delete and the row shortcuts after Ctrl+A or a row selection while the cursor is on the spare row: they did nothing.
- Fixed the pinned rows of a grid with row markers: the number or checkbox of the row below no longer shows through.
- Fixed Tab after typing into the spare row: the focus came back to the new row instead of leaving the grid.
- Fixed an open edit on the spare row that closed, and lost its text, when a push, `insertRows`, or `deleteRows` changed the rows.
- Fixed the spare row of `useDataGridServerRows` in page mode: it showed before the first answer, and under the rows of the page before while the last page loaded. A row typed there landed at the wrong place.
- Added a development warning of `validateChange` on the server for a cell whose column the column map does not hold. The value is skipped as before.

## 2.3.5 - 2026-12-24

- **Breaking:** `getRowId` is required for a row type without a string or number `id` field, also for an optional one such as `id?: string`. This covers `DataGrid`, `DataGridProvider`, `useDataGridStoreProps`, `useDataGridState`, `useDataGridServerRows` in both modes, and `applyChange`. Before, such a grid compiled and threw at the first read of a row id. Pass `getRowId`, or make `id` required in the row type. A wrapper that passes on `DataGridProps<TRow>` needs `TRow extends { id: string | number }`, or `DataGridProps<TRow> & RowIdProps<TRow>` as its props. <!-- row: required-get-row-id -->
- **Breaking:** `getRowId` in the result of `useDataGridState` is always a function. Without the option, it is the default that reads the `id` field. Code that builds a `UseDataGridStateResult` by hand, such as a test, needs a `getRowId`. Code that spreads the result into a grid needs no change. <!-- row: state-result-get-row-id -->
- Added the type `RowIdProps<TRow>`: `getRowId`, or rows with an `id`. Add it to the props of a wrapper whose row type can lack an `id`. `UseDataGridServerRowsIdOptions<TRow>` does the same for the options of `useDataGridServerRows`.
- Raised `papaparse` in `data-grid-io` to `^5.7.1`. Older versions parse a crafted quoted CSV file in quadratic time (GHSA-2m3w-6mh6-8j3w). In an app that has the add-on, run `npm install papaparse@^5.7.1`.
- Made row changes on a grid sorted by a text column faster. The grid keeps the sort keys of the rows that a write leaves alone. With 100,000 distinct names, an insert fell from about 110 ms to 7 ms, and a delete from 108 ms to 8 ms. The order does not change. As before, a write must replace the row object: a row that the app changes in place now keeps its old place until the app passes new `data`.
- Made a paste, a fill, a delete, and `updateCells` faster on wide grids: the grid copies a row once per batch, not once per cell. A paste of 200 rows by 100 columns fell from 64 ms to 8 ms, and one of 40 by 500 from 1 s to 17 ms. Undo, redo, and a rollback do the same.
- Made a copy of 100,000 cells about 3.7 times faster (62 ms down to 17 ms), and the paste of a large range that was copied from the grid about 1.4 times.
- Made a rejected save faster when a newer paste covers the same cells: 145 ms down to 7 ms for 1,000 rows by 10 columns.
- Made an append through `commitChange` or `applyChange` about 9 times faster, for example 19 ms down to 2 ms for one row at 100,000 rows. A change with only inserts reads no row id.
- Made a live tick on a grouped grid with aggregates about 3.6 times faster at 100,000 rows. The aggregate values do not change, to the last digit.
- Made the quick search and Find faster for words that no number can contain, for example 49 ms down to 27 ms per keystroke at 100,000 rows. The matches do not change.
- Made the `dateTime` column faster at 100,000 rows: a sort fell from about 2.4 s to 0.35 s, and the header filter list in a named time zone from about 0.9 s to 0.15 s.
- Made the status bar stats faster for two or more ranges (27 ms down to 4 ms for 200,000 cells) and for a selection move beside checked tree rows.
- Made a keystroke in the search box of the header filter faster in a project without the React Compiler: 71 ms down to 37 ms in Chromium at 100,000 values.
- Made a replace in the selection read only the selected rows, and made the presence overlay render only the highlight that moved.
- Made `useDataGridServerRows` faster with many loaded rows or groups: a repeated layout of 10,000 groups, the arrival of a block in a long group or tree list, and row inserts and deletes in scroll mode. `data-grid-server-query` writes the rows of an answer 2 to 3 times faster.

## 2.3.4 - 2026-12-19

- Fixed the select triggers of the filter menu, the sort list, and the page size select. They stay 32px high, like the inputs and buttons beside them, with a select primitive whose default size sets another height, such as the 36px of the new-york-v4 style. This covers the column, operator, join, checkbox value, choice value, and direction selects. (#140)

## 2.3.3 - 2026-12-19

- Added `classNames` to `DataGridFilterMenu` (`columnTrigger`, `operatorTrigger`, `valueInput`, `joinLabel`) and to `DataGridSortList` (`columnTrigger`, `directionTrigger`). The column select is at least 8rem wide in both, and 7rem inside a filter group. In the filter menu it fits the widest column the picker offers, up to 14rem. The operator and direction selects are at least 6rem wide. In the filter menu these widths apply from the `sm` breakpoint (640px); below it they wrap to fit a narrow screen. Pass `classNames`, such as `columnTrigger: "sm:min-w-0"`, to change a width. (#136)
- Added `selectable: false` to `ColumnDef` for an action column. Its cells never take the cursor: a press runs the button inside and keeps the active cell, and the arrow keys, Home, End, and Ctrl+Arrow skip the column. Ranges, select all, column selection, copy, cut, paste, Delete, fill, quick search, find and replace, the status bar, and the cell menu leave it out. Escape in a button returns the focus to the active cell. (#138)
- Changed the actions demo to use `selectable: false` on its actions column. (#138)
- **Breaking:** A click on the spare row, or on its "+" button, adds one empty row at the end through `createRow` with `ctx.source: "spare"`. One undo step removes it, and the cursor goes to the first editable cell of the new row. Enter, Space, and F2 on the active spare row do the same. On a writable checkbox cell, these keys add the row with the box checked; a double-click no longer checks it. The active spare row shows one ring around the whole row. In server mode, each click sends an insert to `onSave`. (#137) <!-- row: spare-row-click-adds -->
- **Breaking:** The default `labels.spareRow.placeholder` is "Add row" ("Zeile hinzufügen" in the German pack). It also names the "+" button. (#137) <!-- row: spare-row-placeholder -->

## 2.3.2 - 2026-12-18

- Added `reason` to a `cancel` of `onEditEnd`, of type `GridEditCancelReason`: `escape`, `error`, `api`, `replaced`, `readonly`, `unmount`, `empty`, `row-gone`, `column-gone`, or `out-of-view`. On `row-gone`, the event also carries the editor's `draft`, so an app can offer to restore the text when another user deleted the row. An editor that throws while it renders now ends the edit with `error`. (#122)
- **Breaking:** `GridEditEndEvent` is a union: `{ result: "commit" }`, or `{ result: "cancel", reason, draft? }`. Code that builds a cancel event by hand, such as a test, needs a `reason`. Code that reads the event needs no change. <!-- row: edit-end-reason -->
- Added `row` and `dataRowIndex` to the context of `renderMarker`: the row object and its index in `data`. A sort or a filter keeps `dataRowIndex`, so a marker can show a stable row number. `MarkerCellRenderer` takes the row type: `MarkerCellRenderer<Row>`. (#123)
- **Breaking:** `MarkerCellRenderCtx` requires `row` and `dataRowIndex`. Code that builds the context by hand, such as a test, needs both fields. Code that reads it needs no change. <!-- row: marker-ctx-row -->
- Added `history.reset(rows, { keepHistory })` to the result of `useDataGridState`. It replaces the rows, records no undo entry, and clears both undo stacks, or keeps them with `keepHistory: true`, for example after the app's own save. An undo whose rows are gone then applies nothing and reports `"rows-gone"` to `onSkip`. (#132)
- Added `truncated` to the answer of `fetchFilterValues`. For a cut list, the header filter and the `isAnyOf` input show "Showing the first <count> values. Type to narrow the list.", also when the grid cuts the list at 1,000 values. The context of `fetchFilterValues` carries `searchText`, `searchMode`, `searchByWord`, and `filterJoin`, and `filterValues` of the query layer applies them and answers `truncated`. (#133)
- **Breaking:** `labels.toolbar.headerFilterCapped` is a function `(count) => string`. A labels object that sets it to a string no longer compiles. <!-- row: header-filter-capped-label -->
- **Breaking:** `FetchFilterValuesContext` requires `searchText`, `searchMode`, and `filterJoin`, and takes an optional `searchByWord`. Code that calls a `fetchFilterValues` function with a context it builds, such as a test, needs the three fields. <!-- row: fetch-filter-values-context -->
- **Breaking:** the default filter operators fit the column type. Number and date columns no longer offer `contains`, `notContains`, `startsWith`, or `endsWith`. Select columns offer `equals`, `notEquals`, `empty`, `notEmpty`, `isAnyOf`, and `isNoneOf`. Checkbox columns offer `equals`, `notEquals`, `empty`, and `notEmpty`. A saved filter with a dropped operator still matches, and the filter menu still lists its operator. `isBetween` with only a lower bound acts as `gte`, and with only an upper bound as `lte`. To get the old list, set `filter.operators` on the column. (#129) <!-- row: operators-by-type -->
- Added `groupChangeByRow(change)` and `saveByRow(saveRow, { concurrency })`. `groupChangeByRow` returns one entry per row of a change. `saveByRow` builds an `onSave` that saves one row per request, runs at most 4 row saves at once by default, and keeps the saves of one row in order, also across changes. A failed row save refuses its row. Once the grid aborts the save, a waiting or running row save refuses its row and frees its slot, and the next save of that row waits until the aborted request settles. More than 10,000 refusals in one change refuse all of it with a `RangeError`. A move goes in its own row request. (#130)
- The row drag handle shows disabled while `readOnly`, a sort, a filter, groups, a tree, or server groups block a move. It carries `aria-disabled`, a muted look, and the reason as its tooltip. Without `onRowActionSkipped`, the live region reads why a key or a call moved no row. `reorderHandleProps` passes `aria-disabled` and `title` to a `renderMarker` handle. (#131)
- **Breaking:** a drag of a row while `readOnly`, a sort, a filter, groups, a tree, or server groups block a move no longer starts, so it calls no `onRowActionSkipped`. A key or a call still does. A disabled handle lets a touch swipe scroll the grid. <!-- row: move-handle-disabled -->
- **Breaking:** added `moveBlockedViewOrdered`, `moveBlockedServerGroups`, `moveBlockedUnloadedRows`, and `moveBlockedReadOnly` to `labels.markers` as required members of `DataGridLabels`, so a complete object of that type needs them. The partial object of the `labels` prop needs no change. <!-- row: move-blocked-labels -->
- Added `selectableFilter` on the provider. With it, the header checkbox and `selectAllMatching` select all matching rows on a grid with `isRowSelectable`. The `allMatching` value carries the filter, and `query.selection` of the query layer applies it with AND. The server must still check its own rules: the filter only narrows the selection. With `selectableFilter`, the `count` of the selection is `null`. The default selection body cap rises to about 8.4 MiB. Update `data-grid-server-query` together with the grid, because an older query layer ignores the filter. (#124)
- Added `fix` to `QueryError`: the fix text that its message ends with. An error inside a selection keeps it. (#124)
- Added the `data-grid-labels-de` item: `deDataGridLabels(locale)` returns every label of the grid and its add-ons in German, with numbers in a German format. (#127)
- Fixed `DataGridContextMenu` in a flex column: its wrapper element, in every layout, is a flex column that fills its parent (`flex min-h-0 flex-1 flex-col`, merged with `className`), so a root with `min-h-0 flex-1` keeps a bounded height. (#125)
- The upgrade guide explains that `shadcn add` writes each item's tested version range into `package.json`, also over a higher range, and how to restore your ranges. `@types/papaparse` stays in `devDependencies`. (#126)
- The registry payloads use LF line endings.
- The gzip budget of `data-grid.tsx` rises to the measured 188655 B.

## 2.3.1 - 2026-12-17

- Fixed the spare row: the "New row: type or paste" text left a gap at the top and the bottom of the row, so the column lines it runs over showed through. The spare row now draws no column lines, only the line under the row and the edge of a pinned column.
- Added a line at the end edge of the `renderHeaderEnd` track, down the data rows. Under the track, the spare row draws its bottom line and the same end edge, so the corner is closed.
- The spreadsheet demo has two switches, "Add row" and "Add column", that turn the spare row and the "+" after the last header on and off.

## 2.3.0 - 2026-12-17

- Added `spareRow`, an empty row after the last row. A click or tap on its "+" in the row marker puts the cursor on the first editable cell. Typing into it calls `createRow` with `ctx.source: "spare"` and writes the new row and the typed value as one change with one `insert` in `ops`, so one undo step removes it. A new spare row then follows. Escape, or an empty or unchanged value, adds no row. While an async `createRow` runs, the grid keeps the typed text and Enter does nothing. The row stays visible at the bottom of the viewport while the rows fill it. `spareRow: "inline"` and a scroll source (`totalRowCount`) draw it after the last row only. Read-only grids, a grid without `createRow`, groups, trees, pivots, select all matching, and every page but the last draw no spare row. With client pages and no sort or filter, a typed row and a paste into the spare row of a full last page open the next page and call `onPageChange`, and the cursor goes there. A fill, or a commit by a click on a data row, keeps the page. Client pages sort and filter a new row at once. `aria-rowcount` counts the spare row, and `onActiveCellChange` reports `rowId: ""` on it. Without `createRow`, a development warning names the missing prop.
- Added `renderHeaderEnd` and `headerEndWidth` (default 36) to `DataGridRoot`: one track after the last column for content such as an "Add column" button. The render function gets `addColumn` when `columnActions.insert` is set and the grid is not `readOnly`, and `label` from `labels.headerEnd.addColumn` ("Add column"). The track is not a column: body rows leave it empty, `aria-colcount` does not count it, and flex columns share the width without it. Shift+Tab from the first cell reaches its button.
- Added paste and fill into the spare row. A paste there adds the rows it needs through `createRow` with `ctx.source: "paste"`, also when `enablePasteNewRows` is off and under a sort or filter. Once the last row is in view, a fill drag of `data-grid-fill` reaches the spare row and adds one row with `ctx.source: "fill"`. The new rows and their values are one change, and without client pages the rows stay last until the next sort or filter change.
- Added checkbox cells to the spare row. Space or a double-click on a checkbox cell of the spare row creates the row with the box checked, as one change with one `insert` in `ops`.
- Added the spare row to `useDataGridServerRows`. In page mode it shows on the last page only. In scroll mode it shows inline once the last row of the result is loaded. Its insert reaches `onSave`, and a refused insert removes the row while the spare row stays. The reload after the insert keeps the spare row and the cursor on it. In page mode, an insert on a full last page moves the spare row to the next page, and the cursor goes to the last row of the current page.
- Added `spareRowOf` and `createSpareRowsOf` to `data-grid-sdk`, for add-ons that write into the spare row.
- **Breaking:** added the label groups `spareRow` (`placeholder`, `rowName`), `headerEnd` (`addColumn`), and `columnActions` (`insertBefore`, `insertAfter`, `rename`, `renameInput`, `delete`, `select`, `failed`) as required members of `DataGridLabels`, so a complete object of that type needs them. The partial object of the `labels` prop needs no change. <!-- row: spreadsheet-labels -->
- **Breaking:** added the `createRow` sources `"spare"` and `"fill"` to `ctx.source`, for rows that typing or a fill into the spare row adds. A `createRow` that types `ctx.source` as `"insert" | "paste"` no longer compiles: add the two values, or take the type from the `createRow` prop. <!-- row: create-row-source -->
- Added `columnActions` with the callbacks `insert`, `rename`, `remove`, and `move`. The app keeps the columns, and the grid calls the callback for each column change. Each callback gets a last `ctx` with an abort `signal`. A failed or rejected callback reports a `column-action-failed` error to `onError`. The grid refuses a second `insert` while an async `insert` runs. `at.side` is `"left"` toward the start, also in RTL.
- **Breaking:** added `"columnAction"` and `"onBeforeDeleteColumns"` to `GateName`, so `gateTimeoutMs`, `onGateAborted`, and `useDataGridGatePending` use them. A `Record<GateName, …>` or an exhaustive `switch` over `GateName` needs both. <!-- row: gate-name-columns -->
- Added the header menu items `column-insert-left`, `column-insert-right`, `column-rename`, and `column-delete`. Each item shows when its `columnActions` callback is set, and is off on a read-only grid. The insert items read "Insert column before" and "Insert column after". `column-delete` removes all selected columns when the clicked column is one of them, and `labels.columnActions.delete` receives their count.
- **Breaking:** added the header menu item `column-select` ("Select column") and the separator `sep-column` after the column items. The item shows on every grid with column selection on, so the header menus of existing grids get one more item. To remove it, filter it out with `getHeaderMenuItems`, and without `columnActions` also filter out `sep-column`. `labels.columnActions.select` on the provider translates it, and the `labels` prop of `DataGridContextMenu` does not. <!-- row: header-menu-select-column -->
- Added inline column rename: with `columnActions.rename`, a double click on a header title opens a text box. The box starts with `headerText`, else the header text, else the column id. Enter or a blur renames, and Escape cancels. The header shows its default content with the box, also with `renderHeaderCell`. A single click on the title sorts after the double-click wait of 300 ms.
- Added `onBeforeDeleteColumns`, a gate before `columnActions.remove`. Return `false`, or a promise of `false`, to keep the columns.
- Added column actions to `useDataGridHistory`: each insert, rename, remove, and move is one undo step, and undo and redo call the same `columnActions` callbacks. The move of a column group calls `move` once per column, one undo step each. Undo of a remove and redo of an insert call `insert` with `at.column`: insert that definition with its id. Undo of a remove then writes the removed cell values of the loaded rows back. For several columns, it calls `insert` once per column and waits up to 5 seconds for each column but the last to show. If one of these does not show, the undo step stays and can run again. Without the inverse callback, undo drops the entry. Undo and redo skip `onBeforeDeleteColumns`.
- Added the plugin member `onColumnAction(record, ctx)` with the `ColumnActionRecord` type, `replayColumnAction` to `data-grid-sdk`, and `entryOf` to `History`.
- With `columnActions.move`, a header drag, the move items of the header menu, and Shift+Alt+Arrow call `move` and do not change `columnOrder`. `toIndex` is an index in `columns`, with pinned and hidden columns. With `columnActions` set, a column that leaves `columns` also leaves the sort, the filters, and the hidden columns, and a new column shows at its place in `columns`.
- Added `actions.startColumnRename(columnId)`: it scrolls to a column and opens the inline rename of its title. Call it inside `columnActions.insert` to name a new column at once. For a column that `columns` does not hold yet, it waits up to 5 seconds. It does nothing without `columnActions.rename`, on a read-only grid, under a pivot, and for a hidden column.
- Added `onEditStart(cell)`, the pair of `onEditEnd`. It fires after an editor opened, also on the spare row, and exactly one `onEditEnd` follows. A checkbox toggle fires both after its write. With `onEditStart` set, an unmount of the grid ends an open edit with `onEditEnd` and `result: "cancel"`.
- Added `alwaysShowHeaderMenu` to `DataGridRoot`: the triggers of `renderHeaderMenu` show at all times, not only on hover, focus, or a touch device. Default `false`.
- **Breaking:** fixed a selected range that collapsed onto the active cell when other rows changed, such as a row that another user added above it. The range moves with its rows now, also under a sort or a filter that keeps them together. A row that leaves the view leaves the range. If the active cell was on that row, it goes to the nearest row of the range. When another row lands between the rows of the range, it still collapses onto the active cell. The grid never adds a row to the range. An edit, `updateCells`, a `commitChange` of updates only, and a group that opens or closes keep the range on its rows too. A `commitChange` that inserts, deletes, or moves rows, the row operations, and a push delete set the range as before. <!-- row: range-follows-rows -->
- Fixed a range drag and a fill drag over columns pinned to the end when the columns are narrower than the viewport: the drag took the wrong column, often the last one. It takes the column under the pointer now.
- Fixed a fill that waits for an async `processFill` while its rows or columns change places: the fill could write to the cells that took their place. The grid drops it now.
- **Breaking:** changed the default of `enableRowDelete` to `false`. The Delete rows key (Ctrl/Cmd+Shift+Backspace) and the Delete rows menu item were on for every writable grid, also when `onSave` ignored `delete` operations, so a row could leave the grid and stay on the server. Set `enableRowDelete` on each grid whose save code handles `delete`. Without it, the key reports `"disabled"` to `onRowActionSkipped`. `deleteRows` and `deleteRowsAt` work without it. <!-- row: row-delete-opt-in -->
- Fixed the cell menu of a grid without row items: it ended in a separator line.
- Fixed imports after an install from the GitHub path: six add-on files pointed to `@/components/blocks/…`, a folder that does not exist in your project. `@gridcn` installs had the correct paths.

## 2.2.0 - 2026-12-16

- Fixed drag reorder in the sort list: as in the filter menu, the other rows stay in place during a drag, and a line shows where the row lands. No row goes blank or changes its values on drop. The sort changes once, on drop.
- Added `DropLine` and `dropEdgeAt` (with the `DropEdge` and `DropLineProps` types) to `data-grid-sdk`: the drop line of the header, the rows, the sort list, and the filter menu, for a plugin with its own drag list.
- **Breaking:** one drop line for column reorder, row reorder, the sort list, and the filter menu. The column and row line keeps its 2.1 look and place, pixel for pixel, except after the last column or row, where it now stays inside the grid, and at the ends of the lists it stays inside the list. `[data-grid-drop-indicator]` now marks the line inside an unmarked anchor, with `data-edge` set to `"before"` or `"after"`, and the sort list and the filter menu mark their line with it too. The filter menu line was 4px, rounded, with a 2px ring, and faded in; it is the same 2px `bg-primary` line now. Update tests that read the indicator's own grid placement or count it across a page. <!-- row: drop-line-look -->
- Added `filterSpecKey` to `data-grid-sdk`: a key that compares two filter trees by content, without the `filterId`s and the marks the grid sets. The server hook compares the grid's filters with the spec through it, so a blank custom filter on a `matchCase` column reaches `fetchRows`.
- Added `requiresValue` to `CustomFilterOperator`. A custom filter without a value now does nothing until it gets one, as a built-in filter does. The client view, the filter button badge, the column filter icon, the page reset, `fetchRows`, `parseServerSpec` and the query layer leave it out. `requiresValue: false` keeps such a filter active, and `input: "none"` implies it. The grid marks such a filter with `requiresValue: false` in `filterState` and in the server spec. A custom filter with no `value` at all waits too, and `parseServerSpec` marks the filter of an `input: "none"` operator with `requiresValue: false`. `createFilterMatcher` and `createFilterTreeMatcher` see only the mark: give them a no-value filter with `requiresValue: false`, or it matches every row.
- Added the `isRowSelectable(row, rowId)` grid prop: a row that returns `false` stays visible with a disabled checkbox, and no click, key, Shift span, marker drag, header checkbox, tree check, or select all checks it. The header checkbox reads checked when every selectable row is checked. A check that the host sets through `checkedRowIds`, `selection`, or `setCheckedRowIds` stays as given, and a user action never adds another unselectable row. On a grid with `totalRowCount`, select all checks the loaded rows. On a flat grid whose result outruns the shown rows (another page, closed groups, or `totalRowCount`), `selectAllMatching()` returns the reason `"disabled"` under `checkedRowsLifetime="across-filters"`, else `"needs-across-filters"`. A server tree returns `"disabled"`, and a client tree checks only its selectable rows. `MarkerCellRenderCtx` has a new `isSelectable` flag.
- Added the `enableMultiRowSelection` grid prop: `false` lets one row hold the check. Checking a row unchecks the previous one, also a check that a filter hides. A Shift click, a marker drag, and a Ctrl or Cmd click check only the row they end on. The header checkbox is gone, and select all and `selectAllMatching()` do nothing. Default `true`.
- **Breaking:** a `data` prop that is `undefined` at mount and defined later, such as `data={query.data}`, makes the grid controlled, and the grid shows those rows. It ignored them before. A `defaultData` seed or an own write before that keeps the grid uncontrolled. To keep the old rows, pass `defaultData` instead of `data`. <!-- row: late-data-adopted -->
- **Breaking:** the quick search splits its text into words at spaces, tabs, and line breaks. A row matches when every word matches some cell. A phrase in quotes stays one word without its quotes; `"…"`, `“…”`, `”…”`, `„…“`, `«…»`, and `「…」` work. `wholeCell` compares each word with a whole cell. The search uses the first 32 different words. `setSearchText` cuts the text at 500 characters, and the toolbar field and the Find field take at most 500 characters, where Find took 1,000. The highlight marks the cells of every word, and next and previous step through them, with the same cap of 1,000 matches. `setSearchText(text, { byWord: false })` matches the whole text as one word, as before, for that call. `DataGridSearch` has a `byWord` prop for the same choice; with `byWord={false}` it also searches a seeded, URL-restored, or saved-view text as one phrase. The find and replace panel passes `byWord: false`, and it searches the text again as one phrase when it opens after a search by word, so it counts the cells that Replace changes. Closing the panel returns the search to the mode it had before. The query layer and its adapters split the text by the same rule, and every word must match some `searchable` column; in 2.1 they matched the whole text as one substring. A search of one phrase, such as the find and replace panel runs, sends `spec.searchByWord: false`, and the layer then matches the whole text. The SDK exports `searchWords` for your own server, and the server-side demo follows the rule and the filter join. Quote the text to keep a literal phrase. <!-- row: quick-search-words -->
- **Breaking:** a filter whose built-in operator needs a value does nothing until it has one: `""`, an empty list, or a range with two empty bounds. A custom operator waits for its value in the same way, also when the filter has no `value`, unless it sets `requiresValue: false` or `input: "none"`. `createFilterMatcher` and `createFilterTreeMatcher` read the `requiresValue: false` mark of the filter instead. A new filter row no longer empties the grid for "does not contain", "greater than" or "is any of". `equals ""` no longer finds the empty cells, and `notEquals ""` no longer hides them: use `empty` and `notEmpty`. The client view, `createFilterMatcher`, `createFilterTreeMatcher`, the query layer and `parseServerSpec` leave such a filter out, also inside an `or` or `not` group. The filter button badge, the column filter icon, the page reset of the client and the server pager, `serverSpecKey` and the open tree parents count only filters with a value, so a new filter row fetches nothing. The filter menu keeps the row, but the spec of `fetchRows`, `fetchAggregates`, a server selection and `serverSpecOf`, and the `filters` of `fetchFilterValues`, leave it out. A text value of only accent marks (U+0300 to U+036F) counts as blank too, as it folds to nothing under `ignoreDiacritics`. `hasBlankOperand` and `hasActiveFilters` stay in `data-grid-sdk`. <!-- row: blank-filter-ignored -->
- **Breaking:** a sort change on a client-paged grid goes back to page 1 and calls `onPageChange(1)`, as a filter change and the server pager do. It kept the page, so the rows on screen were rows the user had not seen. A sort from a controlled `sortState` resets the page when the prop arrives. A sort, filter, search, grouping or pivot that the URL state or a saved view restores while the grid mounts keeps the page, so a link with `page=3` opens on page 3. A controlled `sortState`, `filterState`, or `groupBy` still goes back to page 1 when the restored prop arrives. <!-- row: sort-resets-page -->
- **Breaking:** `parseQuery` answers `invalid-value` for a built-in filter value that is not text, as `parseServerSpec` does. A number, boolean, or object value, a list or range that is not an array, and a list or range entry that is not text are refused at their path. Before, the layer dropped the filter or the entry, so a bulk action over `allMatching` could reach every row of its `rowScope`. Send filter values as text, as the grid does. <!-- row: query-wrong-typed-value -->
- **Breaking:** `matchKeymap` of `data-grid-sdk` returns `keyof Keymap | null`: a `GridAction` or the name of a custom command. Its `include` callback takes the same type. A custom command bound without a `GridActions` merge came back typed as a `GridAction`, so a comparison with its name did not compile. `ctx.action` of `onCellKeyDown` has the same type. A `switch` over the result needs a `default` branch. Type an `include` callback as `(action: keyof Keymap) => boolean`. <!-- row: match-keymap-custom-action -->
- **Breaking:** the error bar is a row of the grid: its `role="alert"` (`[data-grid-error-state]`) sits in a `gridcell` that spans every column, in a `row` after the header and pinned-top rows. A grid owns only rows, so axe reported `aria-required-children` for the bare alert. Over loaded rows, the bar painted over the first row and took its clicks. It takes space of its own with a solid background: at least one row high, and as tall as its content. The data rows move down by that height, and a scrolled grid keeps its rows in place. While the bar shows, `aria-rowcount` counts its row, and each data row and pinned-bottom row has an `aria-rowindex` one higher. A test that reads these values or counts `row` elements during an error changes. While the bar shows, the `pinnedTopCount` of `useDataGridRootContext` counts its row. Over rows, `pinnedTopHeight` also counts its height, so `headerHeight + pinnedTopHeight` stays the top of data row 0. <!-- row: error-bar-row -->
- **Breaking:** a custom `errorState` gets only the place of the error bar: over rows, a bar at least one row high that grows with its content, and the whole body without rows. The tint, the border, the padding and the text color of the built-in bar no longer apply to it, so the prop replaces the whole built-in error state. <!-- row: error-state-look -->
- Added the `enableMultiSort` grid prop, default `true`. With `false`, Shift+click and the `addSort` key replace the sort, `defaultSortState`, `setSortState`, and a URL or saved-view restore keep the first sort, and the sort list hides "Add sort" once a sort exists, with focus on the new sort row. A controlled `sortState`, and sorts applied before the prop turns `false`, stay until removed.
- Added the `searchable` column option: `searchable: false` keeps a column out of the client quick search, its highlight, and find and replace. The column still shows and filters. A server grid follows the server's column map.
- Added `maxSearchWords` to the query layer `limits`: the most different words of one quick search, default 32. A server can lower it for a wide table, where each word tests every searchable column.
- Added the `tooltipWhenTruncated` root prop: a cell or a header that cuts its text off shows the full text as a native tooltip on hover. Default `false`. Delegated root handlers do the work, so cells get no listener.
- Added the `enableVirtualization` root prop, default `true`. With `false` the grid mounts every row and column, so the browser's find in page and a full-page capture reach them all. Above 1,000 rows it warns in development.
- Added the `ignoreDiacritics` grid prop: the text operators of the client column filters, the quick search, and find and replace ignore accent marks, so `"jose"` finds `"José"`. It removes the marks U+0300 to U+036F after Unicode decomposition, so `é` reads `e` and `й` reads `и`. Other marks stay, such as Hebrew and Arabic points and kana voicing marks. Letters such as `ł`, `ø` and `ß` stay too. Default `false`. The set operators keep accents, as the header filter lists each spelling. A server filter or search compares as your server does. The SDK exports `stripDiacritics`.
- Added `sortingOrder` to `ColumnDef`: the directions a header click cycles through, such as `["desc", "asc", null]` for newest first or `["asc", "desc"]` without the unsorted step. Set it for every column through `defaultColumn`. The default `["asc", "desc", null]` keeps the cycle as it was. A click moves to the entry after the current one, and an unsorted column counts as `null`, so `[null, "asc", "desc"]` sorts ascending first. A server-sorted grid gets the same sort state.
- Added a visible cue to a server tree parent whose children failed to load: its toggle shows an alert icon in place of the arrow, with `labels.grouping.retryLoad` as its tooltip. A press on the toggle, or Enter or Space, still asks again. ArrowLeft and the cell menu's close item close an open failed parent.
- Fixed a flash of the empty state on the first load of a `data` and `loading` pair, such as the page of `useDataGridServerRows`: `loading` turned false one commit before the grid held the rows. The grid stays loading until it holds the rows of the `data` prop, also when `data` was undefined at mount.
- Fixed <kbd>Escape</kbd> during a column header drag: it cancels the drag, as it does for a column resize and a row drag. Before, the drop line stayed and the release moved the column.
- Fixed a drop in `DataGridSortList` under a controlled `sortState`, such as a `useDataGridServerRows` grid: the list showed the old order for a frame, so the dropped row jumped back and then to its new slot. The new order now lands in the same frame.
- Fixed a long view name in the views menu: the list row and the toolbar button cut it with an ellipsis and gave no way to read it. Both now carry a `title` with the full name.
- Fixed the focus ring of a detail row that Mod+Enter opened in Firefox: Firefox did not always count that focus as a keyboard focus and drew no ring.
- Fixed the focus after a press on a button or link outside the grid during an edit in Safari: Safari does not focus a pressed button, so the cell, the `date`, `longText`, `dateTime`, and `multiSelect` editors, and the comment popover took the focus back into the grid. The focus now stays off the grid, as in the other browsers.
- Added `usePressedControl`, `isPressOutsideGrid` and `isFocusFree` to `data-grid-sdk`, so a popup editor of your own returns the focus as the built-in editors do. A press in the grid's detail row, in a nested grid, or on its error, empty or loading state counts as outside the grid.
- Fixed the focus after a press on a button outside the grid while a header filter opened by keyboard was open in Safari: the focus went back into the header. It now stays off the grid.
- Fixed `DataGridGlobalShortcuts` in a grid nested in another grid: after the focus left the nested grid, Ctrl+Z and the other global shortcuts acted on the outer grid. The nested grid now owns them.
- Fixed Shift+Tab after a click on the text or the `url` link of a cell: Shift+Tab stayed in the grid, after a click on the text only in Safari. After such a press the cell holds the focus, and Shift+Tab leaves the grid.
- Fixed a range, row, or column drag and a fill-handle drag that ends in the same frame as the last pointer move: the drag ended at the cell before that move. A quick drag or a busy page can end this way, and WebKit often does.
- Fixed `api.runShortcut` with the name of a custom command: it took only a `GridAction`, so a command bound without a `GridActions` merge did not compile, though it ran. It takes `keyof Keymap`, as `matchKeymap` does.
- Fixed the popover editors of `date`, `longText`, `dateTime`, lookup, and multi-select cells in a right-to-left grid on a left-to-right page: they opened at the physical left of the cell, and their content ran left to right. They open at the inline start of the cell in the grid's direction. `useCellTextInsets()` returns the `align` and `dir` for a popover editor of your own.
- Fixed the development warnings of `DataGridUrlState` about a dropped sort, group, pivot, filter, or layout param: a back or forward step to the same stale link printed them again. Each text prints once per grid.
- Fixed `DataGridContextMenu` and `DataGridHeaderDropdown` in a right-to-left grid on a left-to-right page: the menus ran left to right, and the "Move start" and "Move end" arrows pointed the wrong way. The menus take the grid's direction.
- Fixed the text contrast of the styling-patterns, conditional-styling, render-cell, and write-ack examples in the light theme: red text on a red tint read under 4.5:1. The text takes the foreground color on the tint.
- **Breaking:** keys, clipboard events, and a right-click on a control of the error, empty, or loading state stay with that control. In 2.1 they reached the grid. Delete and Backspace on Retry cleared the selected cells, a letter or F2 opened the editor, and Ctrl+X and Ctrl+V cut or pasted the selection. Ctrl+Z on a button of a custom `emptyState` undid the last edit. Such a control no longer copies, undoes, selects, or moves in the grid with Ctrl+C, Ctrl+Z, Ctrl+A, or the arrow keys. A right-click on a state opens the browser menu, and Ctrl+F from a state control opens the browser search. To run a grid key from such a control, call `api.runShortcut`, such as `api.runShortcut("undo")`, in its handler. <!-- row: state-control-keys -->
- Fixed the text contrast of a highlighted "Delete row" in the cell menu and of the error bar over loaded rows: red text on a red tint read under 4.5:1. The text takes the foreground color, and a red icon marks the item and the bar. The Delete button of the delete-confirm example gets the same fix.
- Fixed the header filter popup of `DataGridHeaderFilter` and the cell comment popover in a right-to-left grid on a left-to-right page: their content ran left to right. They take the grid's direction.
- Fixed `onGroupByChange`, `onPivotChange`, and `onExpandedChange` props after the `useDataGridServerRows` spread on a grouped source: they replaced the hook's handler, so the grid stopped regrouping and loading groups. They run after the hook's handler, as the sort and filter handlers do.
- Fixed a refused edit or insert followed by a refused delete of the same row: the row came back with the refused value, or a refused new row came back. The first revert found no row, and the revert of the delete restored the row as it was deleted. Both the `onSave` refusal and `rollback()` of `useDataGridHistory` now restore the value before the edit and keep a refused new row out. A later write of the row, such as an undo of the delete, is a new save and brings the row back. The grid keeps these reverts for at most 1,000 rows and warns in development when it drops the oldest. `data-grid-sdk` exports the `OrphanReverts` type that `buildRollback` takes as its third argument.
- Fixed Next in the find and replace panel and Enter in the toolbar search when two matching rows share one row id: the cursor jumped back to the first of the two, so the later matches were reachable only backwards. Both use `followSearchHit`, which `data-grid-sdk` exports with its `SearchHit` type.
- Fixed the shipped source under the TypeScript lib of a create-vite app (`ES2022`): `findLastIndex`, the `roundingMode` number format option and `toSorted` in two demos failed to compile. A new gate type-checks the registry against that lib.
- Fixed the selection range and remote presence ranges in forced-colors mode: both kept only a thin line next to the grid lines. The range draws a 2px Highlight border, and a presence range a dashed one.
- Fixed `useDataGridPresence` dev warnings for peer data: they kept one key per peer id for the life of the grid, also in production. They keep nothing in production, and in development each of the two warning sets of a grid stops at 100 keys.
- **Breaking:** `createPrismaGridQuery` throws at creation for a `maxGroupRows` that is not a positive integer: `NaN`, `0`, a fraction, a negative value, or `Infinity`. In 2.1 `NaN` turned the group limit off and a negative value paged backwards. Pass a positive integer, or leave it out for the default of 10,000. <!-- row: prisma-max-group-rows -->
- Fixed `useDataGridFill` with a synchronous `processFill` that returns neither rows nor `false`: it threw from the key or pointer handler. The fill is cancelled with a dev warning. A grid hidden by `<Activity>` during a fill drag starts the next drag cleanly.
- Fixed the `dateTime` editor calendar in an engine without `Intl.Locale` week info: it started every week on Sunday. It starts on the first day of the locale's region, as the `date` calendar does.
- Fixed the Update button of the views popover with a long view name or a longer translation: its text ran past the button. The text wraps, also inside one long word.
- Fixed `parseImportFile` and the import dialog with a `csvDelimiter` or `defaultDelimiter` outside `,`, `;`, tab and `|`: an empty string hung the tab. Such a value guesses the delimiter, with a development warning.
- Fixed a server-grouped grid with a controlled `groupBy` and an uncontrolled page: a group change off page 1 called `onPageChange(1)` twice, once on the change and again when the prop came back.
- Fixed the text contrast of the "Replace with" and "View name" inputs while their button is disabled, of the import preview's invalid-values badge, and of the comment delete confirmation: they read under 4.5:1. A new browser test checks these states in both themes.
- Added a `title` with the full text to the state badge of an import column and to the value summary of an "is any of" filter, which cut long translations.
- Added the type exports `GroupPathSegment` and `PivotColumnDescriptor` to `data-grid`: `ServerGroupSlot` and `ServerPivotLayout` name them.
- Fixed `data-grid-performance-demo` in a consumer app: its amber FPS state used a `warning` color that only the docs site defined. The item installs the `warning` color.
- Changed the deprecation warnings to one shape: "`old` is deprecated: use `new`.", with an optional reason. Every add-on prints its callback errors under its own prefix, such as `[data-grid-views]`, where the platform has no `reportError`; `callIsolated` and `reportCallbackError` of `data-grid-sdk` take that prefix.
- The detail form demo sizes its detail row with `detailHeight="auto"`.
- Added a Measure the notes button to the variable heights demo: `getRowHeight` returns `"auto"` for a row with a note.
- Fixed unbounded and silent inputs. The measure of an "auto" row is dropped when the row leaves data of the same length, such as a rolling feed or a server page, so the measures no longer grow without end. `reveal` at the 10,000 open-group cap announces and warns once, as `toggleGroup` does. A cancelled touch ends the scroll gesture of a tall grid. `maxFiles: NaN` on `Dropzone` rejects every file, as a negative value does. A history `capacity` of `NaN` keeps 100 entries and warns once. The comments fetch caps its record of rows whose answer was too large. A mapping edit in the import dialog no longer guesses the type of each new column again.
- Fixed `importDefaults.defaultDelimiter` that changed while the import dialog stayed mounted: the next file parsed with the old delimiter. Fixed the JSDoc of `useDataGridFill`, whose dashes showed as broken characters.
- **Breaking:** fixed the First, Previous, Next and Last buttons of the pagination bar: a focused button that turned disabled at the first or last page dropped the focus to the page. The button keeps the focus and carries `aria-disabled="true"` instead of `disabled`. Update tests and styles that read `disabled`. <!-- row: pagination-edge-aria-disabled -->
- Fixed keyboard, forced-colors and wrap gaps. A writable comment thread whose comments have no buttons takes Tab, so the keys scroll it. In forced-colors mode, the focused find and replace fields and the event inspector of `data-grid-events-demo` show an outline. The events demo wraps long payload lines, and the import preview wraps a long value instead of cutting it.
- Fixed the filter group summary in translations about 50 percent longer than English: a narrow filter menu cut it, such as "Not all of the following are true". The summary wraps, and the group buttons move below it when the row is too narrow.
- Added `labels.grid.number` and `labels.grid.notUnique`. `unique()` without `message` takes its text from `labels.grid.notUnique`. `data-grid-server-query` exports `WRITE_REFUSAL_MESSAGES`, the English text of each `WriteRefusalCode`.
- **Breaking:** changed the digits of row numbers, filter and sort count badges, and the sort priority: they use the digits of the grid locale, without group separators. The lookup missing-character count reads in the grid locale too. Only locales with other digits, such as `ar-EG`, show a change. <!-- row: locale-digits -->
- Fixed the header menu that Shift+Alt+ArrowDown opens: when the mouse rested where the menu appeared, the first item lost its focus and no item was highlighted. A menu opened from the keyboard ignores hover until the mouse moves.
- Fixed an edit that starts in a cell outside the visible area: a double click and `actions.startEditing` now scroll the cell into view, as the keys already did. A popup editor opens at the scrolled cell.
- **Breaking:** fixed `importView` of a file without a name and without `options.name`: it named the view "View" in every language. It takes `labels.views.importedName`, "Imported view" in en-US. To keep "View", pass `options.name` or set `labels.views.importedName`. <!-- row: imported-view-name -->
- Fixed the keys in a pinned column while the middle columns were scrolled sideways: ArrowDown, PageUp, PageDown, an edit start, `api.focus()` and `api.scrollTo` moved the middle columns to the start or the end. A pinned cell keeps the sideways scroll.
- Fixed the window that stayed at fling size after a scroll ended. The settle reset was lost when the clock read the wait a hair short. It was also lost when the row count or column widths changed during the wait. The extra rows and columns now leave 150 ms after the last scroll tick.
- Fixed three axe failures in open grid popups. A built-in menu item disabled without a tooltip, such as "Move start" on the first column, lost its `aria-disabled`, so its dimmed text failed contrast and a screen reader announced it as enabled. The Sorts popover and the "is any of" value popover of the filter menu were dialogs without a name. Each option of the header filter and of that value popover held a hidden Base UI checkbox, focusable content inside an option; the check mark is now a drawn box. The count beside the highlighted value was too faint in the dark theme. A browser test runs every axe rule on every demo with up to 8 of its popups open, at most one header menu and one header filter among them, and on the cell editors, nested selects, hover states, the comment popover, the import steps and the filter rows.
- Fixed the text contrast of a pinned row band, such as the server totals of `serverAggregateRow`, while its values load, go stale, or fail: the band dimmed to 60 percent and pulsed, 3.8:1 in the light theme. A stale or failed band dims to 80 percent, and a loading band pulses between full and 80 percent.
- Fixed a sort that names one column twice in `sortState`, `defaultSortState` or `setSortState`: the sort list drew two rows with one React key, and the trash and select of the second row changed the first. The grid keeps the first sort of each column, as the URL state and saved views do.
- Fixed `parseQuery` with a text filter value of only accent marks (U+0300 to U+036F): it compiled the value as a literal, while the grid and `parseServerSpec` ignore it. The query layer leaves it out too.
- Fixed `columnOverscan` with `NaN` or a negative value: `NaN` rendered no unpinned column, and a negative value left the edge columns blank while the grid scrolled. Both take the default of 1. `columnOverscan={Infinity}` mounts every column while the rows stay virtualized, so a tall cell outside the view sizes its `"auto"` row from the start.
- **Breaking:** a `groupBy` or pivot prop change on a controlled `page` calls `onPageChange(1)`, as a sort or filter prop change does. It kept page 3 of the new grouping and called nothing. A sort or filter prop change no longer calls it when the `page` prop already reads 1. A server-grouped `groupBy` change that waits for its prop calls it once, when the prop arrives, and no longer at once too. <!-- row: prop-change-resets-controlled-page -->
- Fixed clipped labels in translations about 50 percent longer than English: the sort list cut its direction, such as "Descending", and the filter menu cut long operators, such as "greater than or equal". Each direction and operator menu reserves the width of its longest label, so the rows still line up, and the column and operator menus show their full text as a tooltip.
- Added `labels.grid.validationIssues`, `labels.toolbar.columnGroupPath`, and `labels.pagination.pageNumber`: the error text of a Standard Schema with several issues, the heading of a nested column group in the columns menu, and the text of a numbered page button. The defaults keep the English text. A fill and an import pass the grid labels to the column validators, as a paste does; `buildImportedRows` takes them as `labels`.
- **Breaking:** the numbered page buttons of `data-grid-pagination` write their numbers in the digits of the grid `locale`, so an `ar-EG` grid shows Arabic-Indic digits. <!-- row: page-number-digits -->
- Fixed a read-only comment thread taller than the comments popover: no element took the focus, so the keyboard could not scroll it. The thread takes Tab when it has no buttons, and the popover draws a focus ring around it. The popover opens without its zoom under reduced motion.
- Fixed motion and focus in two places: the sort and filter rows shift without a transition under reduced motion, and the export preview of `data-grid-io-hooks-demo` takes Tab, so the keyboard can scroll it.
- Fixed three focus marks in forced-colors mode: the focused keybindings list, the focused dropzone, and the active value of the set filter list show an outline.
- Fixed `actions.setExpanded` with more than 10,000 group ids and `toggleGroup` at that cap: both cut silently. Each warns once in development, as the `expanded` prop does.
- Added type exports for the types that public signatures name: `ExternalStoreProps`, `OwnedStoreProps`, `GateAbortReason`, `AggregateReducer`, `ExpandedRuleCtx`, `GroupActionResult`, `GroupKey`, and `GroupLabelCtx` from `data-grid`; `RowHeightsState`, `ReadableStoreState`, and `ReadonlyStateArrays` from `data-grid-sdk`; `RecordSources` from `data-grid-history`.
- Added type exports for every other type that a public signature names: the key parts of `KeyBinding` (`KeyPart`, `ModifierPrefix`, `LetterKey`, `NumberKey`, `FunctionKey`, `NavigationKey`, `EditingKey`, `PunctuationKey`), `ExtraCellTypes`, `ExtraTypedColumnDef`, `ServerGroupLayout` and its slot types, `TreeCellMeta`, `ServerAggregate`, `LiveAnnouncementKind`, `GridColumnLayout`, `RenderedColumn`, and the lookup, multi-select, and date-time label types from `data-grid`; `DataGridInternalStateKey` and the sort key types from `data-grid-sdk`; `FillHandleHandlers` from `data-grid-fill`; `ExportCell` from `data-grid-io`; `SaveRefreshOptions` from `data-grid-server`; `PrismaColumnSpec` from `data-grid-server-query-prisma`; `PlanColumn`, `RowsPlan`, and the plan parts from `data-grid-server-query`; `Paging` from `data-grid-server-query-sdk`. `SetFilterOperatorChoice` spells out its operators.
- Fixed a negative `maxFiles` on `Dropzone`: it rejected only the last file. It rejects every file, as `maxFiles: 0` does.
- Fixed clipped labels in translations about 50 percent longer than English: the import delimiter menu cut "Semicolon (;)", and the filter menu cut the "And" connector. Both grow with their text, and the import sheet menu grows with long sheet names.
- Fixed the header menu items "Move start" and "Move end" on a column at the edge of its column group: they were disabled, so the keyboard could not move a group. They move the whole group one place, and so do Shift+Alt+Left and Right. The SDK exports `columnStepMove`, which returns such a move as `{ moving, targetId, place }` for `setColumnOrder`.
- Fixed the server selection demo: a header click showed the sort arrow, but the rows kept their order, and the demo warned about `totalRowCount` in development. Its fake server now sorts every row before it cuts the page.
- Fixed a grid with zero rows and no header filter or menu button: it had no tab stop, so the keyboard could not reach it or scroll its columns. The root stays the tab stop, and the arrow and page keys scroll it.
- Added an edge fade to the scroll areas of the grid, its detail panel, and its add-ons: the set filter list, the lookup and multi-select lists, the sort list, the filter list, the views and comments popovers, the keybindings dialog and the toolbar. They use the `scroll-fade` classes of `shadcn/tailwind.css`, so the global stylesheet of the app must import `shadcn/tailwind.css`. `npx shadcn init` adds the import; without it the classes do nothing. A browser without scroll-driven animations shows no fade. Menus and selects come from your own shadcn/ui components and keep their look.
- Fixed the long dropdown and context menus of the docs site: after a mouse open, axe reported `scrollable-region-focusable`, because their scroll area held no element in the tab order. The scroll area of a menu that overflows is a Tab stop while the popup itself holds the focus. The grid menus use your own shadcn/ui menus, which keep the gap.
- **Breaking:** an edge of the grid body without a pinned zone fades its rows and columns into the background instead of showing a shadow. A pinned edge keeps its shadow. Each edge has one layer, so no edge shows both. The fade stays inside the header and the pinned zones, takes no pointer events, and hides in forced-colors mode. `--grid-scroll-fade-size` sets its size, and `0px` turns it off; `--grid-scroll-fade-color` sets its color. `--grid-scroll-shadow` colors the same layer and takes the place of the fade color. A shadow from it hides in forced-colors mode, where the 2.1 shadow stayed. `--grid-shadow-size` sizes only the shadows at pinned zones. To get the shadows back, set `--grid-scroll-shadow` to a color and `--grid-scroll-fade-size` to `8px`. <!-- row: scroll-shadow-fade -->
- Changed the detail panel: an inner element scrolls its content, so the fade leaves the focus ring alone. The inner element is a Tab stop, so the arrow keys scroll content without controls. `[data-grid-detail-panel]` keeps the ring, the border and the background.
- Changed the keybindings dialog: the title stays in place and only the list scrolls. The comments popover, the views menu and the set filter list scroll in an inner element, so the fade leaves their border, ring and shadow alone. The `className` of each stays on the outer element.
- Changed the keyboard scroll of the set filter list: it keeps one row between the active value and the edge of the list.
- Added `onAddColumns` to `DataGridImportButton` and `DataGridImportDialog`, as Flatfile and OneSchema offer "create new field": with it, each mapping menu offers "Add as new column" for a file column. The dialog builds the rows with the values under a new id derived from the header, calls `onAddColumns` with `ImportNewColumn` entries (`id`, `header`, a guessed `type`, `importColumnIndex`) after `checkImport`, waits for its promise and the grid's next render, then hands the rows on. If a column is still missing, the dialog writes nothing and names it. `useDataGridImportPreview` adds `setNewColumn` and `newColumns`, and `ImportColumnMapping` adds `newColumn`. New labels: `labels.io.columnsNotAdded`, `labels.io.addAsNewColumn`, `labels.io.skippedColumnBadge`, `labels.io.newColumnBadge`, `labels.io.invalidReasonsTitle`, `labels.io.invalidCellTitle`. Demo: `data-grid-import-new-columns-demo`.
- Fixed the import mapping step on narrow dialogs: a long column name in a mapping menu pushed the menu and its skip button over the next column. The menu text truncates with the full name as a tooltip, and the options row wraps. A skipped column shows a "Skipped" badge, its preview values are struck through, and the menu's accessible name ends with the state.
- Added `mappingMode` to `DataGridImportButton`, `DataGridImportDialog`, and `useDataGridImportPreview`. `"explicit"` maps no column on load: each menu starts on "Choose…" with a "Not mapped" badge (`ImportColumnMapping.undecided`), Import stays disabled with a note that counts the open columns, and "Skip unmapped" (`skipUndecided()` on the hook) skips the rest. The default `"auto"` keeps the header match. New labels: `chooseMapping`, `notMappedBadge`, `columnsNotMapped`, `skipUnmapped`.
- **Breaking:** the import dialog says which values an import clears. The mapping step runs the parse and the column `validate` of every row on file load and on each mapping change: `processCellFromText` or `processCellFromClipboard` and each `validate` (async ones too) run before Import, over empty base rows, without `createRow`, `validateRow`, and `checkImport`, and not at all with `processImportRows`. The step shows a badge such as "200 invalid" on each failing column, marks the failing preview cells, and lists each column with up to three reasons in a status line, such as "Role: 200 values are not valid and will be left empty (Not an option of Role)." After an import that cleared cells, the dialog says "Imported 200 rows. Role: 200 values were left empty." and offers only Close, where it showed a cell count and a disabled Import button. The dialog no longer reads `labels.io.importRejectedCells`; new labels: `invalidValuesBadge`, `invalidValuesSummary`, `notAnOption`, `importedRows`, `valuesLeftEmpty`. A cell of a select column that names no choice reads "Not an option of Role"; a `validate` message shows as it is. The mapping preview fades at its scrolling edges with the `scroll-fade` classes of `shadcn/tailwind.css`, so the global stylesheet of the app must import `shadcn/tailwind.css`. <!-- row: import-emptied-values-message -->
- Fixed the types of `sortCompare` and of `mine` in the `resolveSaveConflict` context: they hand out `ReadonlyRow<TData>`, as the other row callbacks do, because the kept sort caches need rows that nobody writes in place. A callback that only reads the rows compiles as before.
- **Breaking:** the store state that the grid hands out types `sortState`, `filterState`, `searchMatches`, `viewIndex`, and `columnOrder` as `readonly` arrays: in `api.store.getState()`, the plugin store, the `useDataGridSelector` state, and the returns of `useDataGridSortState`, `useDataGridFilterState`, and `useDataGridSearchMatches`. The grid never expected a change to them. Copy an array before you change it, such as `[...sortState]`. <!-- row: read-state-readonly-arrays -->
- **Breaking:** `DataGridActions<TData>` types the rows the actions take, and `DataGridApi<TData>.actions` uses it: `commitChange` takes a `DataChange<TData>`, and `replaceRowId`, `replaceRowIds`, and the appended rows of `applyCellUpdates` take `TData` rows. `createDataGridHooks<TData>()` also returns `useDataGridActions` with these types, and `useDataGridStoreProps<TData>` returns typed `actions`. A `DataChange<unknown>` no longer compiles against a typed handle; build the change with your row type. <!-- row: typed-api-actions -->
- **Breaking:** `api.getViewRowIds()` lists the group id of each group row of a grouped view, as `useDataGridRowIds` does. It left the group rows out, so entry `i` was not the id of view row `i`. Skip the ids for which `isGroupRowId(id)` from `data-grid-sdk` is true where you need data rows only. <!-- row: view-row-ids-group-rows -->
- **Breaking:** an edit, paste, fill, Delete, cut, `updateCells` patch, or `commitChange` update that gives a row an id that another row holds is refused, as `replaceRowId` refuses it. It wrote the value, so two rows shared the id, and an undo of it renamed the other row and sent that to `onSave`. An edit shows the new `labels.grid.rowIdTaken` as the cell error, a paste, fill, Delete, or cut reports the cell to `onValidationError`, and a patch skips with the new reason `"id-taken"`. `commitChange` skips such an update and warns once in development, and an undo or redo of `useDataGridHistory` that needs one keeps its entry and calls `onSkip` with the new reason `"id-taken"`, and the live region reads the new `labels.grid.historyIdTaken`. To swap the ids of two rows, go through a temporary id or set a new `data` array; `replaceRowId` refuses a held id too. <!-- row: row-id-taken -->
- Added `api.getColumnLayout()`, the read twin of `actions.setColumnLayout`. It returns a copy of the committed column layout, so an app can save the layout and restore it without `onColumnLayoutChange`.
- Added to `data-grid-sdk`: `sourceRefusal` and `WriteRefusalReason`, the write check of the core; `usePluginOptions`, which holds the options of a hook that returns a stable plugin; `useStableByKey` and `objectIdOf`, which keep an identity across renders; and an optional `holeId` argument of `rowIdAtViewRow`, the id of an unloaded row.
- Deprecated `useDataGridCellState` and `useDataGridCellEditingError`; each warns once per grid in development. Each subscribes one cell to the store, so every write runs its selector once per mounted cell. In place of `useDataGridCellState`, read one row with `useDataGridRowCellState`, or `isActive` from the props of `renderCell`. In place of `useDataGridCellEditingError`, read `editingError` of `useDataGridRowCellState`.
- Deprecated `DataGridAggregateReporter` and `DataGridServerAggregateReporter`; each warns once in development. Pin `aggregateRow` or `serverAggregateRow` in a band, and read `serverAggregates` of `useDataGridPinnedRows`. To show a total outside the band, call `useDataGridAggregate` or `useDataGridServerAggregate` in a component under the provider.
- Fixed `useDataGridKeybindings` with a changing `className`: each change made a new plugin, so the grid resolved its plugins again and mounted the dialog again. The plugin stays the same, and the open dialog takes the new class.
- Fixed fill, paste, undo and redo while `useDataGridServerRows` holds the rows of the previous spec. A fill ran `processFill` and a paste ran `processPaste` and `processCellFromClipboard` although the grid refused the write, and `canUndo` and `canRedo` stayed `true` although `undo` and `redo` did nothing. Fill, paste, history and find and replace now ask one check, `sourceRefusal` from the sdk, which `commitChange`, `updateCells` and the bulk writes of the core use too. The fill handle stays on screen during a hold, and a refused fill reads the new `labels.grid.writeHeld` in the live region.
- Fixed `rollback` of `useDataGridHistory` on a grid that turned `readOnly` during the save: it did nothing, so the refused value stayed on screen. It now reverts, as `commitChange` does for every `source: "rollback"` change; `readOnly` blocks the user, not the app's own revert.
- Fixed redo of an edit that changed the row id in `useDataGridHistory`: it found no row under the new id, dropped the entry and called `onSkip` with `"rows-gone"`. The undo of a `record()` update that named the id before the write failed the same way. Undo and redo now find such a row by the id of `prev` when `data` lacks `rowId`.
- Fixed an edit, paste, fill, `updateCells` patch, undo, or redo that changes a row id: the open tree parents, the cell errors, the checked rows, the row validation, and the save status stayed on the old id, and a tree kept the row filed under it, so a click on its toggle did nothing. They move to the new id, as with `replaceRowId`, and the tree files the row again.
- Fixed the label of a group row and of a pivot row painting over the cells and lines next to it. It stays inside the columns it spans and ends in an ellipsis. While the grid scrolls sideways it follows the start edge of the view only until less than 4rem of its cells stays in view, then it scrolls away with them, as the column group headers do.
- Fixed a write that moves a row only through a field a derived sort, filter or group column reads, such as a sort on `score = qty * 2` and a write to `qty`, or a `setValue` column that writes the sorted field. An `updateCells` with `reorder: "defer"` or `"frame"` and an edit, paste, fill or delete left the row in place for good: the view never went stale, so `reconcileView()` did nothing. Such a write now marks the view stale like a write to the sort column itself. With a sort, filter or group on an `accessorFn` or `sortCompare` column, the grid cannot tell which fields it reads, so every write marks the view stale.
- Fixed the column preview table of the import dialog: it had no accessible name, and `labels.io.preview` was never shown. The table takes that label as its name.
- Fixed the internal shift of the checked rows for a row delete: a checked row that the delete removed stayed checked, as the row that took its place. No release path deletes through it yet; inserts and duplicates were right.
- Fixed the sort of a `number` column that holds `-Infinity` or `Infinity`: such a pair fell back to text order, so `-Infinity` sorted after `-5`. The built-in number `compare` now returns the sign of the difference, and numbers past 1e300 take the fast keyed sort.
- Fixed a `renderMarker`, `renderMarkerHeader` or `renderGroupLabel` passed after mount: it drew nothing until the next state change, for example the playground's Custom marker switch.
- Fixed the top and bottom scroll shadows painting over the 1px border of the header and the pinned row bands. The edge shadows now sit under the header and the bands.
- **Breaking:** made the column header dropdown as wide as its longest item, so no label wraps and the menu is about half as tall. The default labels of the two move items are now **Move start** and **Move end**, not **Move toward start** and **Move toward end**; set `labels.contextMenu.moveTowardStart` and `moveTowardEnd` to keep the old text. <!-- row: move-item-labels -->
- **Breaking:** added `formatSize` to `Dropzone`. It formats the size limit and the size of each held file, so an app can show sizes in its own language. The default text changed: it drops a trailing `.0` and groups digits in en-US format, so `2.0 MB` is now `2 MB`, `1000 B` is now `1,000 B`, and `1024 KB` is now `1,024 KB`. Update a test that asserts the old text. <!-- row: dropzone-size-text -->
- Fixed the right-click menu of the grid on a narrow screen: a long label made it wider than the viewport. The menu and the header dropdown stay inside the viewport, cut a long label with an ellipsis, and show the full label as a title on hover.
- Every demo grid sets `aria-label`, about 80 demos, so a copied demo has an accessible name. The id swap, row action results, and save conflict demos put `role="log"`, and the write acknowledgement demo puts `role="status"`, on a wrapper around a plain list, which axe accepts. The event inspector of the events demo is a focusable region, so the keyboard can scroll it.
- Fixed `filterFiles` and `Dropzone` for a drop of more than about 100,000 files over `maxFiles`: the excess files threw a `RangeError`. They are rejected with the reason `maxFiles`.
- Made each store write cheaper while a grid is on screen. A cell and a group row take the cell type registry from the grid root and no longer subscribe to the store for it. With 38 rows of 20 columns on screen, a write notifies 272 listeners, down from 1,011, and a row that scrolls in subscribes 3 times, down from 23. In Chromium the listener pass of a cell edit, an arrow key or a live tick fell from about 0.3 ms to about 0.15 ms. At 100,000 rows an edit that does not re-sort at once, a range selection change and a live tick ran 1.10 to 1.24 times faster as a whole; at 1 million rows an arrow key and a range selection ran about 1.12 times faster, and the other steps and scrolling stayed inside the measurement noise.
- Made a live tick with `flash: true` cheaper. `updateCells` and `updateRows` set the flashed cells in the same store write as the new values, so the call notifies the store listeners once, down from twice; the flash expiry stays a write of its own. With 38 rows of 20 columns on screen, a tick of 100 visible cells ran 2 listener passes, down from 3, and the listener pass time fell 1.26 to 1.29 times in Chromium. Flash start, expiry, the restart of a cell that flashes again, and a write without `flash` do not change.
- Made a store write cheaper while a cell flashes or shows a cell error. Each row reads its flashing and errored columns from one map per flash set and error map, and no longer builds a key per column on every write. With 40 rows of 20 columns, a write while a flash and an error were live did 1,600 key lookups before and now does none.
- Made a store write cheaper with `rowMarkers` on. The marker cell takes the labels from the grid root and its checked, mixed and selected state from its row, so a row with a marker subscribes to the store 2 times, down from 9. A group row also takes the labels from the root. `DataGridRowCellState` has four new fields for this: `checked`, `mixed`, `inCellRange`, and `cellSelected`.
- **Breaking:** `matchKeymap` of `data-grid-sdk` parses each keymap object once and keeps the result, so a key press no longer splits every binding again. A keymap changed in place keeps its old bindings; pass a new keymap object after a change. <!-- row: keymap-read-only -->
- Made a store write that does not touch the rows on screen cheaper. Each row keeps its cell state while the fields it reads stay the same, so it no longer recomputes it or resolves its row id.
- Made `useDataGridSelectedRows` and `useDataGridAllColumns` cheaper on each store write. `useDataGridSelectedRows` subscribes once, down from 13 times, and `useDataGridAllColumns` rebuilds its list only when the columns, their order or their groups change.
- Made a store write cheaper with the comments add-on on. The comment markers keep the row ids of the rows on screen while the view, the data and `getRowId` stay the same, and no longer resolve them on every write.
- Made undo and redo of `useDataGridHistory` cheaper on large grids. The grid keeps its row id map across a write that changes only cell values and no row id, and undo, redo and `record` find their rows through it while it is current. A one-cell undo of the last of 100,000 rows reads the ids of the changed row and the rows on screen, down from 300,070 ids. After an insert, a delete, a move or new `data`, the map is cold, and an undo scans the loaded rows as before. Find and replace checks the rows of an async `processReplace` through the same map. Added `dataIndexesOf` to `data-grid-sdk` for this lookup, and an `indexById` option to `applyChangeWith` and `RollbackSource`.
- Made a store write that keeps the view, the data and `getRowId` cheaper: `useDataGridRowIds` keeps the row ids it read, also when the active cell moves or the window shifts. With 25 rows on screen, a plain write reads no row id, down from 25, and an arrow-key step none, down from 150.
- Fixed an edit of the field that `getRowId` reads, such as an editable `id` column or a `setValue` that writes the id: the grid kept the old id in its row id map, so `updateCells` or `api.getRow` by the old id reached the renamed row, and by the new id missed it. A cell edit, paste, fill, delete, cut or `updateCells` that changes an id now drops the map.
- Fixed `useDataGridRowIdToViewRow` after an edit of the field that `getRowId` reads: the map still answered the old id with the row and the new id with nothing. A cell edit, paste, fill, delete, cut, `updateCells` or update-only `commitChange` that changes an id now bumps the row identity, so the map rebuilds. A write that keeps every id still keeps the map.
- Fixed a new `getRowId` that gives other ids for the same `data` array: the grid kept its old row id map, so a write or a read by a new id, such as `updateCells` or `api.getRow`, missed the row.
- Made a second client sort of the same rows faster. The grid keeps the sort keys of the last 4 sorted columns until the data, the column, the cell types or the sort locale change. At 1 million rows, a change from ascending to descending on a text column fell from about 1.1 s to 65 ms, and a cleared filter under a text sort from 540 ms to 31 ms. The first sort of a column and the view order do not change. Pass the same `columns` array between renders to get this.
- Made the client group build with named aggregates about 2 times faster at 1 million rows, for example 1.5 s down to 0.7 s for two group levels and five aggregates. The grid reads the number of each aggregate once per row. The aggregate values do not change.
- Changed the plain grid chunk to about 178 kB gzipped (2.1.0: about 135 kB): the typed guards that replaced casts, the split of the 300-line functions, and the shared `write-refusal` module (one check for a read-only grid and a server hold) add code to it.
- Made the sort of a number column that holds NaN about 10 times faster, for example 545 ms down to 56 ms for 1 million rows. The order is the same as before: NaN sorts after the numbers, first when descending, and the empty cells stay last.
- Made a client sort of a text column faster when the rows arrive in descending order, for example 525 ms down to 420 ms for 1 million names: the grid checks the reversed list before it presorts.
- Made the first `updateCells` tick after a data change faster on large grids. The grid builds its map of row ids 131,072 rows per tick instead of all at once. At 1 million rows in Chromium, the map work of the first tick fell from about 60 ms to about 20 ms. The rows each patch writes do not change.
- Made `insertRowsAt` and `duplicateRows` of 1,000 rows faster at 1 million rows, for example a duplicate from 177 ms down to 27 ms and an insert from 83 ms down to 34 ms, from the call to the paint. The grid no longer builds a map of every row id for them or for the `deleteRows` that follows. The rows and their order do not change.
- Made pinned totals of `aggregateRow` and `useDataGridAggregate` faster under a live feed. The grid reads again only the rows that a write replaced. A feed of 500 rows per frame ran at 60 frames per second instead of 40 at 100,000 rows, and at 39 instead of 6 at 1,000,000 rows. The totals do not change, to the last digit. A reducer function or an `accessorFn` column still reads every row.
- Made the re-sort of a live tick of 5 to 256 rows faster: a feed of 200 rows per frame with `reorder: "frame"` ran at 50 frames per second instead of 37 at 1,000,000 rows. The view order does not change.
- Made a column resize drag re-render only the header: each pointer move re-rendered every mounted row and cell, for example 1,700 cell renders over 10 moves on a 20-column grid. Cells read only the grid parts that a resize leaves unchanged, and the rendered column set keeps its identity while the same columns stay in view.
- Fixed a pointer hit, a page step and a scroll anchor under a fractional `rowHeight` such as 24.3 px: some row tops resolved to the row above.
- Fixed a `datasetKey` function of `useDataGridHistory`: it now receives the filter join, the group columns and the pivot as well, so `datasetKey: serverSpecKey` clears the stacks when one of them changes.
- Fixed `DataGridImportButton` and `DataGridImportDialog` re-rendering on every data write, also while the dialog is closed.
- Fixed the status bar stats of a large selection under a live feed: a write faster than 150 ms restarted the wait each time, so the stats never updated.
- Fixed `useDataGridHistory` re-rendering its host, and the grid in it, on every change it does not record, such as each tick of a `"stream"` feed.
- Fixed a refused save and the history `rollback` that reverted a cell a later edit had written again with the same value: the later edit was lost. A cell reverts only when no newer saved or recorded edit wrote it. After a history `rollback`, an undo of a later edit skips the rolled-back value. Added `rollbackPart` to `createHistory`, which returns the part of a change that a rollback reverts.
- Made a client sort of a text column with many distinct values about 3 times faster, for example 1.2 s down to 0.4 s for 1 million names. The grid keys the texts once and checks the key order with the collator, so the sort order does not change.
- Made undo and redo of a cell edit about 10 times faster at 1 million rows, for example 340 ms down to 34 ms from the call to the paint. `applyChange` and the history plugin look up only the row ids that the change names, and they stop reading ids once each one is found. The result does not change.
- Made the quick search faster under `searchMode="filter"` on a plain client view (no server filter or sort, grouping, pivot, or tree). When the last and the next search text are one word each and the next contains the last, as when you type more letters, the grid tests only the rows the last search kept, for example 400 ms down to 30 ms to 110 ms per letter at 1 million rows. A search after you delete a letter, retype, or clear the box comes from one of the last six views; the newest view stays, and the others stay while they hold up to 3,000,000 rows in all. Any other search tests each column once per distinct value when the column holds only text, numbers, booleans, or empty cells with up to 4,096 distinct values, and while the dictionaries of the grid hold up to 12,000,000 cells. It reads the cells of other columns. The rows and their order do not change.
- Made the client group build about 2 times faster at 1 million rows, for example 1.1 s down to 0.6 s for two group levels and three aggregates. It reads the group keys in data order, which keeps memory reads close together.
- Fixed doubled side effects under React Strict Mode, which the Next.js App Router turns on in development: `useDataGridServerAggregate`, the server filter values, the views storage `load`, and the `fetchOptions` of a lookup editor send one request on mount, not two; `DataGridAggregateReporter` and `DataGridServerAggregateReporter` call `onChange` once per result. The grid builds its store once, so a development warning or an `onError` report of the first view comes once, and the warning for a node header without `headerText` prints once per column. A function `defaultSpec` or `defaultPivot` of `useDataGridServerRows` runs once. A grid with a seeded active cell leaves the page focus alone on mount, and the `file` prop of the import dialog loads the file instead of staying empty.
- Added a benchmark page at `/benchmark` that runs in your browser. It scrolls, sorts, filters, edits, and expands 10,000 to 1,000,000 rows in the flat, pinned, row height, tree, master-detail, grouping, and pivot tables, and shows the frame times of each step. It runs gridcn only, and each run compares with the run before. A step that drops a frame runs again, up to five passes, and the table shows the pass with the lowest slowest frame and the worst frame of all passes. During a run, the settings hide, and only Stop, Copy markdown, and the grid stay. The progress toast shows the running step every 500 ms, and at the end the page scrolls to the results. The landing page and the performance docs link to it.
- Added benchmark steps that make the grid work the way apps do. New groups run a live feed of 500 rows per frame, new and appended data arrays, row insert, delete, and copy, check all rows, CSV export, held arrow keys and PageDown, typing, double-click to edit, and mount to the first rows. The flat, pinned, row height, tree, and grouping groups gain a column resize and autosize, a live feed under pinned totals, and one node or group closed and opened. Two journeys, a live finance grid and an editor session, show one result row per phase. The janks and P99 of all passes show next to the best pass, and Copy markdown during a run copies the finished steps. Key and click steps time each event to its paint and color it by the INP bands. The results show the grid store writes of each step, and a step without writes fails. The settings call the groups "Step groups".
- Changed `fieldOf` of `data-grid-sdk-shared` to take any property key, also a symbol, so a symbol marker on an object reads without a cast.
- Exported the named types that the signatures of `data-grid-sdk` and `DataGridStoreState` reach, so add-on code can import each one by name. This adds the store state parts such as `GroupStoreState`, `TreeFeature`, `DetailFeature`, and `DataWriteContext`, the tree and detail feature types, and the input and result types of SDK helpers such as `GroupBuildInput` and `ViewShape`. The column group node is exported as `ColumnGroupNode`, because `GroupNode` names the row group node. `data-grid-server-query-sdk` adds `BuiltInOperatorName`, `PivotKey`, and `ResolvedQueryLimits`. The SDK pages list each type.
- Exported the named types that a public signature reaches from the barrel of its block, so you can import each one by name. This adds the address, selection, data change, plugin menu, Standard Schema, prop group, and column key types listed on the exported types page.
- Renamed three types that were not exported before, so they are not a break for code that imports from a barrel: `Method` is now `BivariantMethod`, `CallArgs` is now `GridQueryCallArgs`, and `Slice` is now `CompactSelectionSlice`. The new names say what each type is.
- Changed `ColumnDefOf` to take an optional value type, `ColumnDefOf<TData, TValue>`. The `column` field of the cell render, cell class name, editor, and key-down contexts uses it, with the same shape as before.
- Added typed helpers to `data-grid-sdk-shared` for add-on code. `at` reads an index like `Array.prototype.at` and throws when it is out of range. `getOrThrow` reads a map key and throws when the key is missing. `invariant` throws when a condition is false and narrows it after the call. `fieldOf` reads a property that the object type does not declare. `isRecord` is true for a non-null object that is not an array. `isDefined` is true for a value that is not `null` or `undefined`. `allSync` is true when no item in a list is a thenable.
- Added `getOrThrow` and `isRecord` to `data-grid-server-query-sdk`, with the semantics of the `data-grid-sdk-shared` helpers, for adapter code that cannot import the client grid.
- A throw in a built-in cell type, such as a `url` column `label` function, renders its row again with an error boundary per cell, so a plain row mounts no boundary per cell. React logs such a throw twice. A throw in `renderCell`, an `Editor`, or a cell type of the app stays in its own boundary as before.
- Added `"auto"` as a result of `getRowHeight`: the grid measures the cells of the row and lays the row out at that height, at least `rowHeight`. A row measures again when its content changes size.
- While the user scrolls up, a row that grows at the top edge of the view no longer pushes the rows below it down: the first whole row stays still. At rest and on other height changes the first visible row stays still, as before.
- Added the `warnDevOnce` export to `data-grid-sdk` and the SDK helpers docs page, which lists the exports that had no page.
- Changed the development warnings of `getRow` with a number and the copy, paste, delete, fill, export, `record()`, and replace cut-offs: each prints once for each distinct text, for the first 100 texts. Add-on warnings carry the prefix of their add-on, such as `[data-grid-fill]`.
- Changed the `unsupported` query errors: the message names the fix, such as answering the request in your own handler.
- Fixed the calendar of the date cell: an engine without week info starts the week by a region table, not on Sunday.
- Changed the development warning for an edit on controlled `data` without `onDataChange` or `onSave`: it says that the grid reverts the edit, and it names `onDataChange`, `defaultData`, and `readOnly` as the fixes.
- Changed `sortState`, `defaultSortState`, `filterState`, and `defaultFilterState` to take readonly arrays, such as an `as const` list. `onSortStateChange` and `onFilterStateChange` still hand a mutable array.
- Added the `checkedRowIds`, `defaultCheckedRowIds`, and `onCheckedRowIdsChange` props: they control and report the checked rows by row id, the checks that a filter hides included.
- Added the function form to `defaultPage`, `defaultPageSize`, and `defaultSelection`, as the other seeds have: the grid calls it once on the client after mount.
- Added the `defaultColumn` prop: column fields that every column gets unless it sets them itself, such as `width`, `sortable`, or `resizable`. A column field replaces the default field whole.
- **Breaking:** `onCellClick`, `onCellDoubleClick`, and `onCellContextMenu` take one ctx that holds the mouse event as `ctx.event`, as `onCellKeyDown` does. Write `(ctx) => ctx.event.shiftKey` where 2.1 had `(ctx, event) => event.shiftKey`. All three have the type `CellMouseHandler<TData>`, and their ctx has the type `CellMouseCtx<TData>`. Its cell fields have the type `CellCtx<TData>`, whose `column` is a `ColumnDefOf<TData>`. The types `CellClickCtx`, `OnCellClick`, `OnCellDoubleClick`, and `OnCellContextMenu` are gone. TypeScript refuses a handler with a required second parameter, and in development the grid warns once for each handler that declares one, also an optional one. <!-- row: cell-mouse-ctx -->
- **Breaking:** the rows that the grid gives you are read-only, typed `ReadonlyRow<TData>`: `next` and the operations of `onDataChange`, the selector `data`, `getRow`, `getRowAt`, `useDataGridRow`, and the `row` of every callback and context. TypeScript refuses a write to their fields; a callback typed with your own row type still compiles. The grid keeps sort keys per `data` array, so a row changed in place, or an `accessorFn` that reads outside its row, keeps its old sort position until you pass a new array; development mode warns once per column. Change values with `updateCells`, `updateRows`, or `commitChange`, or pass a new `data` array with new row objects. See [read-only rows](/docs/events-state/data-change-events#read-only-rows). <!-- row: rows-read-only -->
- **Breaking:** `cellErrorKey` escapes a colon or a backslash in the row id with a backslash, so two cells never share a key. In 2.1 the cells `("a:b", "c")` and `("a", "b:c")` shared one error, and the error of a deleted row stayed while its id began with a live row id and a colon. A row id without a colon or a backslash keeps the key `"rowId:columnId"`. <!-- row: cell-error-key-escape -->
- **Breaking:** the `searchMode` prop defaults to `"filter"`, so the quick search hides the rows without a match in a client grid. In 2.1 the search only highlighted. The search and the column filters must both match, and a tree keeps the parents of each match. Like a filter, a search unchecks the hidden rows unless `checkedRowsLifetime="across-filters"`, and it sends a paged grid back to page 1. It narrows the header checkbox and the `view` scope of export, print, and aggregates, and it refuses row moves. Find and replace shares the search, so Find narrows the rows too. Set `searchMode="highlight"` to keep every row. <!-- row: search-filters-rows -->
- **Breaking:** every gate follows one rule: `false`, or a promise of `false`, cancels, and any other answer proceeds. `onBeforeDeleteRows` now deletes on `undefined`, as `onBeforeEditStart` starts the edit. In 2.1 a handler that returned nothing, or a promise of nothing, cancelled the delete. Its type accepts `void`. Return `false` to cancel. <!-- row: gate-false-cancels -->
- **Breaking:** the skip reason `"readonly"` is `"readOnly"`, in the `skipped` list of `updateCells`, `updateRows`, `editRows` and `planReplace`, so it matches the row action reason. Compare against `"readOnly"`. A `source: "rollback"` write now passes a `readOnly` grid in `updateCells` and `applyCellUpdates`, as it already did in `commitChange`. <!-- row: skip-reason-read-only -->
- **Breaking:** the actions that take a view index end in `At`, like `selectCellAt` and `setRowCheckedAt`. `selectRow` is `selectRowAt` and `selectColumn` is `selectColumnAt`. `checkRowRange` leaves the actions: it served only the Shift press and drag of the row markers. Check rows with `setCheckedRowIds`, `setRowChecked` or `setRowCheckedAt`. The keymap action names `selectRow` and `selectColumn` stay. On the grid API, `getRow(rowId)` reads a row by id, shown or not. `getRowAt(viewRowIndex)` is the 2.1 `getRow`. A number passed to `getRow` returns `undefined` and warns in development. <!-- row: at-action-names -->
- **Breaking:** each controlled pair of the sort, the filters, and the quick search uses one name stem, as `groupBy` and `onGroupByChange` do. `onSortChange` is `onSortStateChange`, `onFilterChange` is `onFilterStateChange`, `setSorts` is `setSortState`, `setFilters` is `setFilterState`, and `setSearch` is `setSearchText`. The old props and actions still work and warn once in development. `setSortState` and `setFilterState` take readonly arrays, so the `sortState` and `filterState` values pass back unchanged. The `gridProps` of `useDataGridServerRows` hold only the new names. <!-- row: state-stem-names -->
- **Breaking:** the row actions follow one convention. `insertRowsAt(viewRowIndex, count?, position?)` replaces `insertRow` and `insertRows`, and `moveRowsAt(rows, to)` replaces `reorderRows`. `moveRowsAt` and `moveRowsBy` return a `RowActionResult` with the skip reason, like the insert, delete, and duplicate actions, instead of a boolean. The new `moveRows(rowIds, { beforeRowId } | { afterRowId })` moves rows by id. `insertRow`, `insertRows`, and `reorderRows` still work in 2.2, keep their return types, and warn once in development. `onRowActionSkipped` reports an insert as `insertRowsAt`, not `insertRows`. A move on a grid with unloaded rows now skips with `"unloaded-rows"` before any other check, also where it would change nothing. The dev warnings of a refused move start with "a row move is a no-op", and the count warning names `insertRowsAt`. <!-- row: row-action-names -->
- **Breaking:** `applyCellUpdates` takes one options object after the updates: `applyCellUpdates(updates, { source, rejected, warnings, appended })`. The positional form `(updates, source, rejected?, warnings?, appended?)` still works in 2.2 and warns once in development. <!-- row: apply-cell-updates-options -->
- **Breaking:** "pivot off" has one value, `{ columnIds: [] }`, in the `pivot` prop, in `onPivotChange`, and in `setPivot`. `setPivot(undefined)` still turns the pivot off in 2.2 and warns once in development. A `PivotSpec | undefined` value matches no overload of `setPivot`; pass `spec ?? { columnIds: [] }`. <!-- row: pivot-off -->
- **Breaking:** a refused edit commit fires the new `onEditRejected(cell)`, with the `ViewCellRef` of the cell, and no longer `onEditEnd` with `result: "rejected"`. The session stays open, so `onEditEnd` now reports only how a session ended: `commit` or `cancel`. A refused checkbox toggle reports through `onEditRejected` too. Move the `rejected` branch of your `onEditEnd` into `onEditRejected`. <!-- row: edit-rejected-callback -->
- **Breaking:** `commitCellEdit` is `commitEditing`, beside `startEditing` and `cancelEditing`, so it no longer reads like `commitCellValue`, which writes without an edit session. `commitCellEdit` still works in 2.2 and warns once in development. <!-- row: commit-editing-name -->
- **Breaking:** a cell type `validate` function takes `(value, row, ctx)`, the shape of a column `validate`. Its `ctx` holds the rows of the write, as for a column, plus the column `options` and the grid `labels`. Before, it took `(value, row, options?)`, so a type rule could not see the other rows. Write `(value, row, { options, labels }) => …`. A 2.1 function reads the ctx as its `options`, so a bound such as `options.maxLength` reads `undefined` and the value passes. In development the grid warns once per grid and cell type whose `validate` declares a fourth parameter. <!-- row: cell-type-validate-ctx -->
- **Breaking:** every gate takes `(payload, ctx)` and gets its signal as `ctx.signal`, as `onBeforeEditStart`, `validateRow`, and `duplicateRow` do: `onBeforeDeleteRows`, `processPaste`, `processFill`, `processReplace`, `processImportRows`, the comment gates `canCreate`, `canEdit`, `canDelete`, and `canResolve`, the lookup `resolveLabels`, and the multi-select `onCreateChoice`. Before, the `signal` sat in the one payload argument. `payload.signal` still works in 2.2, also through a spread of the payload, and is removed in 3.0; its type is marked deprecated. The `ctx` is a plain `{ signal }` object. The `createRow` ctx is typed as `GateContext` plus its fields. Loaders such as `fetchComments` keep one object with `signal`. <!-- row: gate-ctx-signal -->
- **Breaking:** the pagination option types are named after their hooks, as in the other add-ons: `UseDataGridPaginationClientOptions` is `UseDataGridPaginationOptions`, and the fields of `UseDataGridPaginationServerOptions` move into `UseDataGridServerPagerOptions`. The old names stay as deprecated type aliases in 2.2. <!-- row: pagination-type-names -->
- Added a local `labels` override to six more add-ons, as comments, pagination, the status bar, and views have: `DataGridSortList`, `DataGridKeybindingsDialog`, `useDataGridFindReplace`, the export, import, and print buttons and `DataGridImportDialog`, `DataGridToolbar` for the search, filter menu, and columns menu inside it, `DataGridHeaderFilter` for its trigger, popover, and `filter-values-load-failed` message, and `DataGridContextMenu` for its menus and the header dropdowns inside it, their trigger labels included. `useDataGridImportPreview` takes `labels` for `columnFallback` and `checkFailed`. It merges over the grid `labels` of the same group.
- **Breaking:** `getRowClassName` takes one context object, `{ row, rowId, viewRowIndex, dataRowIndex }`, like `getCellClassName`. In 2.1 it took `(row, viewRowIndex)`. Write `({ row }) => …` for the old first argument. The type `RowClassNameCtx` is exported. The second parameter of `getRowId` and `duplicateRow` is named `dataRowIndex`, as in the other row callbacks. <!-- row: row-class-ctx -->
- **Breaking:** a plain header click sorts the column in every grid. In 2.1 it selected the column unless `totalRowCount` was set. A header drag and a group header click no longer select columns either. Ctrl+Space and the header menu still select a column. Set `headerClickBehavior="select"` for the old behavior. <!-- row: header-click-sorts -->
- **Breaking:** renamed two add-on label keys to the `*Failed` form of `comments.loadFailed`: `labels.lookup.error` and the lookup column `options.labels.error` are `loadFailed`, and `labels.comments.failed` and the `labels` option of `useDataGridComments` `failed` are `saveFailed`. Rename the keys in your labels. <!-- row: addon-failed-label-keys -->
- **Breaking:** renamed two CSS variables to the `--grid-` prefix: `--data-grid-comment-marker-inset` is `--grid-comment-marker-inset`, and `--presence-label-foreground` is `--grid-presence-label-foreground`. Rename them in your CSS. <!-- row: addon-grid-css-variables -->
- **Breaking:** the `options` of a `lookup` column read `request.row` as `never` unless you type them. In 2.1 the row was `any`. Type the options with your row, as `LookupOptions<Order>`, to read `request.row`. <!-- row: lookup-options-row-type -->
- Added `isPresenceHighlightEntry(value)` to the presence add-on: it checks a parsed peer message before `setPresenceHighlights`.
- **Breaking:** `applyImportOptions` throws when `mapColumn` answers with a promise. In 2.1 it returned the promise as the mapping. Answer with a plain value. The import dialog still awaits a promised `mapColumn`. <!-- row: import-map-column-promise -->
- **Breaking:** `buildExportRows` and the CSV export throw a `TypeError` when a cell type `toText` returns a value that is not a string. In 2.1 they wrote that value into the file. Return a string from `toText`. <!-- row: export-to-text-non-string -->
- Fixed `useDataGridUrlPagination` with an empty `pageSizeOptions` and no `defaultPageSize`: the default page size is 10, not `undefined`.
- Changed the add-on types to accept more: `buildImportedRows` takes `existingRows` of any row type, and `labelForAction` and `categoryForAction` take any action name. A `ColumnMap` reads its `tieBreaker` as a non-empty list.
- Changed the `db` option of `createKyselyGridQuery` to type `QueryExecutorProvider`, so any `Kysely` instance or transaction passes without `any`.
- `labels.filterOperators` takes a key per custom operator `id`, so a translated grid names its custom operators without rebuilding the columns. That text wins over the operator `label`.
- The empty search of a `multiSelect` editor says "No results", as the lookup editor and the grid do. It said "No matches".
- **Breaking:** the lookup and comments load failures end with a period: "Could not load options." and "Could not load comments.", as "Could not load rows." does. <!-- row: addon-load-failed-period -->
- **Breaking:** the comments add-on refuses a write on a read-only grid or thread with the reason `"readOnly"`, not `"read-only"`, so `onCommentRejected` and the core skip reasons use one name. Compare against `"readOnly"`. <!-- row: comment-reason-read-only -->
- Added the scopes `"checked-rows"` and `"ranges"` to `printGrid` and the print button, so a print takes the same `scope` as an export.
- Renamed `useStashedPager` of `data-grid-pagination` to `useDataGridStashedPager`, which returns `{ pager }` like the other pager hooks. `useStashedPager` stays as a deprecated alias.
- **Breaking:** the `onSkip` of `useDataGridHistory` reports rows that are not loaded with the reason `"unloaded-rows"`, not `"rows-not-loaded"`, as the row actions do. Compare against `"unloaded-rows"`. <!-- row: history-unloaded-rows -->
- The `+N` indicator of a `multiSelect` cell writes its count in the grid `locale`, as the editor does. It used Western digits in every locale.
- The `+N` indicator of a `multiSelect` cell lists the hidden labels in a tooltip while the cell has focus, and Escape closes it. Before, only a mouse hover showed them.
- Fixed a plain-text paste over the character ceiling: it now announces `labels.grid.tooManyCells` instead of doing nothing.
- **Breaking:** the `source` of `GridValidationErrorEvent` has the type of `DataChange["source"]`, so `onValidationError` names the `source` that an `applyCellUpdates` call passes, such as `"import"`. A `switch` that covers every 2.1 source and asserts `never` in its `default` no longer compiles. Add a `default` branch. `ApplyCellUpdatesOptions` is exported from `data-grid`. <!-- row: validation-error-source -->
- **Breaking:** every add-on `onError` receives the `GridErrorEvent` of the grid's `onError`, with the same `code`, `message`, and `retry`. This covers `useDataGridServerRows`, `useDataGridServerAggregate`, `serverAggregateRow`, `useDataGridViews`, and `DataGridExportButton`. The export event adds `format`. The raw error is `event.error`. The add-on `onError` runs on a microtask, like the grid's. One handler, such as `onError={(e) => toast(e.message)}`, now fits the grid and every add-on. <!-- row: addon-on-error-event -->
- **Breaking:** `DataGridImportDialog` and `DataGridImportButton` take `onError(event)` in place of `onImportError(error)`, like every other add-on. It gets an `import-failed` event for an `onImport` rejection, a throw in the default append, and a failed `checkImport`, in place of the grid's `onError`. A refused default append stays in the dialog. `onImportError` still runs in 2.2 when `onError` is unset, and warns once in development. Rename the prop and read `event.error`. <!-- row: import-on-error -->
- Added `onError` to `useDataGridComments`, the `lookup` column options, `DataGridHeaderFilter`, `DataGridFilterMenu`, and `useDataGridImportPreview`. Each gets the `GridErrorEvent` of its failures in place of the grid's `onError`. The comments send `comments-load-failed` without `onCommentFetchError`, and `comments-save-failed` without `onCommentRejected`.
- Added `emitAddonError(onError, store, event, fallback)` to `data-grid-sdk`: it sends an add-on failure to the add-on's own `onError`, else to the grid's, and runs `retry` one microtask after a handler calls it. The `retry` of `useDataGridServerAggregate` and `useDataGridViews` follows this rule too: it ran at once inside the handler.
- **Breaking:** renamed the `disabled` option of `useDataGridFill` to `enableFill`, like every other feature gate. Pass `enableFill: false` where you passed `disabled: true`. The old name does nothing now. <!-- row: enable-fill -->
- Added the `data-grid-async-validation-demo` item: the Async validation example shows its own grid with one async SKU check, where it showed the Validation example grid.
- **Breaking:** changed the default texts of `labels.contextMenu.pasteBlocked` and `clipboardFailed` to sentences with a period, such as "Clipboard access failed. Use Ctrl+C or Ctrl+X." <!-- row: clipboard-label-sentences -->
- **Breaking:** renamed the CSS variable `--data-grid-fallback-height` to `--grid-fallback-height`. It sets the height limit of a grid without a bounded height. Rename it in your CSS. <!-- row: grid-fallback-height -->
- Listed in the style contract every structural data attribute, the internal ones, and the CSS rules that a Content Security Policy without inline styles blocks.
- Fixed a change of the `locale` prop alone: the grid kept the labels and the locale of the first render, so a language switch at runtime showed stale numbers in labels and in the lookup, multi-select, and comments add-ons.
- Fixed the `dateTime` warning for a `Date` in a column without `valueType: "date"`: each grid logs it once, when a cell of the column renders. Before, only the first grid on the page logged it. A `Date` that only reaches `toDisplayText`, such as in a group, pivot, or tree label, an export, or the status bar, no longer warns.
- Changed a large import to pause between chunks as the export does, so a hidden browser tab does not slow it down.
- **Breaking:** five pointer-only gestures get default keys: `moveColumnTowardStart` and `moveColumnTowardEnd` (Shift+Alt+Left and Right), `widenColumn` and `narrowColumn` (Shift+Alt+End and Home), and `openCellMenu` (Shift+F10, so macOS has a key too). Shift+F10 on a focused column header opens the header menu, and with no menu mounted the browser keeps the key. The new action `addSort` (Mod+Shift+Alt+PageDown) adds the active column as a further sort level, like Shift+click on its header. Rebind or clear any of them in `keymap`. A plugin `keymap` that binds one of these keys (also `Mod+Shift+Alt+PageDown`) loses that binding, and development warns once. A Ctrl+Alt binding does not fire while AltGr is held, so AltGr text on a Windows layout is never read as a command. <!-- row: new-default-keys -->
- Added the fill add-on actions `fillSeriesDown` and `fillSeriesRight` (Mod+Alt+Enter and Mod+Shift+Alt+Enter): they read the first two rows or columns of the selection as the seed of a series, as the fill handle drag does. Mod+D and Mod+R still copy one row or column.
- The live region reads a column move and a column resize from the keyboard: `labels.grid.columnMoved(label, position)` and `labels.grid.columnResized(label, width)`, with the `LiveAnnouncementKind` values `"columnMoved"` and `"columnResized"`. `useDataGridAnnounce` does not take them.
- The shortcuts dialog lists the column move, column resize, add-sort, and cell menu keys only when the grid offers them: `enableColumnResize`, `enableColumnReorder`, a sortable column, and a mounted `DataGridContextMenu`.
- Fixed duplicate checkbox names in a tree or grouped grid: the marker checkbox is named from the view row (`Select row 3`), not from the position among siblings, so two rows no longer share a name.
- Fixed the axe `region` violation of the open `select` editor: its list is a named dialog.
- Added the `rejectionCount` and `onRejected` options of `useCommitGuard`: the guard re-arms itself when the editor's `rejectionCount` rises, so a custom editor needs no effect of its own. `onRejected` runs after the render in which the count rose.
- Fixed `setFilterState` with `filterJoin="or"`: the client view joined the filters with and, not with or.
- Added `detailHeight="auto"`, or a `detailHeight` function that returns `"auto"` for a row: the open detail row measures its content with a `ResizeObserver` and follows it. It takes 240 px until the first measure, and the grid keeps the measure of a closed row.
- Added `copyHeaders`: a copy or cut starts with one row of the column header texts, in the text and the HTML table. The default is `false`.
- Changed the row layout of a grid with variable row heights or open detail rows: a detail toggle or a row write that changes a few rows copies the offsets above the first changed row and shifts the offsets below the last one, in place of a read of every row. A toggle in the middle of 100,000 rows costs about half of a full rebuild (0.4 to 0.6 measured).
- Changed the grid store writes to be faster: one step of a selection drag at 100,000 rows takes 0.4 µs of store work, not 15.0 µs.
- Added `keepDetailsMounted`: the number of detail rows outside the window, or closed, that stay mounted and hidden, so a nested grid, a form, or a scroll position keeps its state. A row that leaves the view drops its detail, and the limit is 50. Default 0. It needs React 19.2 (`Activity`); an older React keeps none.
- **Breaking:** a paste that starts at one cell and runs past the last row adds the missing rows when `createRow` is set. The grid calls `createRow` for each new row, and the whole paste is one `onDataChange` change with the source `"paste"`: insert operations for the new rows, then update operations. One undo removes it. The `ctx` of `createRow` has `source`, `"insert"` or `"paste"`. Set `enablePasteNewRows={false}` for the old behavior, where the rows past the end are dropped. The grid adds no rows under a sort, a filter, groups, a tree, pages, or `totalRowCount`. An async hook holds the paste, and the rows land with the values. <!-- row: paste-adds-rows -->
- **Breaking:** the comments counter and the import row numbers of the check step read in the grid `locale`, so a `de-DE` grid writes "1.234". <!-- row: addon-number-locale -->
- Fixed numbers and list separators in default text: the comments announcements, the multi-select `+N`, and the dropped count of an imported view read in the grid `locale`. The `multiSelect` display text joins labels with the list separator of the column `locale` (`options.locale`, else the grid `locale`).
- Fixed the comments live region chord: it reads the key names of `labels.keybindings.keys` and the Apple glyphs, as the shortcut dialog does. It read "Shift+F2" and "Mod" in every language.
- Fixed the checkbox text in a group heading, a tree label, a header filter list, and a display export: it shows `labels.toolbar.filterValueTrue` and `filterValueFalse`, not "true" and "false". The clipboard and the default export keep "true" and "false".
- Added `labels.keybindings.close`, the name of the X button of the shortcuts dialog, and the import dialog uses `labels.io.close` for its X button. Both read "Close" before, from the dialog component, whatever the grid labels said.
- **Breaking:** typed and pasted text in a `date` column reads in the column or grid `locale` order: `03.11.2026` in `de-DE` is 3 November, as `03/11/2026` in `en-GB`. It read month first in every locale. Text that starts with a four-digit year reads year, month, day in every locale. A locale that writes the year first refuses year-last text such as `11/03/26`. A day or month name of the locale reads too (`11 März 2026`). Text that is not a real day in that order is refused, as `11.30.2026` in `de-DE`. A `date` column now takes the grid `locale` without a `displayFormat`, and keeps its ISO display. A `locale` in the column `options` also shows the medium date style. <!-- row: date-text-locale-order -->
- `checkSubtree` on a tree grid: a checked parent checks its descendants, also under a closed parent. A parent shows mixed while some of its kept descendants are unchecked; a custom `renderMarker` gets `isMixed`. On a local tree, delete, duplicate, copy, cut, clear, export, `getSelectedRows()`, and `onSelectionChange` take the whole checked subtree. On a server tree, delete and duplicate stay off, copy and export take the loaded rows, and cut and clear change nothing while a checked row has unloaded descendants (`labels.grid.checkedRowsUnloaded`, and `labels.statusBar.approximateUnloaded` on the status bar stats). A change of filters, join, or search never widens a check. On a server tree, `getSelectedRows()` returns mode `"tree"`.
- `data-grid-sdk` exports the types `TreeChecks`, `CheckDecision`, and `PivotView` of the read state, and `data-grid` exports `DetailCellMeta` and `CellClassNameReader`, so an add-on or a custom row names what `useDataGridSelector` and `DataGridCellProps` give.
- `duplicateRow` gets `ctx.parentId` in a tree: the id of the parent's copy when the same action copies the parent, else the source's parent id.
- `rowOperationTargets` returns `rowIds`, the ids a row action takes, when its source passes `data`, `viewIndex`, and `getRowId`, or `treeChecks` that check a row.
- **Breaking:** checks on a client tree follow the rows, not the view. A collapse keeps the checks of the rows it hides, and the header checkbox checks every row of the tree, also under closed parents. Delete, duplicate, copy, cut, clear, export, and `getSelectedRows()` take those rows too. Before, a collapse dropped the hidden checks and the header checked only the shown rows. Under `checkedRowsLifetime="across-filters"`, `selectAllMatching()` on a paged client tree now checks every row by id: `allMatching` stays `false`, and a row action takes the checked rows of the shown page, where it did nothing before. Without a filter or page, a row added after a header check comes in checked. A client tree without `checkSubtree` has no cap on checks. A filter or a page change still drops the checks it hides without `checkedRowsLifetime="across-filters"`. <!-- row: tree-checks-follow-rows -->
- `getRowHeight` and a `detailHeight` function get a third argument, `ctx: RowHeightCtx`. `ctx.rowHeight` is the px of a plain row, `rowHeight` or the density height. A change of it reads every row again, so heights built on it follow `density`.
- The cell menu of a tree parent has `expand-all` and `collapse-all`, as a group row has, named by the new `labels.grouping.expandAllRows` and `collapseAllRows`. A server tree has no `expand-all`.
- **Breaking:** `duplicateRows(ids)` copies every row it names, as `deleteRows(ids)` deletes it: a row under a closed tree parent, a row a filter hides, and a row on another page. It skipped a row outside the view before. <!-- row: duplicate-rows-closed-parent -->
- **Breaking:** the result of `selectAllMatching()` has the reason `"too-many-checks"`: under `checkSubtree` and a filter, `selectAllMatching()` changes nothing when the checks would pass 100,000 decisions. <!-- row: select-all-matching-check-cap -->
- **Breaking:** `DataGridSelectedRows` has a third mode, `"tree"`, for a server tree that checks whole subtrees: `{ mode: "tree", all, checkedIds, uncheckedIds, exactIds, mixedIds, count, spec }`. It carries no `ids` and no `excludedIds`. Code that reads the value stops compiling where it is exhaustive over the two modes: a `switch` on `mode`, or a narrowing such as `mode === "ids" ? ids : excludedIds`. This holds for every grid, also one that never sends mode `"tree"`. Give such code a case for `"tree"`: answer it with `parseTreeSelection`, or throw. <!-- row: selected-rows-tree-mode -->
- `query.selection` and `query.selectionPlan` of the query layer, and so every adapter, answer `unsupported` at `selection.mode` for a selection in mode `"tree"`, with the hint to read it with `parseTreeSelection` in your own handler. Before, they answered `invalid-request`. Other unknown modes still answer `invalid-request`.
- `parseTreeSelection(body, options)` of `data-grid-server` reads a selection in mode `"tree"` for your own handler: `all`, the four id lists, and the spec, which it checks with `parseServerSpec` and `options`. It throws `ServerSpecError` for a wrong shape, an empty id or one longer than 1,024 characters, or more than 100,000 ids in the four lists together.
- Changed the error of the default row id: it names the data index of the row and the first 20 keys of the row (never its values), so a missing `id` in 10,000 rows is easy to find. The row count check in `body.tsx` now starts with "Internal check failed (a gridcn bug):".

- **Breaking:** the `select` editor loads in a chunk of its own, so the first load of the grid no longer carries the select popup. The grid requests the chunk in idle time after the first editable `select` cell mounts, and not on a `readOnly` grid or a `readOnly` column. An edit that starts before the chunk is in shows the cell value as busy, and only Escape acts until the list opens: it ends the edit. In a test, wait for the list before the next key. A failed preload stays silent. A failed load during an edit ends that edit and goes to `reportError`, and the next edit loads the chunk again. <!-- row: lazy-select-editor -->
- Fixed the `multiSelect` editor reordering a stored list: a check sorted the whole list into choice order and dropped repeated values, so a check and an uncheck of the same choice wrote a changed list. The editor now adds the checked value at its choice position and leaves the other values as they are.
- Added `onCreateChoice` to the options of the `multiSelect` cell type: when the search text matches no label or value, the editor list ends with a "Create" option, and <kbd>Enter</kbd> or a click calls the function. It returns the new choice or `null`, also from a promise, and the editor checks the choice and shows it until `choices` holds it. A promise marks the search box busy, and its `signal` aborts when the editor closes. Paste, fill, and import never create a choice. New labels `create` and `removed`, and new types `MultiSelectChoice` and `MultiSelectCreateContext`.
- Added <kbd>Backspace</kbd> in the empty search box of the `multiSelect` editor: it unchecks the last value, and a live region reads "Removed" and its label (`labels.removed`). <kbd>Escape</kbd> still discards the whole edit.
- **Breaking:** changed the status bar note that names the cell cap: it is a tooltip on the `≈` sign and a screen reader note. Before, it was the `title` of the whole bar, which a screen reader could read as the bar name. <!-- row: status-bar-cap-title -->
- **Breaking:** fixed the default `labels.statusBar.hiddenChecked` text: `(+3 hidden)` read as nothing alone to a screen reader. It reads `(plus 3 hidden checked rows)`. <!-- row: hidden-checked-text -->
- The keyboard, keybindings, context menu, status bar, and global shortcuts demos set `aria-label` on their grid, so a copied demo has an accessible name.
- Fixed the shortcuts dialog: it listed Delete rows with `enableRowDelete={false}` and Move rows without a reorder marker, keys that do nothing there. It leaves them out.
- Fixed the shortcuts dialog: it listed Focus search without a search box, the group row keys without groups or a tree, Open column filter without a rendered header filter, and Open link without a link column. It leaves them out. A dialog opened by its `trigger` reads the cell menu and the header filter when it opens, not only when it mounts.
- Added `useDataGridHasSearch()` to `data-grid-sdk`: it is `true` while a search box registered with `useDataGridFocusSearchRegistration` is mounted.
- Added a custom `isStaff` operator and a seniority `filter.compare` to the filter operators demo, and an "Open to level 1" button (`expandToDepth`) to the row grouping demo.
- Fixed the copy-paste samples of the sort, filter, and search pages and of the client pagination page: each grid root now has an `aria-label`, and the level select of the row grouping sample has one too. They rendered every grid as "Data grid".
- Added an accessible name to `DataGridToolbar`: the frame is now a `group` named by `labels.toolbar.toolbarAriaLabel` (default `"Grid toolbar"`) or by an `aria-label` prop. It was a plain `div`. It does not claim `role="toolbar"`, since the grid does not move focus in it with the arrow keys.
- Added `Date` and ISO date text support to the `min` and `max` reducers of group rows and pinned rows: they skip invalid dates and give the earliest or latest value as it was, a `Date` for a `Date` and the text for the `date` and `dateTime` cell types, where they skipped every date before. `sum` and `avg` still skip dates, and a pivot cell still reads numbers only. A server grid answers `min` and `max` of text and instants from the database, so the named client and server difference narrows to decimal strings.
- Added `createFilterTreeMatcher(filters, { getText, optionsOf })`, built on the grid's own filter test, and exported `FilterMatcherOptions`: it tests a whole `FilterNode[]` tree, with groups, `or` joins, and `not`, against your own rows, where `createFilterMatcher` took one `FilterSpec`.
- Fixed the `match` of a custom filter operator getting no column `options`: it now gets them as a third argument, as `filter.match` does. It still reads the cell text, and `filter.match` reads the raw value; both JSDoc blocks and the filtering page say so.
- The async-gates demo reads the pasted column from the new `columnIds` of `processPaste`, in place of the declared column order that broke after a column move, hide, or pin. The io, history, validation, cross-field, and async-gates demos seed their rows once at module scope, so a copy of them does not rebuild the seed on every render.
- The import dialog matches a header such as `first_name` or `ZIP-code` to the column `First name` or `ZIP code` when no exact match exists. An exact match, ignoring case, still wins.
- With the fill add-on, <kbd>Ctrl</kbd>+<kbd>D</kbd> and <kbd>Ctrl</kbd>+<kbd>R</kbd> leave the key to the browser when nothing would fill: over one row or one column. A read-only grid keeps the keys. Before, the grid took the key and the page did not reload or bookmark.
- `processPaste` receives `columnIds` and `rowIds`, the ids of the columns and rows that the pasted block covers from `target`, so a rewrite can act per column after a reorder, a hide, or a pin.
- `DataGridPrintButton` takes `onError(event)`, as `DataGridExportButton` does. The event is a `print-failed` `GridErrorEvent` with `retry`. Without it, a failed print still goes to the grid `onError`.
- **Breaking:** `ExpandedState` takes two more modes. `{ mode: "depth", depth, ids }` opens the groups and tree parents at `aria-level` `depth` or less, and `{ mode: "rule", ids }` opens the ones for which the new prop `isExpandedByDefault({ rowId, row, level })` returns `true`. As before, `ids` lists the rows that differ from the mode. Rows that arrive later follow the mode, and the server render shows the open rows, so "open the first level" needs no ids from the app. With `isExpandedByDefault` and no `expanded` or `defaultExpanded`, the grid starts in mode `"rule"`. `useDataGridServerRows` takes both modes and `isExpandedByDefault`, and asks only for the lists of the open rows in the rendered rows; mode `"expanded"` stays refused there. Detail rows read the two modes as collapsed and warn in development. A `switch` on `mode` needs the two new cases. <!-- row: expanded-rule -->
- Added <kbd>Space</kbd> to the keys that open and close a row from a cell that cannot be edited: on the detail toggle cell and on a tree parent, <kbd>Space</kbd> works like <kbd>Enter</kbd>. An editable cell keeps <kbd>Space</kbd> for the edit, a checkbox cell for its toggle, and <kbd>Shift</kbd>+<kbd>Space</kbd> still selects the row.
- Added `onCellKeyDown` on the grid and on a column: it runs once for each key that reaches the grid, also during an edit, with the action the grid runs for the key. Its `ctx.cell` has the `CellCtx` shape of the mouse callbacks, and is `null` on a header, a group row, an unloaded row, or without an active cell. Return `false`, and the grid runs nothing and calls no `preventDefault`. The column hook runs first. A throw is reported once for each grid and column, and a promise logs one development warning.
- **Breaking:** a `commands` entry whose `when` returns `false` no longer swallows its key. Outside an edit session, the key runs the built-in action of the same name. In the grid, a command with another name also passes the key to the next action bound to it. Only without one does the browser get the key. Before, the key did nothing in the grid, so a `when` could not leave a built-in to other columns. On a `readOnly` grid, <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>D</kbd>, <kbd>R</kbd>, <kbd>Z</kbd>, and <kbd>Y</kbd> of the fill and history add-ons stay with the grid and write nothing, where the browser bookmarked or reloaded the page before. <!-- row: command-when-falls-through -->
- Added `valueType: "date"` to the options of the `dateTime` cell type: an edit, a paste, a fill, an import, and a replace store a `Date` in place of the ISO text, and undo restores the `Date`. The value type of the cell is `string | Date | null`. A `Date` in a column without the option logs one development warning per grid when a cell of the column renders. The warning names `valueType: "date"`.
- Fixed the rows past the browser height limit: they were out of reach by scrolling. A grid of 1,000,000 rows at 36 px showed no row past about 932,000 in Chromium, and Firefox gave the grid no scroll range. When the rows need more than 15,000,000 px, the grid scales its scroll range to 15,000,000 px: a wheel or touch scroll moves the rows 1:1, the scrollbar maps to the rows in proportion, and Ctrl+End and `api.scrollTo` reach every row. Below 15,000,000 px nothing changes. The new `enableScrollScaling={false}` keeps the native scroll range of the browser; it saves 0 B of download. A plugin that scrolls the grid by a step calls the new `scrollContentBy` of `data-grid-sdk`; the fill handle, range, and row reorder autoscroll use it. See [Scroll scaling](https://gridcn.vercel.app/docs/performance/scroll-scaling).
- Fixed `DataGridSearch` ignoring a width in `className`: the input group had a fixed `w-72`. The root now carries `w-72`, and a `w-*` class in `className` replaces it.
- Added the `pivot` URL param to `DataGridUrlState` and `useDataGridUrlState`, written with the `group` part, so a reload or a shared link restores the pivot column next to `groupBy`.
- Added the function form of `defaultFilterJoin`, so a saved top-level join (such as `or`) restores from `localStorage` like the other seeds, and the remember-filters recipe now restores it.
- **Breaking:** `DataGridUrlState` and `useDataGridUrlState` keep a sort, group column, or filter on a hidden column when they read the URL. Before, they dropped it, so a reload or a shared link showed other rows than the grid that wrote it. This reverses the earlier rule that a link cannot sort, group, or filter by a column the grid excludes. To exclude a column from links, set `sortable`, `filterable`, or `groupable` to `false` on it, not `hidden`. A shared view file of the saved views add-on still drops specs on a column it hides. <!-- row: url-state-hidden-columns -->
- Added development warnings for input the grid drops without a sign: a `groupBy` id that is unknown, not groupable, repeated, or past four levels; a `pivot.columnIds` list with more than one id; a pivot with no built-in `aggregate`; and a filter group nested past the depth limit.
- Fixed the import dialog: a `processCellFromClipboard` that the import falls back to now gets `ctx.signal`, the footer shows `labels.io.close` (new, "Close") in place of Cancel once the rows are written and the build cleared cells.
- **Breaking:** the import button of a grid without a default append stays clickable, dimmed, and opens the dialog that shows the reason, in place of a disabled button that only had a `title`. <!-- row: import-button-enabled -->
- `maxWriteCells` sets the cap of a copy and a paste too, not only of <kbd>Delete</kbd> and a fill, and `Infinity` lifts all four. A copy or a paste over the cap keeps the first rows, as before, and now reads the new `labels.grid.clipboardTruncated` in the live region in a production build too (kind `"clipboardTruncated"`). The size limits of pasted text and HTML stay at 51,200,000 and 16,000,000 characters. The default stays 200,000. The development warnings name `maxWriteCells`, not `MAX_COPY_CELLS` and `MAX_PASTE_CELLS`, which `use-grid-clipboard` no longer exports.
- **Breaking:** fixed the `data-keybindings-action` value of the copy, cut, and paste rows of the shortcuts dialog: it was the translated label, so a test or style hook broke in another locale. The value is `nativeCopy`, `nativeCut`, or `nativePaste`. <!-- row: keybindings-native-action -->
- Fixed the shortcuts with <kbd>Ctrl</kbd> or <kbd>Cmd</kbd> and a letter, such as Select all, Undo, and Find, on a Cyrillic, Greek, or Hebrew layout. The browser reports the typed letter there, so the key matched nothing. A letter binding now also matches the key at the same physical place when the typed letter is not an ASCII letter and <kbd>Alt</kbd> is not held. Layouts whose letter keys type ASCII letters, such as AZERTY, match as before. On Turkish F or BÉPO, a key that types `ğ` or `é` also matches the binding for its physical place.
- Added the `data-grid-keep-selection` attribute: a press inside an element that carries it keeps the cell range, so an outside button that exports the selection or calls `getSelection()` still sees a cell range. Before, any press outside the grid cleared the range before the click handler ran.
- Added `labels.grid.longTextTooLong`, the message of a `longText` cell over its `maxLength`, which was English text in code. A cell type `validate` receives the grid labels as `ctx.labels`.
- **Breaking:** `labels.views.overLimit` receives the limits of a view as a second argument, `limits`, and its default formats them in the grid locale: a `de-DE` grid reads "1.000", not "1,000". A label that takes only `part` still works. Code that calls the label itself passes `limits`. <!-- row: views-over-limit-label -->
- **Breaking:** `labels.views.limit` is a function that receives the view limit, not a string with 50 written into it, so a translation and a changed limit stay in step. A string `limit` label becomes `(max) => ...`. <!-- row: views-limit-label -->
- Added `labels.lookup`, `labels.multiSelect`, and `labels.dateTime`: the strings of every lookup, `multiSelect`, and `dateTime` column of a grid in one place. The `options.labels` of a column still wins. The cell `moreCount` reads the grid layer too. The lookup missing-character count and the multi-select checked count read in the grid `locale`.
- Fixed the cell flash under `prefers-reduced-motion: reduce`: it played anyway. It is off there, as the loading skeleton and bar already were.
- Documented the loading bar and cell flash under a Content Security Policy without inline styles: their keyframes sit in inline `<style>` elements, and the loading-state page now gives the CSS to add to a global stylesheet.
- Fixed `error={false}`, such as `error={query.isError}` while the query has no error: it showed the error state. A `false` value now means no error, as `undefined` and `null` do.
- Fixed a `density` string that is not a preset, such as one read from storage: the row and header height became `undefined` and broke the layout. It takes the default heights, and development builds warn once.
- **Breaking:** removed `labels.contextMenu.deleteRow` and `duplicateRow`. The context menu never read them; it reads `deleteRows(count)` and `duplicateRows(count)`. The German sample of the labels guide set `deleteRow` and changed nothing, and now sets `deleteRows`. <!-- row: dead-row-labels -->
- Added the docs examples Tree data example, Detail rows example, and Row heights example, and added tree data, detail rows, row heights, grouping, and pivot to the task finder and `llms.txt`. The README and the install picker list the comments, multi-select, date-time, and query-layer add-ons.
- Fixed the announcement of tree parents that failed to load in a grid with another `locale`: it joined the names with `, ` and appended the import label `io.checkAndMore`. It joins them with `Intl.ListFormat` in the grid `locale`, and the new label `labels.grouping.loadFailedMore(names, count)` names the rest.
- Added `labels.keybindings.keys`, the shown names of keys such as `Ctrl`, `Shift`, `Space`, `Enter`, `Delete`, and `PageDown`, by their English name. The shortcuts dialog, the context menu, and the clipboard hints of the context menu read it, so a German grid can show `Strg` and `Entf`. `formatShortcut` takes the map as its third argument. A key the map leaves out shows its English name, and the macOS glyphs and the arrows stay.
- **Breaking:** fixed default labels that printed raw numbers in a grid with another `locale`: the search counter, the filter and sort move announcements, the row marker names, the row move announcement, the import column fallback name, the find and replace position, and the file size of the import dropzone. They format every number with the grid `locale`, so `de-DE` reads "Row 12.345 moved to position 1.234 of 12.345" and "up to 1,5 MB". In `en-US`, the capped search counter reads `1/1,000+` and large numbers get group separators. Update a test or snapshot that asserts the old text. <!-- row: label-number-format -->
- Added `CELL_INPUT_CLASS`, `useRejectDraft`, `useCellTextInsets`, and the type `CellTextInsets` to the `data-grid` entry point, so a custom editor can look like the built-in ones, show a refused draft, and open a popover over the cell text.
- Added `min` and `max` to the options of the `dateTime` cell type. Typed, pasted, filled, and imported text outside them is refused, as in a `date` column.
- Fixed a `date` column that showed the previous day in a zone east of UTC when `displayFormat` named a `timeZone`, and on a day that a zone skipped, such as 2011-12-30 in Apia. The cell now formats the stored day in UTC, so it shows that day in every zone. A `timeZone` in `displayFormat` is ignored, and an invalid one no longer falls back to the ISO text.
- **Breaking:** blank text typed, pasted, filled, or imported into a `url` cell stores `null`, like the other built-in types. Before, it stored `""`, so a cleared column held two empty values. <!-- row: url-blank-null -->
- **Breaking:** `onValidationError` reports a pasted or filled cell whose `fromText` refuses the text, such as `abc` in a `number` cell, with the message `labels.grid.editorTextRejected`, so a translated grid shows translated text. The `rejected` and `flagged` messages of an import carry the same label, and `buildImportedRows` takes it as the option `unreadableMessage`. Before, the message was the English `The text could not be parsed`. A `rejectText(message)` in `fromText` still gives its own message. <!-- row: unreadable-text-message -->
- Fixed an edit of a `dateTime` value on the later side of a repeated hour, such as `2026-10-25T01:30:00.000Z` in Berlin: a changed draft in that hour moved the value one hour back to the earlier side. The editor keeps the offset of the value it replaces.
- **Breaking:** a `number` column with `format` or `locale` reads pasted and imported text in the group and decimal symbols of its locale first, as the cell shows it. The editor shows and reads the plain number first, so an edited `12.555` stays 12.555. On a `de-DE` column, `1.234` stores 1234; before, it stored 1.234, so a paste of the shown text of 1234 wrote another number. On an `en-US` column, `1,234` stores 1234, where it was refused as ambiguous, and `−5` reads as -5. So that copy text never reads as another number, the copy, export, and fill text of such a column ends a value such as `1.234` with a zero (`1.2340`) where the locale groups with `.`. Fill and import text that is not the file's own read the plain number only. A column without `format` and `locale` reads as before. <!-- row: number-locale-text -->
- **Breaking:** fixed the calendars of the `date` editor and the `dateTime` editor in a grid with another `locale`: they showed English month and weekday names, started the week on Sunday, and named their buttons in English. They name the month, the weekdays, and the days through `Intl` in the column `locale`, else the grid `locale`, and start the week on the first day of that locale where the browser reports it. The new labels `labels.grid.calendarPreviousMonth`, `labels.grid.calendarNextMonth`, and `labels.grid.calendarDay` name the buttons. <!-- row: calendar-locale-names -->
- Fixed a `headerHeight` of `NaN`, 0, a negative number, or `Infinity`: the header track took that value and the header collapsed or broke the layout. Such a value takes the density height, as `rowHeight` does.
- Fixed duplicating many selected tree rows: the time grew with the square of the row count (160,000 rows took 11 s), and a selected chain of 30,000 levels failed with a stack overflow that the grid reported as an error of `duplicateRow`. The copies now take linear time at any depth.
- Fixed a `pageSize` of `NaN`, 0, a negative number, or `Infinity`: the grid showed no rows, or one row per page. Such a value counts as unset, so the grid shows every row, and `useDataGridPagination` and `useDataGridServerRows` use the first of `pageSizeOptions`. A column `width`, `minWidth`, or `maxWidth` that is not a finite number of 0 or more, and a `flex` of `Infinity`, no longer give `NaN` widths. `windowSize` of the page numbers is capped at 100. The grid warns about none of these.
- Fixed the memory of `onColumnLayoutChange`: the grid kept one layout per change with no limit. It keeps them only while `columnLayout` is controlled, and at most 32.
- **Breaking:** a paste repeats the pasted block down and across the selected range when the range is a whole multiple of the block in both height and width. Before, only a single row repeated, and only down; a block of two rows pasted into four selected rows landed once. A single row still repeats down a range of any width, a block with rows of different lengths lands once, and the repeat stops at `maxWriteCells` cells, 200,000 by default. <!-- row: paste-tiling -->
- **Breaking:** a CSV or TSV import drops the `'` that the formula guard of a CSV export puts in front of formula-like text, so an exported file imports with its original values. Before, `=1+1` exported as `'=1+1` and imported as `'=1+1`. The guard, also for copy, covers a leading LF and the full-width `＝`, `＋`, `－`, and `＠`, and adds one more `'` to text that already starts with `'` before a formula. A CSV export quotes every field with `;` or TAB, so a spreadsheet that guesses another delimiter keeps the field whole. `sanitizeFormulas: false` still writes the raw text. <!-- row: csv-formula-guard -->
- **Breaking:** <kbd>Delete</kbd> and a fill that cover more than 200,000 cells write nothing. Before, they wrote every cell, and a whole-grid selection of a large grid could stall the tab: the work and the memory grew with the cells. The cap runs before any text or write is built, a fill counts its source and its target, and a selection of exactly 200,000 cells still works. A refusal warns in development, and the live region reads `labels.grid.tooManyCells`. The new prop `maxWriteCells` sets the cap, and `maxWriteCells={Infinity}` lifts it. <!-- row: max-write-cells -->
- **Breaking:** `useDataGridServerRows` writes only the cells of a user change (an edit, paste, fill, clear, undo, or redo) onto a row that a page or a block replaced after the change was made. Before, it wrote the whole row the change was made on, and the values that the page brought for the other cells went back. A change on the row it was made on, and a change whose cells do not rebuild its row from `prev`, such as a `commitChange` that sets other fields too, still write their whole row. A push worked this way before. <!-- row: server-rows-replaced-row -->
- **Breaking:** an `onDataChange` or `plugins` prop after the `useDataGridState` spread joins the prop of the hook, as it does for `useDataGridServerRows`. The hook handler runs first, then yours, and the plugins of the hook stay first. Before, the prop replaced the hook's: an `onDataChange` of your own left `grid.data` with the old rows, and a `plugins` prop of your own removed undo. A call of `grid.onDataChange` in your handler still works. Because the hook handler runs first, a handler that held back its call of `grid.onDataChange` to refuse or confirm a change no longer stops the write. Refuse such a change before the write, in a gate such as `validate` or `processPaste`, or keep the rows in your own `useState` with `useDataGridHistory`. The join needs the spread: a grid that gets only the `data` of a hook, such as a read-only preview, joins nothing, also for `useDataGridServerRows`. `useDataGridState` now holds a copy of the rows you pass, and in development the grid warns once when the `onDataChange` of a spread hook comes with a `data` array that the hook did not return. <!-- row: state-spread-join -->
- **Breaking:** `InteractionLayout` of `data-grid-sdk` takes `rowGeometry: RowGeometry` in place of `rowHeight: number`, so a plugin that resolves pointer positions or scrolls a cell into view follows variable row heights. Read the store's `rowGeometry` with `createDataGridSelector` and pass it. `RowGeometry` is a type export of `data-grid-sdk`. <!-- row: interaction-layout-row-geometry -->
- **Breaking:** a grid inside a grid, and any widget inside a `[data-grid-detail]` element of a grid, keep their keys, clicks, double-clicks, context menus, and clipboard events to themselves. The outer grid ran its command for these events before, so a key in a nested grid moved the outer cursor. Now only an event whose nearest grid root is the outer grid, outside its own detail element, reaches its handlers. Plugins that listen on the outer root for events of a nested grid must listen on the nested grid. `isOwnEvent` of `data-grid-sdk` gives the rule. <!-- row: nested-grid-events -->
- **Breaking:** `OverlayPluginCtx` has a new required member `rowTracks(rect)`: one `{ gridRowStart, gridRowEnd, marginBlockEnd? }` per run of data rows of the rect, cut after each open detail row. Spread each into the style of one painted part. A plugin that places by `rect.y - windowStart + 1` still hits the right rows but paints over open detail rows. A hand-built ctx passed to `OverlayRect` needs `rowTracks`. <!-- row: overlay-row-tracks -->
- **Breaking:** `DataGridReadState`, the type of `api.store.getState()` and of the plugin store, leaves out the internal slots of the store: the `*Controlled` flags, `selectionPointer`, `rowRangeGesture`, `lastHighlightedRow`, `lastHighlightedCol`, `selectAllStage`, `editingRejectionCount`, `searchMatchSet`, `serverGroupLayout`, and `rowIdentityVersion`. These slots are engine details that a patch release can change. The type is an allowlist: a field the store gains stays out until it is listed. It also leaves out every `on*` callback of the props and the callback props that plugins and `api.store` readers do not need: `processPaste`, `processCellForClipboard`, `resolveSaveConflict`, `renderDetail`, `isExpandedByDefault`, `getParentId`, and the `default*` seeds. `useDataGridSelector` still reads `renderDetail`, as the keybindings dialog and the pinned rows do. `serverHeld` is no prop of `DataGridSyncProps`; only `useDataGridServerRows` sets it, and the state keeps it readable. Read `selectionPointer` from `OverlayPluginCtx`, and the controlled props from your own state. Read the plugin menu items with `useDataGridPluginCellMenuItems()`, and `data-grid-sdk` exports the `ResolvedPlugins` type and the types of its parts. <!-- row: read-state-internal-slots -->
- **Breaking:** `parseWithHook` of `data-grid-sdk` takes `{ scope, aborted? }` as its 4th argument in place of `warnOnce`. A throw or a rejection of the hook goes to `reportError` once per `scope`, where 2.1 called `warnOnce` in development. `aborted` returns `true` for a run that was cancelled, so its late rejection reports nothing. A 2.1 call that passes `warnOnce` fails to compile. <!-- row: parse-with-hook-options -->
- **Breaking:** `isColumnReadOnly` of `data-grid-sdk` takes the store state as its 3rd argument, as in `isColumnReadOnly(column, row, state)`. A throwing `readOnly` reports to `reportError` once per grid and column, where 2.1 reported once per column object. An inline `columns` array then reported again after each render. A 2.1 call with two arguments fails to compile. <!-- row: is-column-read-only-state -->
- **Breaking:** `aborted` and `watch` of a `GateRun` of `data-grid-sdk` are read-only. Before, a plugin could set both, and `run.aborted = true` did not abort a `signal` that was already read and did not tell the gate tracker. Call `gates.abortRun(run)` to abort a run, and pass the watch to `gates.hold(run, watch)`, which takes it as a new optional argument. <!-- row: gate-run-read-only -->
- **Breaking:** `buildGroupView` of `data-grid-sdk` takes the open test that `expandedTest` returns, in place of the `ExpandedState`. The test takes `(id, level, row?)`, where 2.1 took `(id)`, because modes `"depth"` and `"rule"` need the 1-based level of the row. A 2.1 call fails to compile, and at run time `buildGroupView(input, expanded)` throws a `TypeError`. Call `buildGroupView(input, expandedTest(expanded))`, and pass the level when you call the test. `data-grid-sdk` exports its type, `OpenTest`. The 2.1 `data-grid-server` add-on fails to compile on the 2.2 core, so update it with the core. <!-- row: build-group-view-open-test -->
- **Breaking:** the default key of `scrollActiveIntoView` moves from Mod+Enter to Mod+Backspace, and Mod+Enter opens or closes the detail row (`toggleDetail`). To keep Mod+Enter for scrolling, pass `keymap={{ scrollActiveIntoView: ["mod+Enter"], toggleDetail: [] }}`. Your binding wins the tie on its own; `toggleDetail: []` removes the shared key and its development warning, and turns off Enter on the toggle cell. <!-- row: scroll-active-chord -->
- **Breaking:** a saved view groups only a grid with `groupBy`, `defaultGroupBy`, or `onGroupByChange`, and such a grid warns once in development when it skips the `groupBy` of a view. Before, opening or importing a view with `groupBy` turned any grid into group rows, also a tree. Pass `defaultGroupBy={[]}` to let views group the grid. <!-- row: views-group-gate -->
- **Breaking:** PageUp and PageDown move one data viewport (the viewport without the header and pinned bands) on every grid. PageUp lands on the first row at or below that point, so both directions move the same rows. Shift+PageUp and Shift+PageDown on checked rows take the same step. <!-- row: page-step -->
- **Breaking:** in a `renderCell` control, Escape returns the focus to the cell and keeps the selection, and Tab and Shift+Tab move to the next or previous control of the same cell, also one with `tabIndex={-1}`. In 2.1, an input kept Escape, Escape on a button cleared the selection, and Tab followed the order of the browser. To keep Escape or Tab in the control, call `event.preventDefault()` in its `onKeyDown`; to leave Tab to the order of the browser, call `event.stopPropagation()` for Tab. Also, on a cell that cannot be edited, such as in a `readOnly` grid, Enter or F2 now moves the focus to the first control of the cell, so a second Enter presses a button there; in 2.1, the keys did nothing. On the tree cell of a parent row and on the detail toggle cell, Enter opens or closes the row instead. To turn this off, unbind the key from `edit` in `keymap`; the key then starts no edit either, and Enter on the detail toggle cell does nothing. <!-- row: cell-control-keys -->
- **Breaking:** in the `date` popover, and in the lookup popover while it shows Retry, Tab on the last control goes back to the first one. In 2.1, it left the popover and closed the editor. Press Escape to close the editor. <!-- row: popover-tab-wrap -->
- **Breaking:** flex column widths round per column edge, so each edge is at most half a pixel from its exact share. Where the free width does not divide evenly, the spare pixel can go to another flex column than in 2.1. A test or a visual snapshot of exact widths must expect the new pixel. <!-- row: flex-width-rounding -->
- **Breaking:** an import into a column with a currency or percent `format` passes the column options without `format` and `locale` to `fromText` for every cell that is not the file's own text: a number cell of a workbook, a row that `processImportRows` or `parseFile` rebuilds, and other text that a hook passes to `ctx.fromText`. This also applies to a custom cell type. A custom `fromText` that needs the locale or the format reads them from its own option names, such as `options.parseLocale`, or the hook keeps the rows that it does not change. <!-- row: import-format-options -->
- **Breaking:** on a column whose Standard Schema `validate` returns a promise, `commitCellValue` and a checkbox toggle write after the schema answers, and refuse the value on issues. In 2.1 they wrote at once and ignored the answer. Read the written value in `onDataChange`, which fires after the answer. A refused toggle fires `onValidationError` with `source: "edit"`. <!-- row: async-schema-direct-writes -->
- **Breaking:** with controlled `data`, an `onDataChange` that skips its setter for a write that lands before the previous write renders leaves that write in the grid, also after later renders, and the next write that the app takes carries it into the app's array. In 2.1, the grid dropped it at the next render. To refuse a write, set a new array, such as a copy of your current rows: the grid then shows that array, in 2.1 and in 2.2. A single skipped write still drops at the next render, as in 2.1. <!-- row: controlled-data-late-echo -->
- **Breaking:** the grid and its add-ons read `process.env.NODE_ENV` directly, as React does, so a production build drops their development warnings and most of the warning text: about 26 kB less script (9 kB gzipped) in the grid chunk of the docs site, which holds the grid and its add-ons. In 2.1 the check sat in a `try`, and most warning text was passed to a helper before the check, so both stayed in the production build. Development builds show the same warnings as before, once each. A build that does not replace `process.env.NODE_ENV` and has no `process` global now throws on mount or import (`defineColumns` reads it at import time), where 2.1 showed the development warnings. Next.js and Vite replace it, and React needs it too. Server-side files need a `process` global; Node, Bun, and Deno have one. `isDev()` itself behaves as in 2.1. <!-- row: node-env-required -->
- **Breaking:** the `text`, `number`, `url`, and `longText` editors, Enter in the `date` editor, an editor built on `useCellEditor`, and a `commit()` of a custom editor without an earlier `onChange` write nothing when the user changed nothing. Enter, Tab, and a click outside still end the edit and move the active cell, and `onEditEnd` reports `commit`, but no validation runs, neither the column `validate` nor `validateRow`, no `validationMode: "warn"` flag is set, and no `onDataChange` or `onSave` fires. In 2.1 such a close wrote the opening value as the editor read it back: `""` over `null`, a number rounded to `decimals`, a `url` without its outer spaces, or the result of the `toValue` of a `useCellEditor` codec, and a `validate` that refused the stored value kept the editor open. Write stored values in their normal form with `updateCells`. <!-- row: untouched-editor-close -->
- **Breaking:** the `getRowId` that `useDataGridState` returns keeps one identity for the life of the hook and calls the `getRowId` you passed last. An inline `getRowId`, as in the docs example, gave a new function on each render, so the grid read every row id again and rebuilt its id map on each render. A `getRowId` that gives other ids for the same rows now needs a new `key` on the grid. <!-- row: state-stable-row-id -->
- **Breaking:** the `date` type rejects text that names no real day or a day outside `min` and `max`, such as `31.12.2026`, `tomorrow`, or `2026-02-30`. Before, `fromText` returned `null`, so a paste or an import emptied the cell without a report. A paste keeps the value and reports the text to `onValidationError`, an import counts the cell as rejected, and <kbd>Enter</kbd> in the editor keeps it open with the cell error. Blank text still empties the cell. <!-- row: date-unreadable-text -->
- **Breaking:** the `checkbox` type reads `false`, `0`, `no`, `off`, and blank text as `false`, and rejects other text. Before, any text outside `true`, `1`, `yes`, `x`, and `on` wrote `false`. A paste keeps the value and reports the text to `onValidationError`, and find and replace skips the cell. <!-- row: checkbox-unknown-text -->
- **Breaking:** a click outside the `date` editor commits typed text that names a day, as the `longText` and `date-time` editors do. Before, it dropped the typed text. Text that names no day is still dropped. <!-- row: date-outside-press -->
- Fixed an editor whose typed text the cell type refuses, such as `abc` in a `number` cell: the editor stayed open with no error. The cell gets `aria-invalid` and an alert with the new label `labels.grid.editorTextRejected`, or the message of `rejectText(message)`, and `onEditRejected` fires, as for a `validate` rejection. The popup of the `date` and `longText` editors covers the alert, as it covers the alert of a `validate` rejection; a screen reader still announces it. This holds for the built-in editors and every editor built on `useCellEditor`.
- Fixed type-to-replace in the `date` and `longText` editors: the typed key was lost, and the next keys were appended to the old value. The editor opens with the typed key, as the other editors do.
- Fixed column autosize, also `autosizeOnMount`, with a throwing `accessorFn` or `toDisplayText`: the throw left the measure, and on mount it unmounted the grid. The cell measures as empty or as its raw text. The first throw goes to `reportError`, once per grid and column for an `accessorFn` and once per function for `toDisplayText`.
- Fixed a copy or cut with a `processCellForClipboard` or an `accessorFn` that throws for one cell: the clipboard stayed empty, and the throw went uncaught. That cell copies the text of its cell type, or empty text for a throwing `accessorFn`, the other cells copy as usual. The first throw goes to `reportError`, once per grid and column for an `accessorFn` and once per function for `processCellForClipboard`.
- Fixed Paste in the context menu, and `pasteFromClipboard` of `useDataGridClipboard` in any component that unmounts: when the menu closed while an async schema, `processPaste`, or `resolveTexts` held the paste, the paste was dropped without a word. The paste lands, and a menu paste and a keyboard paste supersede each other like two keyboard pastes.
- Fixed `applyChange` with an insert whose `index` is negative or `NaN`: two such inserts took one place, and a row was lost. Such an insert puts the row first.
- Fixed an editor popup that a rejection opens again in a grouped grid (role `treegrid`): it left the focus on the grid element. It takes the focus as in an ungrouped grid. The `dateTime` editor of `data-grid-date-time` does the same.
- Fixed a `labels` object parsed from JSON with a `__proto__` key: the key replaced the prototype of the merged labels. The grid skips it.
- Fixed the `openLink` key and the Ctrl or Cmd plus Arrow jump on a cell whose `href` or `accessorFn` throws: the throw left the key handler. The link stays closed, the jump reads the cell as empty, and the first throw of each function goes to `reportError`.
- Fixed a cell editor on a column whose Standard Schema returns a thenable that is not a native `Promise`: the editor committed at once and did not wait for the answer. It waits as for a `Promise`.
- Fixed a paste of an HTML table with a `rowspan` cell past the end of a shorter row below it: the span reached one row too far and shifted a later row by one cell.
- **Breaking:** fixed the shortcut label of the `cancel` action: it read "Cancel edit", but the action clears the selection, and an editor handles its own Escape. `labels.keybindings.actions.cancel` reads "Clear selection". The shortcut sheet of `data-grid-keybindings` lists it under Selection, not Editing. <!-- row: cancel-action-label -->
- Fixed a custom `Editor` that calls `onChange` in a layout effect on mount: the grid reset the value afterwards, so a commit wrote nothing. The value stays.
- Fixed sorting from the keyboard: a grid without `renderHeaderMenu` had no key that sorts a column. In such a grid, Shift+Alt+ArrowDown (`openColumnMenu`) cycles the sort of the active column, as a header click does with `headerClickBehavior="sort"`; a `sortable: false` column keeps its sort. To turn the key off, pass `keymap={{ openColumnMenu: [] }}`.
- Fixed `renderGroupLabel` on the `DataGrid` wrapper: the wrapper never passed it to the root, so the group rows kept the default label. `DataGrid` passes every root prop to the root.
- **Breaking:** the query layer answers a value of a `decimal` column without `scale` that the database sends as text with more than 15 significant digits as that text, in rows, group keys, and pivot keys. In 2.1 it answered a rounded number, so such a group opened with no rows. <!-- row: decimal-text-digits -->
- Fixed `columnsFromDrizzleTable` of `data-grid-server-query-drizzle`: an `overrides` key set to `undefined`, such as `type: undefined`, replaced the generated value. It keeps the generated value, like a left-out key.
- Fixed `createKyselyGridQuery` with a schema-qualified `table` such as `"app.items"`: it quoted the name as one identifier, so every request failed. It reads `schema.table`.
- Fixed `describeFilterOperators` for a column with the id `__proto__`: the entry set the prototype of the answer. It is a plain own key.
- Fixed `defineColumnMap` for a `date` column with `storage: "epoch-s"` or `"epoch-ms"` and no `time: true`: its filters and cells read the epoch as a day. It throws at creation.
- Fixed the totals sample and the query layer: a body for `aggregates` that held `filters` or `searchText` outside `spec` totalled every row. It fails with `invalid-request`, and the docs post `{ spec, columnIds }`.
- Fixed `useDataGridServerPager`: an `onPageChange` that threw while the pager moved an out-of-range page to the last page unmounted the grid. The same holds for the page change of Find over a paged server result. The throw goes to `reportError` like the other callbacks.
- Fixed `createSupabaseGridQuery` without `rpc` and without `limits.maxPageSize`: creation threw, because the default page of 1,000 rows plus the look-ahead row exceeds `maxRows`. An unset page size now defaults to the smaller of 1,000 and `maxRows - 1`.
- **Breaking:** the query layer and its four adapters throw at creation for a known `limits` entry that is not a number of 0 or more, such as `NaN` from an unset environment variable, and for `maxPageSize: 0`. In 2.1 the layer replaced such an entry with the default without a sign. `Infinity` still means no cap. <!-- row: query-limits-invalid -->
- Fixed `createKyselyGridQuery` with a `dialect` other than `"pg"` or `"sqlite"`, such as `"postgres"`: it rendered PostgreSQL SQL with the SQLite branch. It throws at creation.
- `handleGridRequest` warns once per code and path in a development build when it answers a 4xx or 501 and no `onRequestError` is set. Before, such a refusal left no trace on the server.
- The query layer errors for a `rowScope` value that is missing or invalid, for a custom operator on a Prisma or Supabase column, and for a Prisma statement over the bind budget of its provider, name the fix.
- **Breaking:** the options `onLocalChange` and `onFetchError` of `useDataGridComments` are `onCommentLocalChange` and `onCommentFetchError`, like the other comment callbacks. <!-- row: comment-callback-names -->
- Added the type `KyselyFragment` to `data-grid-server-query-kysely`, the `where` and `order` type of the adapter, and a Kysely sample for `query.save(apply)` on the Kysely example page.
- Fixed `createDrizzleGridQuery` with a MySQL or other non-PostgreSQL, non-SQLite table: it rendered PostgreSQL SQL, so each request answered a 500. It throws at creation and names the two dialects it supports.
- Fixed a save through `createDrizzleGridQuery` into a Drizzle `timestamp()`, `date({ mode: "date" })`, or SQLite `integer({ mode: "timestamp" })` column: the validated value was ISO text, so Drizzle threw, the route answered a 500, and the grid reverted the edit. The `values` of the validated change hold a `Date` for those columns.
- Fixed the day of a `date` column that the driver answers as a `Date` at UTC midnight, as Drizzle and PGlite do: the query layer read the server's local day, so west of UTC each day showed one day early. Such a `Date` reads as its UTC day; a `Date` at local midnight, as node-postgres answers, still reads as its local day.
- Fixed the set values of a `time` column of type `timestamp` (without time zone) on PostgreSQL with Drizzle, Kysely, and the Supabase grid function: the list read the stored time in `timeZone`, while the day filter reads it in the session time zone, so a listed day could keep no rows. Re-run `grid-query.sql` to update the Supabase function.
- Fixed the `labels` options of `data-grid-comments`, `data-grid-date-time`, `data-grid-lookup`, `data-grid-multi-select`, `data-grid-pagination`, `data-grid-status-bar`, and `data-grid-views` under `exactOptionalPropertyTypes`: a key set to `undefined` compiles and keeps the default, like a key of the grid `labels` prop.
- Fixed Ctrl+C, Ctrl+X, and Ctrl+V on a grid cell in Firefox: Firefox fires the clipboard events at the node that holds the text selection, or at `<body>`, so the grid never saw them and nothing was copied, cut, or pasted. In Chromium and WebKit, a copy while a text selection sat outside the grid copied that text instead of the cell. The grid that holds the focus now takes such an event; a nested or sibling grid, an input outside the grid, and a cell editor keep their own clipboard events.
- Fixed the search hits after `updateCells` with `reorder: "never"`, `"defer"`, or `"frame"`: a cell that lost the search text stayed a hit, and a cell that gained it was missing. With `"never"`, and with a `"defer"` batch that touches no sort or filter column, the hits stayed wrong until the next search, sort, or filter change. The hits now follow each write: the grid rescans only the written rows, and a capped result or a grouped, tree, or paged view rescans once at the next frame. The toolbar search and the find panel keep their counter and Next on the current hit when a write drops or adds an earlier hit.
- Fixed controlled `data` losing a change: when a write landed after React rendered an earlier `onDataChange` array and before the grid synced it, the grid took the earlier array back, the next write built on it, and the change between them was lost, at any row count. A stream write after a commit, a write from a child layout effect, and a transition that commits an older array lost changes this way. The grid now keeps its newer array while the `data` prop holds an older array that it handed out. An array the grid handed out and already showed, such as an undo in your state, and every other array still replace the rows. This holds when your state keeps the `next` array itself. A copy of it counts as new data, and a write before the copy renders can still lose the change before it. `useDataGridServerRows` now hands the grid its own array back in pages, scroll, grouped, and tree mode, so the same bursts keep every change there. A write that lands after a page or a block has rendered and before the grid has shown it stays in the rows when the next change on the same row follows before the grid shows that write. One limit stays: the next change is built on the row without the earlier write, so its `next` array lacks the earlier cell, and so does its `op.row`. A save that writes `op.row` instead of `op.cells` loses that cell on the server.
- Changed the examples `data-grid-master-detail-demo`, `data-grid-pagination-react-query-demo`, and `data-grid-pagination-swr-demo`: they store the array that `onDataChange` receives, not a copy. The master-detail lines compute the amount in the column, and the React Query demo turns off `structuralSharing`, which stores a copy.
- Changed the fake server of the examples `data-grid-export-all-demo`, `data-grid-pagination-react-query-demo`, `data-grid-pagination-swr-demo`, and `data-grid-server-side-demo`: a saved update that lists `cells` writes only those fields, so the example saves no older values of the other cells. An update without `cells` still writes its whole row.
- Fixed the registry source under `exactOptionalPropertyTypes`: every optional property of a gridcn type takes `undefined`, so `{ maxRows: limit }` with a `number | undefined` limit compiles, and a copied cell type drops a member such as `chips` or `compare` with `undefined`. The blocks and the demos compile with `exactOptionalPropertyTypes`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, and `erasableSyntaxOnly`. Without these flags nothing changes.
- Changed `data-grid-io`: papaparse loads with the first CSV file that `parseImportFile` reads, so a page with the import button loads about 19 kB less script (7 kB gzipped). When that load fails, the import shows its parse error.
- Fixed `actions.setSearchText(text, options)`: an option set to `undefined` turned the option off. It keeps the current value, like an omitted option.
- Fixed `handleGridRequest`: an error that is not a `QueryError`, such as a throw in `apply`, answered a 500 with no log anywhere. `console.error` logs it on the server, unless the request was aborted. The answer stays `{ "error": "server-error" }`.
- Fixed the text of the example `data-grid-validation-demo`: it said that Notes drops its invalid cells on paste. Notes is a `"warn"` column, so it keeps them and flags them.
- Fixed a Standard Schema `validate` whose promise rejects: `commitCellEdit`, `commitCellValue`, and a checkbox toggle committed the value and left the rejection unhandled. They wait for an async schema like the editor does: a rejection blocks the write like a throw, issues refuse the value (or flag it with `validationMode: "warn"`), and a pass commits the value of the schema.
- Fixed `DataGridPrintButton` warning `print failed` in development for a print that its `options.signal` aborted.
- **Breaking:** a throw or a rejection in a callback of the app goes to `reportError` in every build, so the page sees an uncaught error, and an error tracker that listens to it receives it. In 2.1, these callbacks printed a console error with the prefix `[data-grid]`: `onGateAborted`, `onRowActionSkipped`, and a plugin's `cellMenuItems`. These printed a console error with the prefix of their add-on: `onSkip` of `useDataGridHistory`, `onExcessRects` of `useDataGridPresence`, `onChange` of `DataGridServerAggregateReporter`, the callbacks of `useDataGridServerRows` and of `useDataGridViews`, and a `refreshAfterSave` function. These printed in development builds only: the callbacks of `useDataGridComments` and its function `defaultComments`, `onImportError`, the `onProgress` of an export, `mapColumn` and `processCellFromText` of an import, `processPaste`, `processCellFromClipboard`, `processFill`, `processReplace`, `onBeforeEditStart`, `onBeforeDeleteRows`, `createRow`, `duplicateRow`, `validateRow` in the grid, a column `aggregate` function, a cell type's `fromText`, and a function seed such as `defaultSortState`. Of `processPaste`, `processFill`, `onBeforeEditStart`, `createRow`, `duplicateRow`, and `mapColumn`, only a rejection printed; their throw is in the next entry. A throw in the `onError` of `useDataGridServerAggregate` was swallowed. So was a throw or a rejection of `onSave` on a grid with neither `onSaveRejected` nor `onError`, so the sample `onSave` that throws on a failed request raises an uncaught error unless one of them is set; a refusal through `{ rejected }` and a save past `saveTimeoutMs` stay out of `reportError`. So were a throw or a rejection of `createRow` and `processImportRows` in the import dialog, which still shows `labels.io.importBuildFailed`, of `validateRow` and `getRowId` in `buildImportedRows`, and of a custom `parseFile`, which still shows `labels.io.errorParseFailed`. So were a throw of the `canCreate`, `canEdit`, `canDelete`, and `canResolve` gates, `createId`, and `normalizeText` of `useDataGridComments`, which still refuse with the reason `"error"`, and a throw or a rejection of `onCommentSave` with neither `onCommentRejected` nor the grid's `onError`. So were the first throw of a cell type's `toText` or `toDisplayText` where the grid shows the raw value instead (copy, quick search, find and replace, group and pivot labels, and the values of a set filter), and of a column `sortCompare`. A throw of `getRowId` in `replaceRowId`, for `SaveRejection.current`, and for the row of `resolveSaveConflict` printed only a development warning without the error. These were not isolated, so a throw left the event handler or the promise, or crashed the grid: `onCellClick`, `onCellDoubleClick`, `onCellContextMenu`, the `onPageChange(1)` that a filter, `groupBy`, or `pivot` prop change fires, the `onError` of `DataGridExportButton`, `onRenderedRowsChange`, the `onPageChange`, `onPageSizeChange`, `onSpecChange`, and `onExpandedChange` of `useDataGridServerRows`, and the `onChange` of `DataGridAggregateReporter`. A callback that runs for each row, cell, or render, such as `validateRow` or `cellMenuItems`, reports only its first throw. Where the platform has no `reportError`, the console text starts with `[data-grid]`. To keep the error to yourself, catch it inside the callback. <!-- row: callbacks-report-error -->
- **Breaking:** a synchronous throw of `processPaste`, `processFill`, `onBeforeEditStart`, `createRow`, `duplicateRow`, or `mapColumn` acts like a rejection: the action stops, and the error goes to `reportError`. `insertRowsAt`, `duplicateRows`, and `duplicateRowsAt` return `{ ok: false, reason: "gate-threw" }` and fire `onRowActionSkipped`, and `mapColumn` falls back to the built-in match. In 2.1, the throw left the key or pointer handler, or the API call, and a throw of `mapColumn` failed the file load. To handle the error, catch it inside the function. <!-- row: gate-throw-cancels -->
- **Breaking:** a throw or a rejection in the `run` of a command goes to `reportError`, so `api.runShortcut(action)` no longer throws it to its caller. In 2.1, the throw left `runShortcut` and the key handler. To handle the error, catch it inside `run`. <!-- row: command-run-isolated -->
- **Breaking:** a render throw of `renderCell`, of the `Cell` or `Editor` of a cell type, of an `accessorFn`, `renderMarker`, or `renderGroupLabel`, or of a class hook (`cellClassName`, `getRowClassName`, `getCellClassName`) stays in its cell. Before, it reached the error boundary of the app, which unmounted the grid and its uncontrolled data. The cell shows the new label `labels.grid.cellRenderError` until its value, row, or column changes. An empty value, the built-in marker or group label, or no extra class takes the place of the other functions. An `Editor` that throws ends its edit and keeps the old value. A column `readOnly` that throws makes its cell read-only on every path that asks it (edit, paste, fill, Delete, find and replace), where it ended the paste or fill before. The first throw of each grid for each function goes to `reportError`, and `readOnly` reports once per grid and column. An `accessorFn` that throws while the grid sorts, filters, searches, or groups reads as an empty value there and reports once per grid and column, and a filter on its column fails the row, also inside a `not` group, so the throw never adds a row to a filtered view; in 2.1 it unmounted the grid too. React logs each caught throw to `console.error`. A render function that calls `use` or renders a lazy component suspends as in 2.1. A server render runs no error boundary: there a render throw goes to React as in 2.1, and only a throw of `accessorFn` or a class hook is caught. To send render throws to your error boundary as in 2.1, pass the new root prop `enableCellErrorBoundary={false}`. <!-- row: cell-render-errors -->
- Fixed the silent fallbacks of `compare`, `filter.match`, `filter.compare`, `isEqual`, and `filter.setValues`: their first throw goes to `reportError`, once per grid and column for `filter.match` and `filter.compare`, and once per function for the others. A throwing `filter.match` or custom operator `match` still fails the row for that filter, a throwing `compare` still orders the pair by its text, and a throwing `isEqual` still counts as a change. The built-in `compare` of `number`, `date`, `checkbox`, `select`, and `url` no longer throws on a value of another type, such as an object from an untyped server, and orders every other value as in 2.1.
- Added a development warning for each failure in the table of the grid's `onError` that has no handler, such as a failed load of `useDataGridServerRows`, a refused or timed-out save, or a failed `fetchOptions` of a lookup column. It prints `[data-grid] <code>: <message>` and the error. The grid's `onError` replaces it.
- **Breaking:** `resolveSaveConflict` answers at most 3 rounds per row. When the server refuses the `"merge"` change of round 3 again, the grid does not ask again: it reverts the row as for a refusal without `current`, marks it failed, and sends `save-conflict-limit` to `onError`. With `onSaveRejected`, that callback receives the final refusal instead, with the capped rows in the new optional member `conflictLimitRowIds` of `SaveRejectedContext`; with neither, the grid warns in development. In 2.1, a server that refused every merge looped forever. `SaveConflictContext` has a new member `attempt`, the round from 1. A write of the user or an accepted save starts again at round 1. <!-- row: conflict-round-limit -->
- **Breaking:** a column `setValue` or a cell type `clearValue` that returns a native promise throws a `TypeError` in every build, and the edit, paste, fill, Delete, Cut, find and replace, or `updateCells` writes nothing. A write that waited for an async `validate`, `processPaste`, `processFill`, or `processReplace` hands the error to `reportError` instead, frees its gate, and a held `updateCells` settles with nothing applied. This holds for any throw in such a write: `updateCells(...).settled` resolves with nothing applied, where 2.1 rejected it. `clearValue` runs only for the cells that a clear or an import writes, so a column outside the selection, a read-only cell, or an import with no invalid cell never reaches it. `buildImportedRows` rejects with the same error for `clearValue`, and `validateChange` and `save` of `createGridQuery` refuse a change when the `nativeValue` of the executor returns a native promise. Any other thenable, such as a lazy SQL fragment of a query builder, stays a plain value, and the grid never calls its `then`. In 2.1, the grid stored the promise as the row or as the cell value, and the executor got the promise as the value to write. Return the value synchronously, and send the change to the server in `onSave`. <!-- row: promise-values-refused -->
- Added development warnings for an `async` function that the grid calls synchronously, where a promise gives a wrong result: `getRowId` and `processCellForClipboard`; the `validate`, `readOnly`, `accessorFn`, `sortCompare`, `aggregate`, `renderCell`, and `filter.match` of a column; the `validate`, `isEmpty`, `compare`, `isEqual`, `toText`, `toSearchText`, and `filter.match` of a cell type passed in `cellTypes`; and the `when` of a command. Each one warns once per grid and names the function and the fix. A function seed such as `defaultSortState`, a `refreshAfterSave` function, and `detectSeries` warn when they return a promise. A function seed that returns a promise keeps the first state, and a rejection of that promise goes to `reportError`. A gate, a save, or a callback that may return a promise never warns. Production builds drop the warnings.
- **Breaking:** a `detectSeries` of the fill handle that returns a promise counts as no series, so the fill copies the values, with one development warning. In 2.1, the fill threw a `TypeError` from the pointer handler and changed nothing. Return the series synchronously. <!-- row: fill-series-promise -->
- **Breaking:** the fill reads a source cell of a `number` column with `decimals` as its stored number, not as the text rounded to `decimals`: an integer as it is, another number at 15 significant digits. This applies to the series, `detectSeries`, the `cells` of `processFill`, and a fill right into another column. Under `decimals: 0`, `1.4` and `2.8` continue as `4` and `6`. In 2.1, they continued as `5` and `7`. Each written value still rounds to `decimals`. <!-- row: fill-number-decimals -->
- **Breaking:** the fill copies year-first dates with `/` or `.`, such as `2024/01/01`, times, such as `14:30` alone or after a date, and ISO date-times, such as `2026-11-27T13:30:01Z`, as it copies ISO dates. In 2.1, it counted up the day, the minutes, the seconds, or the last digits: `2024/01/01, 2024/01/02` continued as `2024/01/03`, and `14:30, 14:31` as `14:32`. Past the end of the month or hour, it wrote `2024/01/32` and `10:60`, and `.000Z, .500Z` wrote `.1000Z`. For a date or time series, pass a `detectSeries` that counts real dates, as the fill handle page shows. <!-- row: fill-year-first-dates -->
- **Breaking:** a `resolveLabels` of the `lookup` type that returns the options without a promise works like a resolved promise, and its throw cancels the paste like a rejection. In 2.1, the paste failed with `resolveLabels(...).then is not a function`, and a throw left the paste handler. Nothing to change; the type still asks for a promise. <!-- row: lookup-plain-labels -->
- Changed the error of a `rowScope` that returns a promise: `rowScope: returned a promise; return the scope synchronously from the context of the call`, in place of `rowScope: must return a plain object`. A rejection of that promise no longer stays unhandled. As before, the query refuses the call before the executor reads or writes a row.
- Changed `handleGridRequest`: `run` may return any `PromiseLike`, such as the thenable of a query builder.
- Added `onRequestError({ request, error, status, code })` to the options of `handleGridRequest`, typed by the `GridRequestErrorContext` export of `data-grid-server-query`: it runs before each answer other than 200 and not for an aborted request, the answer waits for its promise and stays the same, and a throw of it is logged. It replaces the server log of a 500.
- Added the `data-grid-error-toasts-demo` example and the docs page Show error toasts: one `onError` callback shows a sonner toast per failure, with Retry for a failed load.
- Added the grid prop `onError(event)`: one `GridErrorEvent` with `code`, `message` from `labels` (the docs name the label of each code), `error`, and `retry` where it applies, for each failed load (`useDataGridServerRows`), refused or timed-out save, and failed add-on request (views, comment loads and saves, lookup, import, export, print, server aggregates, header filter values, the label lookup of a paste), so an app shows a toast per failure with one callback. The callback of the operation, such as `onSaveRejected`, wins; `onError` replaces the development warning of a failure without a handler, and the grid still shows the failure in its UI. New labels: `grid.aggregateFailed`, `grid.pasteResolveFailed`, and `io.printFailed`. `data-grid-sdk` exports `emitGridError`, `callIsolated`, `reportCallbackError`, and `reportCallbackErrorOnce` for plugins; a plugin passes its own `message` to `emitGridError`. `callIsolated` returns the value of the callback, `undefined` after a throw, and for a promise a promise that resolves with `undefined` after a rejection.
- Added a development warning, once per grid, when `getRowId` returns one id for more than one row outside a tree: a write by that id, such as `updateCells`, changes only the first of those rows.
- Fixed a button or link in a custom `emptyState`: it got no mouse or touch click unless it set `pointer-events-auto` itself.
- Fixed an async grid callback, such as `onDataChange`, `onSortStateChange`, or `onSelectionChange`, whose promise rejects: the rejection was unhandled. It goes where a throw of that callback goes, `reportError` or `console.error`.
- Added `isEqual(a, b, options)` to `CellType`: a write of a value that it reports as equal to the current one is a no-op on edit, paste, fill, and `updateCells`, with no history entry and no `onDataChange`. The default stays `Object.is`, and a throw counts as unequal.
- Added type exports for the types that public signatures use: `RowActionName`, `SelectionChangePhase`, `SelectionPointer`, `LiveAnnouncement`, `DataGridGroupingLabels`, `DataGridDetailLabels`, and `DataGridPivotLabels` from `data-grid`; `ImportCheck`, `ImportCheckContext`, `ImportCheckRefusal`, `ImportCheckSummary`, `ExportFormat`, `ExportScope`, and `XlsxWriterMode` from `data-grid-io`; `SetFilterOperatorChoice` from `data-grid-toolbar`; and `UseDataGridServerPagerResult` from `data-grid-pagination`.
- Added function seeds to `defaultExpanded` and `defaultDetailExpanded`, as `defaultGroupBy` and `defaultPivot` have: a function runs once on the client after mount, so it can read `localStorage` without a hydration mismatch. `hasDetail` gets the data row index as its second argument, as `detailHeight` and `getParentId` do.
- Changed the types of `fetchOptions` and `resolveLabels` of the `lookup` type: each may return the options directly or any `PromiseLike`, as the cell type already accepted at runtime.
- Added the type `ServerAggregateReducer` to `data-grid-server-query`, the reducer of the flat totals of a column map. The old name `AggregateReducer` of that module stays as a deprecated alias, because it clashed with the `AggregateReducer` of `data-grid`, which also takes a function.
- Fixed the editor popups of the `date`, `longText`, and lookup cells: the dialog had no accessible name. It is named after its column.
- Fixed a paste or fill of the same label into a `data-grid-lookup` cell: the grid wrote a new object with the same key and label, so it fired `onDataChange` and added a history entry. The lookup type declares `isEqual`, and the write is a no-op.
- Added `filter.setValues(value, options)` to `CellType` and `ColumnDef`, with `options` typed as the options of the column or cell type: it lists the set values of one cell, so the header filter and the `isAnyOf` value list count each entry of a cell that holds several values once per row, with an empty list as a blank. On a column with `setValues`, the header filter writes `isAnyOf` when the column allows it, else `isNoneOf` with the unchecked values. It keeps an `isNoneOf` row of the column as `isNoneOf`, and writes nothing until a value is toggled. When the column holds several set rows, such as an `isAnyOf` and an `isNoneOf` row, a toggle edits each row and keeps its operator and the values no toggle names. A `null` entry counts as a blank.
- Fixed the header filter with a server value list, or a list of the loaded rows only, on a column that holds several top-level `isAnyOf` and `isNoneOf` rows: Apply merged them into one row and dropped the values the list never showed. A toggle edits each row and keeps its operator and those values.
- Fixed the header filter with a server value list on a column that allows `isNoneOf` but not `isAnyOf`: Apply wrote `isAnyOf`, an operator the column refuses. It writes `isNoneOf` with the unchecked values.
- **Breaking:** a `select` cell whose label reads back as another choice writes its value as text, for copy, fill, and export. Such a label is the label `b` beside a choice `b`, a duplicate label, a label that differs from another only in letter case, or an empty label. In 2.1, the cell wrote its label, so a paste back wrote the other choice. Every other cell writes its label as before. The new `toDisplayText` of the type keeps the label in the header filter list, group rows, and print. Text copied or exported from such a cell in 2.1 still reads as the other choice: copy or export it again. A value with spaces around it, or of spaces only, reads back from that text too. An empty value reads back as `null`, as the editor picks it. <!-- row: select-copy-value -->
- Changed the example `data-grid-io-hooks-demo`: its `processImportRows` returns a row that needs no trim as it came. In such a row of a workbook, a formatted number cell still imports its stored number when its text is not a plain number. The Price and Qty columns have no `format`, so they read currency and percent text the same way in every row.
- Fixed the set values of a time column on PostgreSQL with Drizzle or Kysely, without `storage: "native"` or with a fixed-offset `timeZone`: the query layer threw a plain error, so `handleGridRequest` answered HTTP 500. It refuses them with `QueryError("unsupported")`, HTTP 501, and the message names the fix.
- **Breaking:** `createSqlRenderer` of `data-grid-server-query-sdk` on SQLite refuses the set value keys of a time column (`valueKey`), and the filter of a set values request with a query on such a column (`valuesFilter`), with `QueryError("unsupported")` when `timeZone` is not `"UTC"`. In 2.1, both read UTC days for any `timeZone`, so an executor that declares `localDayGrouping` itself listed wrong days, or matched the query against them, without an error. `createGridQuery` with `sqlCapabilities` refuses such a request before the renderer runs, as in 2.1. Pass `timeZone: "UTC"`, or build the day keys in your executor. <!-- row: sqlite-set-values-zone -->
- Added the optional `chips` member to cell types: autosize fits the chips of such a cell. `multiSelect` and a `select` choice with a colour declare it, so an autosized chip column shows every chip, up to `maxChips`, unless a `cellClassName` widens the chip text. A custom `Cell` that you put on `selectCellType` keeps its text measure when you also remove `chips`. `data-grid-sdk` exports `CHOICE_CHIP_ROW_CLASS` and `CHOICE_CHIP_OVERFLOW_CLASS` for a row of chips.
- Added `ChoiceChip` and `compareSelect` to the exports of `data-grid-sdk`: the chip that draws a choice label in a cell, and the sort of the `select` type.
- Added `color` to the object choices of the `select` cell type: any CSS color, such as `var(--chart-1)`. The cell shows the choice as a tinted chip with its label as text, and the editor shows a dot of the color before the label. Sort, filter, copy, paste, and export read the value and the label as before. The cell types example colors its Select column.
- Added the registry item `data-grid-multi-select` with `multiSelectCellType`: a `multiSelect` column stores a list of choice values in choice order and shows them as chips at their full width: the cell shows each chip that fits the column, then `+N`, and `maxChips` sets an optional upper limit (a cell renders at most 20 chips). Its editor is a checklist with a search box. Copy writes the labels joined by `", "`, with the value in place of an empty label or a label that reads back as another choice, and paste, fill, import, and find and replace read them back. The filter operators are `isAnyOf`, `isNoneOf`, `empty`, and `notEmpty`, and the header filter counts each value once per row. Added the example `data-grid-multi-select-demo`.
- Changed `defineColumnMap` of `data-grid-server-query` for a column with `type: "multiSelect"` and no `kind`: it fails with a message that the layer maps no list column, in place of the message that asks for `kind`. A column that declares `kind` maps as before.
- Fixed a cell that holds an empty array: grouping puts it into the empty group, and the `count` reducer of group rows, pivots, and `useDataGridAggregate` skips it, as it skips `null` and `""`.
- Added currency and percent text to the `number` cell's paste, import, find-and-replace, and editor input: on a column with a currency or percent `format`, text with the column's own currency symbol, ISO code, or percent sign reads with the locale's group and decimal symbols (`1.234,56 €` is `1234.56`, `25 %` is `0.25`). Text without such a sign reads as before, and a replace that keeps part of the cell text reads that text as before. Import reads only the file's own text this way: a formatted numeric XLSX cell in a number, currency, or percent format imports its stored number when its text is not a plain number, so `12.500%` from an English workbook stays `0.125` on a de-DE column. A row that `processImportRows` or `parseFile` builds as a new array, and a cell text a hook changes, read only as plain numbers. A custom cell type on a column with a currency or percent `format` also gets the column options without `format` and `locale` for a cell that is not the file's own text: a numeric XLSX cell, a cell of such a row, or a text a hook changes.
- Fixed `DataGridSearch` dimming its whole field while Previous and Next are disabled: the field keeps full opacity.
- Fixed a Base UI `Checkbox`, or a focusable element with a widget role (`checkbox`, `switch`, `radio`, `link`, `combobox`, `slider`, `tab`, `menuitem`), in a `renderCell` node or a header: it gets its own click, Enter, and Space.
- Added the attribute `data-grid-control`: it makes any element in a cell or header a control that owns its press and keys.
- Fixed the development warning for `expanded` mode `"expanded"` under `groupMode="server"`: it now names the fix, which is to open a group with `toggleGroup(id)` or to pass mode `"collapsed"` with the open group ids.
- Fixed a control that takes the focus with Tab, in a cell or a `renderGroupLabel`: its cell becomes the active cell and the selection stays, so the row stays mounted and Space on a link keeps the focus.
- Added keyboard entry into the controls of a cell: Enter or F2 on a cell that cannot be edited moves the focus to its first control that can take the focus and scrolls the cell into view.
- Fixed a button, checkbox, or `data-grid-control` element in a column header not getting its own Enter and Space.
- Fixed `parseServerSpec`, `parseGroupPath`, and `ServerSpecError` in a Route Handler and a Server Component: an import from the `data-grid-server` barrel, as the docs show, failed the build with "You're importing a module that depends on `createContext` into a React Server Component module". The parsers no longer import client code, so the same import works.
- Added the module `data-grid-shared` to `data-grid`: it exports `defineColumns` and `isFilterGroup` without a `"use client"` directive, so a Server Component, a Route Handler, and a Server Action can call them. A column module that imports it works on the server and in the client component. `defineColumns` from `data-grid` stays as it was, and server code that calls it still fails.
- Added the example `data-grid-server-tree-demo`: a server tree with `useDataGridServerRows` and `tree: { parentId }` on an in-memory fake server.
- Fixed a plain pinned row crashing a pivot grid with "has no accessorKey or accessorFn": the row now shows its groupBy cell and leaves the generated columns empty.
- Fixed a button, link, input, or select returned by `renderCell` not getting its click in Chromium. A press on it makes the cell active, starts no drag selection. A double-click or touch double tap on it opens no editor and changes no checkbox value; a double-click still fires `onCellClick` and `onCellDoubleClick`. Enter and Space press a focused button, and Enter follows a focused link.
- Added `expandToDepth(depth)` to `DataGridActions`: it opens every group row and tree parent at `aria-level` `depth` or less and closes the deeper ones. It sets `{ mode: "depth", depth, ids: [] }`, so rows that arrive later follow it, and `Infinity` acts as `expandAll()`. It returns `{ ok: true }` or `{ ok: false, reason }` with `server-groups` or `invalid`. Server groups and server trees take a whole number and refuse `Infinity` with a development warning.
- Added `LiveAnnouncementKind` to the exports of `data-grid-sdk`: the kind type of `useDataGridAnnounce`.
- **Breaking:** changed the default text of the keybindings dialog labels `toggleGroupRow`, `expandGroupRow`, and `collapseGroupRow` to "Open or close a group or parent row", "Open a group or parent row", and "Close a group or parent row". <!-- row: group-row-action-labels -->
- Added `getRowHeight(row, dataRowIndex)`: variable row heights with exact windowing, hit-testing, scroll into view, paging, and scroll anchoring. The grid rounds each height to whole px and clamps it to 16 to 10,000 px; a result that is not a finite number of at least 1 takes `rowHeight` with one development warning. Group rows, unloaded rows, and pinned row bands take `rowHeight`. A new function re-reads every row only when one of 32 sampled rows or the active row changes height, and the `refreshRowHeights()` action re-reads every row. When a row above the first visible row changes height, the scroll moves by the difference. With `getRowHeight`, the development height warning fires above 15 million px. The built-in cell types do not wrap text.
- Added the example `data-grid-variable-heights-demo` and the Variable row heights docs page: 10,000 tickets whose rows grow with their notes, a toggle between all note lines and the first line, and a button that adds a line to the first row.
- Added the tree cell: the tree column indents each row by its level with `--grid-group-indent` (default `1rem`, at most 31 levels) and shows an expand toggle on each parent, with `aria-expanded` on the cell. The live region reads `labels.grouping.expanded` or `collapsed` when a parent opens or closes. `data-grid-context-menu` adds the item `toggle-tree-row` to the cell menu of a parent row. The example `data-grid-tree-data-demo` shows a file tree of 10,110 rows.
- Added server tree data to `useDataGridServerRows`. Pass `getParentId` and `hasChildren`, leave `groupBy` empty, and pass `tree={treeData}` to the grid. `hasChildren(row)` returns `false` for a leaf, `true` for a parent, or the number of its children. The request carries `tree: { parentId }`, with `null` for the roots. `parseTreeParent(body)` reads that key on your server and refuses an id that is not a non-empty string of at most 1,024 characters. An open parent loads its children as their own list while their rows are in view, in scroll mode and with server pagination, where a page holds root rows. A failed list closes its parent and keeps the other rows; `retry()` or opening the parent asks again. `expandAll()` and `mode: "expanded"` stay refused, as for server groups. An opened parent whose child count is not known yet is announced through the `labels.grouping.expandedUncounted` label.
- Changed `parseQuery` in `data-grid-server-query` to answer a request with a `tree` key as `unsupported` (HTTP 501). The column map has no parent-id predicate yet, so a request for the children of a parent no longer gets the roots as its answer. The error message names the fix, through a new optional third `fix` argument of `QueryError`.
- Added tree data: `getParentId` names the parent row of each row next to the tree feature, `import { treeData } from "@/components/data-grid/tree-data"` and `<DataGrid tree={treeData} getParentId={(row) => row.parentId} />`. A grid without `tree` bundles none of the tree code; with `getParentId` or `treeToggleColumn` and no `tree` it shows the rows flat and warns once in development. The grid reads `tree` once, when it mounts: pass it from the first render, or remount the grid with a new `key`. `data-grid` exports its type as `DataGridTreeFeature`. The grid shows the rows as a tree on a local array, under client pagination, with controlled `expanded`, and under `sortMode="server"` or `filterMode="server"` with the grid's own rows. A sort orders the rows among their siblings. A filter keeps each match with its parents and opens them. `treeToggleColumn` names the column of the expand keys; the default is the first visible column. In that column, ArrowRight opens a closed parent, ArrowLeft closes an open one, and ArrowLeft on any other row moves to its parent. `setExpanded`, `toggleGroup`, `expandAll`, `collapseAll`, and `onExpandedChange` take and emit row ids for a tree, and `reveal(rowId)` opens every parent of a row. Client pagination pages by top-level rows, and the pager shows `unit: "roots"` with the labels `labels.pagination.rangeRoots` and `labels.pagination.pageSizeRootsAriaLabel`. Enter opens or closes a parent whose tree cell cannot be edited, a read-only checkbox included. `reorderRows` does nothing in a tree, and a deleted parent leaves its children as top-level rows. `getParentId` and `groupBy` exclude each other: while `groupBy` is set the grid groups the rows. With `totalRowCount` and no server tree, as under `useDataGridServerRows` without `hasChildren`, the grid shows the rows flat with a development warning.
- Added `anchorRowId`, `position`, and `parentId` to the ctx of `createRow`: the row an insert targets, its side, and in a tree the parent id of that row. A factory that gives the new row `ctx.parentId` puts it next to its anchor row among its siblings, also when the data order differs from the tree order.
- Added quick search in a tree: the search finds and counts the rows under closed parents too. Next and Previous in `DataGridSearch` and in the find and replace panel open the parents of such a match, then scroll to it and make it the active cell. Replace opens them first too; Replace all leaves such a match and says so with the new `labels.findReplace.closedParentMatches`. In `searchMatches` every match carries its `rowId`, and a match under a closed parent has `row: -1`. A server tree searches the loaded rows in the view. The example `data-grid-tree-search-demo` shows a file tree of 2,050 rows with the toolbar search.
- Added detail rows: `renderDetail` renders a full-width detail row under a data row, with any React content such as a form or a nested grid, next to the detail feature: `import { detailRows } from "@/components/data-grid/detail-rows"` and `<DataGrid detail={detailRows} renderDetail={renderDetail} />`. A grid without `detail` bundles none of the detail code; with detail props and no `detail` it shows no detail row, and it warns once in development. The grid reads `detail` once, when it mounts: pass it from the first render, or remount the grid with a new `key`. `data-grid` exports its type as `DataGridDetailFeature`. `detailHeight` (a number or a function of the row, default 240 px, clamped to 16 to 10,000 px) sets its height, `hasDetail` names the rows that have one, and `detailToggleColumn` names the column of the toggle. `detailExpanded`, `defaultDetailExpanded`, and `onDetailExpandedChange` hold the open rows by row id, and the actions `toggleDetail(rowId)` and `setDetailExpanded` change them. The selection, fill, presence, and comments overlays split at open rows, and the clipboard and fill act on data rows only. `labels.detail` names the toggle and the detail cell. A `renderDetail` that throws shows `labels.detail.error` in its detail row, and the grid stays. The live region reads `labels.detail.opened` and `labels.detail.closed` after a toggle. The example `data-grid-master-detail-demo` and the Detail rows docs page show 500 orders with their line items in a nested grid.
- Added the `toggleDetail` action on Mod+Enter: it opens or closes the detail row of the active row and moves focus into an opened detail row. Inside a detail row, Escape returns focus to the active cell of the row, and Mod+Enter closes the detail row and returns focus too; a nested grid and an open popover keep their own Escape. When the active cell sits on another row, focus returns to the cell of the detail's row and the range selection clears. While a cell edit is open, both keys stay with the detail content. A focused detail row stays mounted while its row scrolls out of view. Enter does the same on the toggle cell when that cell has no editor, a read-only checkbox cell included; `toggleDetail: []` turns off both keys.
- Fixed Enter and Space on a focused group toggle: the press moved the active cell to the group row and took the focus off the toggle. A key press on a focused group, tree, or detail toggle keeps the active cell and the focus.
- **Breaking:** changed the default of `labels.grouping.tooManyOpen` to "Too many rows to open.", so it fits a tree parent and a detail row. <!-- row: too-many-open-text -->
- Fixed the group, tree, and detail toggles: the chevron no longer turns under reduced motion, and a focused toggle shows an outline in forced colors mode. A tree toggle that a filter holds open names the reason through the new `labels.grouping.heldOpen`.
- Fixed a grid inside another grid showing the outer grid's edge shadows at the outer pinned edge.
- Fixed a 1px strip between the pin-edge shadows and the header or a pinned row band at a fractional display scale, where the last row above a bottom band showed a lighter line. The four shadows now reach 1px under the band.
- Fixed `withColumnMap` in `data-grid-server-query`: it wrote the operators to the old flat `filterOperators` key, so every mount logged a rename warning. It writes `filter.operators` and keeps the other `filter` members of the column.
- Fixed a touch long-press on a group, tree, or detail toggle: it opened no context menu, and the release opened or closed the row. Like elsewhere in the cell, it fires `contextmenu`, and the release does nothing. A tap still opens or closes the row.
- Added `editAsPercent` to the options of the `number` cell type: the editor shows and reads the value in percentage points, so `0.25` edits as `25` and a typed `25`, or `25` with the percent sign of the locale, such as `25%`, stores `0.25`. ArrowUp and ArrowDown step by `step` percentage points, and `min`, `max`, and `decimals` stay in stored units. A draft left as it opened keeps the value. Paste, fill, import, copy, and filter bounds keep the stored units. The example `data-grid-number-format-demo` has a Discount column with `editAsPercent`.
- Added the example `data-grid-number-format-demo`: a plain number column, a euro Price column with a pinned `de-DE` locale that reads its own pasted text such as `1.234,56 €`, and a Discount column with `editAsPercent`. The Number, currency, and percent docs page shows it.
- Added the examples `data-grid-select-checkbox-demo`, a select column with a color on each choice and a checkbox column, and `data-grid-text-url-demo`, a text column, a url column with short link text and one unsafe value, and a longText column. The Select and checkbox page and the Text, long text, and URL page show them in place of `data-grid-cell-types-demo`.
- Added the column `options` as the third argument of `filter.match` on `CellType` and `ColumnDef`, typed as the options of the column or cell type, so a cell type can match by a column setting such as a time zone.
- Added the `data-grid-date-time` item and its example `data-grid-date-time-demo`: the `dateTime` cell type stores an instant as the canonical `toISOString()` text and shows and reads it as wall time in the column `timeZone` (an IANA zone or a fixed offset, default `"UTC"`). Typed and pasted wall time follows the Temporal "compatible" rule on a daylight saving change. A date alone is the start of that day in the zone, and locale text is rejected. The editor is a typed input above a lazy calendar; a picked day keeps the time of the draft, and a draft that does not parse shows the `invalid` label as an alert. Copy and export write the ISO text, and quick search and find and replace read the wall time. The shown text and the header filter days use the grid `locale` unless the column sets its own `locale`. Day filter bounds cover the day in the column zone with the same rules as `parseQuery`, the header filter lists days, and `data-grid-server-query` maps the column as `{ type: "date", time: true }`. Register it with `cellTypes={{ dateTime: dateTimeCellType }}`.
- Fixed a fill drag or Ctrl+D whose source holds a group row or an unloaded row of a lazy grid: the fill wrote an empty value into the data rows that copy that row, so it cleared them. The fill skips those cells.
- Fixed the XLSX import of a date cell in a day-first format, such as `dd/mm/yyyy`, into a `date` column: the date column read the text month first, so `05/01/2024` came in as `2024-05-01` and `15/01/2024` came in empty. A `date` column reads the stored date of a cell in a date format.
- Fixed the CSV import of a file with Windows line ends whose first line has a quoted field with a line break: each row kept a trailing carriage return in its last cell. The import guesses the line end outside quoted fields.
- Fixed the import of a CSV file whose later rows have more fields than the first row: the dialog counted the columns of the first row only, so it dropped the extra columns without a word. The dialog shows a column for each field of the widest row, with `labels.io.columnFallback` as the header of a column that the header row lacks.
- Fixed the XLSX export of a `number` column that stores a decimal string with more than 15 significant digits, such as `"123456789012345.67"`: the export wrote a number cell, which Excel rounds to 15 digits. Such a cell is a text cell with every digit.
- Fixed `printGrid` without `source` and with an aborted `signal`: it opened the print dialog. It rejects with the reason of the signal and opens no dialog, as its docs state.
- Fixed `unique()` in an import of more than 5,000 rows, or with `processCellFromText`: it compared each chunk of 2,000 rows on its own, so a duplicate in another chunk passed. The import parses every chunk first and compares the whole import.
- Changed the console error of a throwing change callback, such as `onSortStateChange`, `onFilterStateChange`, `onPageChange`, `onGroupByChange`, or `onEditEnd`, where the platform has no `reportError`: it names the callback, `[data-grid] onSortStateChange threw:`, in place of `[data-grid] a callback threw:`.
- Changed four error texts of `data-grid-server-query` so that each starts with its source and names the fix: the error of a call without `context` under `rowScope` starts with "rowScope: the call has no" in place of "rowScope is set and the call has no", and the texts about a plan that `parse` did not make, a `timeZone` with characters a zone name never has, and an `apply` that answered no row count. Three errors of the Prisma adapter that signal a gridcn bug say so.
- Changed the `unsupported` and `limit-exceeded` errors of `data-grid-server-query` for a request that the adapter does not answer: the message names the fix, such as setting `rpc` on Supabase, or a zone name in place of a fixed offset for the set values of a time column. The code and the path stay the same.
- Fixed `fetchComments` of `data-grid-comments` for a row that scrolls away and back while its fetch runs: the row kept "Loading comments" after that fetch settled, until the next scroll. The add-on fetches the row again once the cancelled fetch settles, and reports no timeout to `onCommentFetchError` for a fetch that it cancelled.
- Fixed two accessible names of `data-grid-io`: a single-format `DataGridExportButton` kept the name "Export" while a click on it cancels a running export, and it reads `labels.io.exportCancel` then. Each quick-skip button of the import dialog read only "Skip column", and it adds the header of its column, such as "Skip column Name".
- Fixed the `isAnyOf` and `isNoneOf` choices list of the filter menu on a column with `filter.matchCase`: it checked and toggled choices that differ only in letter case, such as `A` and `a`, together. The list keeps them apart under `matchCase`.
- Fixed the XLSX export of the loaded rows, and `buildXlsx`, past 1,048,576 rows: the sheet held more rows than Excel opens. The export stops at the Excel limit, header row included, and resolves `truncated: true`, as an export with `source` does.
- Fixed the XLS and XLSX import of a date-time with milliseconds, for `valueMode: "raw"` and for a cell without a number format: the text dropped them, so `14:30:59.999` read as `14:30:59`. The text keeps the milliseconds when they are not zero, such as `2024-01-15T13:45:00.250`.
- Fixed `buildImportedRows` and the import dialog when `createRow` throws for a later row after an earlier call returned a promise that rejects: the rejection was unhandled, so the page saw two errors. The build rejects with the throw alone.
- Fixed `mapColumn` of an import when its call for one header throws or rejects: the signal of the other pending calls stayed live. It aborts, and the built-in column match applies.
- Fixed Escape in the `date` and `data-grid-lookup` editors while an async `validate` runs after Enter: it did nothing, so the editor stayed open. It closes the editor and keeps the old value. A click outside works as before: the `date` popup closes and the pending commit still lands, and the lookup editor stays open.
- Fixed the `date` editor when an async `validate` rejects after a click outside closed its popup: the edit stayed open with no popup, and the grid took every key. The popup opens again. It takes the focus only when the focus sits on the grid element, on the edited cell, or nowhere, so an element that the user moved the focus to keeps it.
- Fixed the `longText` editor when `validate`, sync or async, rejects after a click outside closed its popup: the edit stayed open with no popup, and the grid took every key. The popup opens again with the draft. It takes the focus only when the focus sits on the grid element, on the edited cell, or nowhere.
- Fixed the `text`, `number`, `url`, and `longText` editors, Enter in the `date` editor, an editor built on `useCellEditor`, and a custom editor that calls only `commit()`: a close without a change by the user wrote the value that the editor opened with, so a value that `updateCells`, a server push, or a new `data` prop wrote during the edit was lost. Such a close writes nothing. A typed draft still writes, also when its text reads like the opening draft, such as a retyped `5` over a stored `5.4` with `decimals: 0`, and so does a type-to-replace key.
- Added an `onInput` binding to the result of `useCellEditor`. It marks a typed text that equals the draft, such as a retyped `5`, as a change, where React fires no `onChange`. An input with its own `onInput` must call the binding from it, or a retyped equal text closes the editor without a write.
- Fixed the `select` editor after a `validate` rejects a pick: the list stayed closed, the edit stayed open, and the grid took every key. Enter, Space, ArrowDown, or ArrowUp on the cell opens the list again, Escape ends the edit and keeps the old value, and a click on the cell opens the list as before.
- Fixed Escape in the `select` editor while an async `validate` runs after a pick: it did nothing, so the edit stayed open. It ends the edit and keeps the old value.
- Fixed Shift+Tab in the `date` and `data-grid-lookup` editors: from the input it moved the focus to the cell behind the open editor. It moves to the last control of the editor, and Tab on the last control moves back to the input, so the editor keeps its draft. Before, Tab on the last control closed the editor and dropped the draft. Tab in a lookup editor with only its input still closes the editor.
- Fixed ArrowUp and ArrowDown in the `number` editor on a cell that holds text that is not a number: the editor threw. The keys change nothing.
- Fixed the highlighted option of the `data-grid-lookup` editor in forced-colors mode: it looked like the other options. It shows a `Highlight` outline.
- Fixed flex columns in the server HTML: they kept their `width` until the grid measured its box in the browser, and then grew, so the columns moved when the page loaded. The server HTML grows them already, also a pinned flex column. A grid with several flex columns where one has a `maxWidth` still grows them after the measurement.
- Fixed autosize of a grid whose first mounted cell is a number or date cell: the browser reports no `font` for its tabular digits, so autosize measured text columns in another font and could make them too narrow.
- Fixed the calendar of the `date` editor: it let a click commit a day outside `min` and `max`. Those days are disabled.
- Fixed a flex column that reached its `maxWidth`: it rendered 1px wider than `maxWidth` when the grid had free width left.
- Fixed pinned-end columns in the server HTML: they sat outside the visible part of the grid until the grid measured its box in the browser. They sit at the end of the visible part from the start.
- Changed the grid cells: only a cell that matches the search carries the classes of the search highlight, so the server HTML of a grid with 270 visible cells is about 48% smaller (385 kB to 202 kB) and each cell element holds about 700 bytes less.
- Fixed a fast scroll up or to the left: the end of each scroll step read as a turn of direction, so the grid rendered its rows or columns a second time. A 600 px step up costs about 6 ms of script, style, and layout instead of 26 ms, and a 600 px step to the left about 8 ms instead of 17 ms.
- Fixed a fast horizontal scroll in a `dir="rtl"` grid: the grid rendered its extra columns for a fast scroll behind the scroll instead of ahead of it. It renders them ahead, as in a left-to-right grid. 2.1 had the same bug.
- **Breaking:** `data-grid-toolbar` and `data-grid-sort-list` load @dnd-kit in a chunk of its own after the filter menu or the sort button mounts, so a page with either add-on loads about 115 kB less script (37 kB gzipped). Until that chunk is in, the filter and sort rows show and work without pointer drag, and ArrowUp and ArrowDown on the drag handle reorder them. A popup that is open when the chunk arrives keeps its rows; pointer drag works from the next open. In 2.1, pointer drag worked on every open. When the load fails, the error goes to `reportError` once, and the next open of a menu asks for the chunk again. A test that drags a row right after the page loads waits for the chunk, or reorders with ArrowUp and ArrowDown on the handle. <!-- row: lazy-dnd-kit -->
- Fixed the `prev` of a cell that one paste, fill, clear, or `updateCells` call writes twice: when the cell held `null` or `undefined` before, `prev` held the first written value, so undo restored a value the cell never held. `prev` is the value before the write.
- **Breaking:** a function `validate` gets the row before the write for each cell of an `updateCells` or `updateRows` call, as in a paste, a fill, or a call with an async schema. In 2.1, a cell after the first of a row got the row with the earlier cells of the call written, and `validateMany` passed that cell without its answer, so `updateRows` wrote a value that `validateMany` refused. To compare two fields of a row, use `validateRow`: it reads the written row and flags its cells, and the values still commit. <!-- row: update-cells-prewrite-row -->
- Fixed `updateCells` and `updateRows` with a patch for a row id the grid does not hold: `ctx.batch` of a function `validate` held a cell with no `row`, so a `validateMany` that read `row` threw and the grid refused every cell of the column. `ctx.batch` holds only loaded rows.
- **Breaking:** a row move (`reorderRows`, `moveRowsBy`, the drag handle, and the move keys) does nothing on a grid with a client `groupBy`, and reports `"view-ordered"`. In 2.1, it read the view rows as data indices, so it moved other rows than the ones shown, and sent that move to `onDataChange` and `onSave`. To move rows, clear `groupBy` first. <!-- row: move-client-groups -->
- **Breaking:** `api.store.getState()` and the plugin read state no longer have the `plugins` field, the grid's resolved plugin list. The `data-grid-sdk` export `pluginCellMenuItems` is `useDataGridPluginCellMenuItems()`, a hook that returns the function. <!-- row: read-state-plugins -->
- Fixed `insertRowsAt` and `duplicateRows` on a grid with a client `groupBy`: the checked rows and the active cell shifted by position, so they moved onto other rows when the new row landed in another group. They follow their rows, and an active cell on a group row stays on that group.
- Fixed `applyCellUpdates` on a column with an async schema: when the rows moved before the schema answered, the values landed on the rows that then sat at the given view rows. The write holds the `validate` gate, lands on the rows it targeted, and is dropped when one of them is gone or the sort or filter changed.
- Fixed `updateCells` with `reorder: "defer"` or `"frame"` followed by hiding or showing a column, and with `reorder: "frame"` followed by a page change: the grid dropped the rows it still had to re-place, so they stayed out of order and `reconcileView` did not move them. The next frame or `reconcileView` re-places them.
- Fixed the checked-rows announcement on a grid with a client `groupBy`: its count included the checked group rows. It counts the data rows.
- Fixed a row drag across a change of the view rows, such as a page change or a new `data` array: the drop moved the rows that sat at the dragged positions when the drag started, which then could be other rows. Such a drop moves nothing. A row drag also ends when the grid loses its pointer capture.
- Fixed `duplicateRows` when `duplicateRow` returns `undefined` for a source row: the `index` of each later `insert` operation was one too high, and the checked rows below shifted onto other rows. Both count only the copies that land.
- Fixed `selectAll` (Mod+A) in a grid without rows or visible columns: it selected a cell that does not exist. It selects nothing. `setRowCheckedAt` ignores an index outside the view.
- Fixed the `onGateAborted` reason of a pending `validateRow` whose row left the data: it was `"superseded"`. It is `"changed"`, as the gate docs state.
- Fixed a Standard Schema whose `validate` returns a thenable that is not a native `Promise`: the grid read it as a sync answer and wrote `undefined`. It waits for the thenable like for a promise.
- Fixed the async validation of a paste, fill, clear, or `updateCells` batch: the first async cell ran alone, and the other 31 validations started only after its answer. They start at once.
- Fixed a render that passes a new `cellTypes` and a new `filterState` together: the grid set `matchCase` on the filters from the old cell types. It reads the new ones.
- Fixed a `lookup` column with `labelCacheKey`: opening the editor dropped the remembered labels, so a later paste of a shown or listed label was refused or stored as a key. The editor keeps them, as the cells do.
- Fixed a `lookup` key whose label changed: a paste of the old label stored the key with the old label. It stores the key with the label that a cell, the editor, or a copy showed last.
- Fixed `parseFilterState` of `data-grid-url-state` on a link whose 64th filter sits in a negated group: it stopped reading at that filter, never saw the group close, and dropped the whole group, so the grid showed the rows the group excluded. It keeps reading the group marks after the 64th filter.
- Fixed the `dateTime` editor of `data-grid-date-time` when its calendar code failed to load: the editor broke on that open and on every later open. The editor keeps its input, the failure goes to `reportError`, and the next open loads the calendar again.
- Fixed the `accept` of `Dropzone`: a wildcard MIME type with a capital letter, such as `"Image/*"`, matched no file, and an extension without its dot, such as `"csv"`, matched any name that ends in those letters, such as `notcsv`. A wildcard matches in any case, and `"csv"` matches like `".csv"`.
- Fixed `useDataGridUrlPagination` past page 1,000,000: it wrote the page to the URL, which then read as page 1. It writes page 1,000,000, the highest page the URL holds.
- Fixed `createLocalStorageViewsStorage` after a failed save: the page kept its unsaved views over every newer document that another tab saved later. A save in another tab now replaces the unsaved views.
- Fixed the example `data-grid-detail-panel-demo`: after an edit, the side panel showed the old values of the row. The panel reads the rows that the grid edits.
- Fixed the example `data-grid-io-hooks-demo`: a second import of the sample file added rows with the ids of the first one, so an edit of such a row wrote to the first row. A taken or empty id gets a number suffix.
- Fixed the examples `data-grid-actions-demo` (Edit opens the Name cell by row id and column id), `data-grid-cell-errors-demo` (an error that is no list of refused cells stays an error), `data-grid-lazy-demo` (the grid is read-only, because it has no `onSave` and an unloaded row dropped its edits), and `data-grid-io-demo` and `data-grid-export-all-demo` (imported rows get a random id, so a reload cannot repeat one).
- Fixed small faults of the examples: `data-grid-async-gates-demo` upper-cases only pasted SKUs, not labels; the window count of `data-grid-lazy-react-query-demo` follows the query cache; the log lines of `data-grid-id-swap-demo`, `data-grid-row-action-results-demo`, `data-grid-save-conflict-demo`, and `data-grid-write-ack-demo` have stable keys; `data-grid-validation-demo` passes the history plugin; the cursor and pagination examples keep one empty array while a page loads; and `data-grid-custom-cell-demo` passes one `cellTypes` object.
- Fixed the example `data-grid-open-ended-demo`: it passed five of the `providerProps` and none of the `rootProps`, so the grid showed no loading state, no load error, and no Retry. It passes both. Because it has no `onSave`, it is read-only, and its columns do not sort or filter, which the fake server does not support.
- Fixed the examples `data-grid-server-query-demo`, `data-grid-server-grouping-demo`, and `data-grid-server-pivot-demo`: if the in-browser database did not start, they showed the start text without end. They show the error, and they close the database when they unmount. The seed of `data-grid-server-query-demo-db` binds its values as a parameter.
- Fixed the example `data-grid-announcements-demo`: next to a second grid, its "Last announcement" line showed the text of the first live region on the page. It reads `useDataGridLiveAnnouncement()` of its own grid.
- Fixed the examples that lost edits or repeated ids: `data-grid-cursor-react-query-demo` and `data-grid-cursor-swr-demo` are read-only, because they store no edit; `data-grid-export-all-demo` saves edits to its fake server; and `data-grid-playground-demo` gives imported rows a random id.
- Fixed the development warning of `data-grid-io` when an xlsx export of the loaded rows stops at the Excel sheet limit of 1,048,576 rows: it named `maxRows` as the cause. It names the Excel sheet limit.
- Fixed an import route on a Drizzle factory of `data-grid-server-query`: the rows of `parseImportRows` hold dates as text, so an insert into a Drizzle `timestamp` or `date({ mode: "date" })` column threw. `query.parseImportRows(input, { context })` reads with the columns, `limits`, and `rowScope` of the factory: it gives each value in the form the ORM writes, keyed by field, skips the primary key the client sent, and writes the `rowScope` values onto every row over any client value, as the inserts of `save` do. The standalone `parseImportRows` applies no `rowScope` and keeps the client's primary key.
- Fixed the header row of a grid without column groups: it had no `aria-rowindex`, while the body rows count from 2. It carries `aria-rowindex="1"`.
- Fixed the `date` editor when its calendar code failed to load: the editor broke on that open and on every later open. The editor keeps its input, the failure goes to `reportError`, and the next open of the calendar loads it again.
- Fixed `deleteRows`, `duplicateRows`, and their `At` forms on a large selection: they moved the rest of the rows once per row, so 50,000 of 100,000 rows took about half a second, and the time grew with the square of the rows. Fixed `insertRowsAt` with more than about 100,000 rows, and a write with as many `validationMode: "warn"` failures: they threw a `RangeError`.
- Fixed a `rowHeight` of `NaN`, `0`, a negative number, or `Infinity`: the rows had no usable height and the scroll height was `NaN`. Such a value takes the `density` height, and a development warning names it.
- Added `dataRowIndex` to the `renderDetail` ctx: the index of the row in `data`, as `hasDetail` and `detailHeight` get it. It stays when a sort moves the row; `viewRowIndex` does not.
- Exported `ExpandedState` from `data-grid`, so a controlled `expanded` or `detailExpanded` needs no import from `data-grid-sdk`.
- Fixed the held tree toggle: it is `aria-disabled` and keeps pointer events, so its `labels.grouping.heldOpen` reason shows on hover. It no longer has the `disabled` attribute, so a `:disabled` selector or `toBeDisabled()` in a test must change. The tree menu item shows the same reason as a tooltip.
- Changed the development warning for a `CellRef` that misses the view: it lists a closed tree parent, a filter, and another page as causes, and says to call `reveal(rowId)` in a tree.
- Changed the tree warning for a self-parent or a cycle: it names the first row id. The duplicate-id warning names the first duplicate id.
- Fixed the development warning for detail and tree props given without their feature: it fires for any of them (such as `hasDetail`, `detailToggleColumn`, or `treeToggleColumn`), not only for `renderDetail` or `getParentId`.
- Fixed the field widths of the filter menu: a value field in a filter group shrank to a few pixels. The menu now grows to fit its rows, and every value field keeps at least 7rem. On a narrow screen a group's join moves to its own line and a range filter stacks its two inputs; from 640 px up, deep groups scroll sideways instead of squeezing their fields, with the scrollbar at the bottom of the list. The field and operator lists can be wider than their trigger and stay inside the viewport.
- Added a live demo to each learning-path and server-path step that changes what the grid shows, and to ten server data pages. New examples: `data-grid-learn-columns-demo`, `data-grid-learn-edit-demo`, `data-grid-learn-state-demo`, `data-grid-learn-toolbar-demo`, `data-grid-learn-style-demo`, `data-grid-learn-server-rows-demo`, `data-grid-learn-failures-demo`, `data-grid-learn-streaming-demo`, `data-grid-save-revert-demo`, `data-grid-push-verdict-demo`, `data-grid-broadcast-selection-demo`, `data-grid-refresh-rows-demo`, `data-grid-url-pages-demo`, and, over an in-browser PostgreSQL, `data-grid-selection-query-demo`, `data-grid-save-query-demo`, and `data-grid-cursor-query-demo`.

## 2.1.0 - 2026-11-23

- **Breaking:** the loading bar of a grid with rows shows after the load has run for 150 ms, so a fast answer, such as the answer to a server spec change while the old rows stay on screen, shows no bar. `aria-busy` and the screen reader progress element turn on at once. `--grid-loading-bar-delay` sets the delay; `0ms` shows the bar at once. Set `--grid-loading-bar-delay: 0ms` for the 2.0 timing. <!-- row: loading-bar-delay -->
- Fixed a grid blanking for one frame when a filter, a search, a group change, or a server answer left fewer rows than the scroll position. The grid shows the last rows at once and moves the scroll to the end of the shorter content before the frame paints.
- Fixed a grouped or pivoted grid failing to build its rows when a group key held a lone surrogate, such as the JSON escape `"\ud800"` in a server answer. This hit client groups, the `groupBy` keys of a client pivot, and server groups. The group id encodes a lone surrogate as `%u` and its 4 hex digits, so the id stays unique. Other keys keep their ids.
- Fixed the group aggregates of a grouped grid with client pagination going back to their old values on a page change after a `"stream"` write to an aggregate column.
- Fixed the development warning "data array identity changed with no row changes" on a grouped or pivoted server grid when an answer filled only group rows. The hook keeps the `data` array when its rows stay the same.
- Added the pivot items of the header menu in `data-grid-context-menu`: **Pivot by** on a column that can group and is not a group column, and **Turn off pivot** while a pivot is on. Both need `groupBy`, call `setPivot`, and have the ids `pivot-by`, `pivot-off`, and `sep-pivot`. `labels.pivot.pivotBy` and `labels.pivot.turnOff` name them. On a server grid, **Pivot by** needs `spec.aggregates` and a sortable column; `ServerGroupLayout.pivotable: false` hides it. The last ungroup (`setGroupBy([])`, the menu, or the group panel) turns the pivot off too and fires `onPivotChange` with `{ columnIds: [] }`.
- Added the pivot column to `DataGridSortList`: under a pivot, the list offers the hidden pivot column with the name from `labels.pivot.sortColumn`, and its sort orders the generated columns. Generated columns do not appear.
- Added `pivot`, `defaultPivot`, and `onPivotChange` to `useDataGridServerRows`. The hook hands the grid `pivot` and `onPivotChange`, so a `setPivot` call or a pivot menu item sends the next request with `spec.pivot`, and the off value `{ columnIds: [] }` removes it. A controlled `pivot` wins over `spec.pivot`, and `defaultPivot` (a value, or a function that runs once on the client after mount) seeds it when `defaultSpec` has none; a controlled `spec` or `pivot` ignores it. `onPivotChange` fires after the grid changes the pivot.
- Fixed a server grid flashing when its sort, filter, search, groups, pivot, or page changed. `useDataGridServerRows` keeps the old rows and columns on screen, with `aria-busy` and the loading bar, until the answers for the rendered rows land. While the old rows are held, the grid refuses user gestures that write: edit start and commit, paste, fill, cut, delete, find-and-replace, import, row operations, undo, and redo. A refused row action returns the reason `"server-held"`, an `updateCells` patch skips with it, and a refused `commitChange` warns once in development. An open edit ends with result `"cancel"` when the hold starts, also on every spec change of a flat scroll grid. `readOnly`, `data-readonly`, and `aria-readonly` stay as they are. Consumer writes pass: `updateCells`, `updateRows`, `editRows`, `commitChange` with a source that no gesture uses (such as `"app"` or `"stream"`), `replaceRowId`, and a save that settles change the held rows. A call with a gesture source (`"paste"`, `"fill"`, `"cut"`, `"delete"`, `"replace"`, `"row-operation"`, `"history"`, or `"import"`) is refused like the gesture. A cell write keeps its value when the answers land. A row that was saving before the change keeps its local value, and its refresh goes to the engine that answers the spec. Meanwhile `selectAllMatching()` answers `server-held` and `useDataGridSelectedRows` counts `null` for all matching rows. The empty state shows only after an answer with zero rows, and an error keeps the old rows next to the error bar, also across a switch between grouped and flat rows; a refresh or a retry then goes to the engine that answers the new spec. Before, a grouped or pivoted grid showed the empty state and a flat scroll grid showed placeholder rows until the answer landed. A grouped grid keeps its scroll position across the change; it went back to the top before. Migration: to keep the behavior from before, pass `enableHold: false` to `useDataGridServerRows`. The hold then never starts, and the grid behaves as in 2.0: a flat scroll grid shows placeholder rows, a flat page keeps its rows until the next page lands, a grouped or pivoted grid shows the empty state, and no gesture write is refused.
- **Breaking:** `setGroupBy`, `toggleGroupBy`, and the group panel under `groupMode="server"` with a controlled `groupBy` emit `onGroupByChange` and keep the shown group columns until the `groupBy` prop brings them with the new layout. A second gesture builds on the emitted columns. Before, the grid showed the new columns at once, with the rows ungrouped in between. Migration: pass the value of `onGroupByChange` back as `groupBy`; `useDataGridServerRows` does it, and a `groupBy` you never update makes the gesture do nothing. <!-- row: server-group-by-gesture -->
- **Breaking:** `refresh()` during the first load of a scroll source aborts the request in flight and asks again. Before, it joined that request. Call `refresh()` only after the first answer if that request must finish. <!-- row: refresh-first-load -->
- Fixed the active cell outline and the selection tint of a group row covering only the first column of the group label. They cover every column of the label, also in a pinned first column and under right-to-left. The keys treat the label as one cell: ArrowRight goes to the first column after the label, ArrowLeft inside the label stays on it, and Shift+arrows extend over the whole label. A `Tab` bound to `moveRight` also goes to the first column after the label, and leaves the grid from the label only when the label covers every column. A `Tab` bound to `moveLeft` leaves the grid from the label.
- Fixed `createSupabaseGridQuery` refusing a group level on a `timestamp` or `timestamptz` column with microseconds, such as one that `now()` fills. The grid function groups the column by its millisecond, and a group drills to every row of that millisecond. Run `grid-query.sql` again on each database to get the fix. Your wrappers keep working.
- Fixed an `epoch-ms` or `epoch-s` column that the driver answers as digit text showing an empty date in rows, group keys, and `min` and `max`. This hit an `int8` column under node-postgres with Drizzle and Kysely, and every epoch group key and aggregate of `createSupabaseGridQuery`. The layer reads the digits, with an optional leading minus, as the epoch number of the column's storage. A value outside the JavaScript date range shows empty.
- Added the optional adapter capability `millisecondInstantKeys` (default `false`). With it, `selectGroups` keys a `native` time column by its millisecond, and a group path holds that whole millisecond. Drizzle and Kysely on PostgreSQL set it, and so does `createSupabaseGridQuery`.
- Added the client pivot: the `pivot`, `defaultPivot`, and `onPivotChange` props, typed by the `PivotSpec` export of `data-grid`, and the `setPivot` action turn the group rows of `groupBy` into one generated column per key of the pivot column and per column with a built-in `aggregate`, on a local array and under client pagination. `onPivotChange` emits `{ columnIds: [] }` when the pivot turns off. A stream write to a value column and a row appended in a known group and key refresh the cells of the groups that hold the row in place. A stream write to the pivot column, a `groupBy` column, or a filter column, and `replaceRowIds`, rebuild the pivot at the next frame. `commitChange`, undo, redo, and every other change rebuild it at once. A pivot without `groupBy` and an unknown or non-groupable pivot column keep the grid grouped without the pivot. A lazy source, `totalRowCount`, `sortMode="server"`, and a pivot above 1,000,000 cells show the rows ungrouped. Each case warns in development.
- Added the pivot to saved views: a view keeps `pivotColumnId` and `pivotWidths`, the widths of up to 200 generated columns, and opening it calls `setPivot`. A width waits until its generated column is in the held set. A restore turns off a pivot that the grid would ignore: an unknown or non-groupable column, a `groupBy` column, or a view without `groupBy`. An imported view file drops a pivot on a column it hides, as it drops sorts, groups, and filters there. A view saved without a pivot holds `pivotColumnId: null` and turns the pivot off; a stored view without the field leaves the pivot as it is. On a server grid, the `pivot` and `onPivotChange` of `useDataGridServerRows` carry the pivot into the hook `spec`. Saved views and URL state read the requested `groupBy` while a server grid holds the old groups on screen.
- Added `spec.pivot` to `createPrismaGridQuery`, through the object API only. It answers the same keys, empty key, cut, and cells as Drizzle and Kysely on SQLite and PostgreSQL. On SQLite a decimal key with `scale` is text with its scale digits, as the Prisma group keys are. A pivot column with more than `maxGroupRows` keys, or a page whose groups times its kept keys exceed 40,000, answers `limit-exceeded`. On PostgreSQL a native enum pivot column answers `unsupported`, and so does a `sum`, `min`, or `max` of a decimal column on SQLite.
- **Breaking:** the active cell of a grouped grid, on the group row or on one of its rows, moves to the nearest parent group that stays when its group leaves the view. Before, it landed on another record. An active cell on a row whose group stays, on a server group row whose block unloaded, or on a top-level group that left stays at its row index. Read the active cell by row id, not by index. <!-- row: active-cell-group-fallback -->
- Fixed `aria-level`, `aria-posinset`, and `aria-setsize` of a grouped server grid while some rows are unloaded. A group row counts its position in the whole set, the set size comes from the child count the server sends, and an unloaded top-level row after an open group reads level 1.
- **Breaking:** `aria-posinset` and `aria-setsize` of the top-level group rows under client pagination count the page, as the rows do. They counted the whole result before, and a row on a page that does not start the result read a wrong position. Tests that read the old position must expect the page position. <!-- row: group-aria-position-paged -->
- Fixed the server group keys of a `time` column in `createGridQuery`. Drizzle and Kysely on PostgreSQL group a `native` timestamp by its millisecond, so each group drills to all of its rows. Before, rows a few microseconds apart answered one key several times, and the key drilled to no row. A stored text instant with a digit after the millisecond answers `unsupported`.
- **Breaking:** `parseQuery`, `parseImportRows`, `validateChange`, and `rowScope` refuse an instant with a nonzero digit after the millisecond, such as `.123456+00`. Before, they cut it to the millisecond. A filter value or group key answers `unsupported-value`, an import or write cell is a `too-many-decimals` refusal, and a `rowScope` value throws. Trailing zeros pass. Cut the value to the millisecond before the import. <!-- row: query-sub-ms-instants -->
- Fixed a filter with a fraction of a second on an `epoch-s` column failing in the PostgreSQL driver. `gt` and `lte` round the bound down to the whole second, and `gte` and `lt` round it up. An exact test with a fraction answers `unsupported-value`, and so does an import or write value with one. A cursor key with one answers `bad-cursor`.
- Fixed an `int8` sum on SQLite losing the digits past 2^53 in the driver. The layer reads the sum as text, so `9007199254740995` keeps every digit. A `decimal` sum on SQLite stays a float, because SQLite sums it as REAL.
- Fixed the active cell of a group row in a pinned column hiding the selection tint: the group label paints the tint whenever it is inside a selected range, and a pinned aggregate cell paints it while it is active and inside the range.
- **Breaking:** a reducer over a number column of `createGridQuery` answers a JavaScript number in group and flat aggregates. Before, a `sum`, `min`, or `max` of a decimal column on PostgreSQL answered text and showed empty in the grid. A value with more than 15 significant digits that is not a safe integer answers a decimal string, so an `int8` or `decimal` sum keeps every digit. `avg`, a `float` column, and pivot cells stay numbers, and a pivot cell keeps at most 15 significant digits. Read a string aggregate as an exact decimal, not as a number. <!-- row: decimal-aggregate-wire -->
- Fixed a server group row showing empty for a string aggregate. The grid keeps a decimal string for each reducer, and a text or date string for `min` and `max`, up to 1,024 characters. The group row shows it. Another string shows empty and warns in development.
- Fixed a `number` cell skipping `format` and `decimals` for a decimal string, such as a `scale` column of the query layer. In every mode, the cell formats and rounds the exact digits of a decimal string up to 1,024 characters, so `"12345678901234567.89"` keeps every digit. Copy, export, quick search, and the fill source read `toText`: it rounds a decimal string with more fraction digits than `decimals`, and keeps a shorter one as it is. A number shows as before.
- Fixed `useDataGridServerAggregate` cutting text at 1,000 characters. It cuts text at 1,024 characters, and drops a longer decimal string, because a cut changes its value.
- Fixed the grid, header included, blanking for single frames while scrolling in Firefox, mostly upward. The sticky viewport no longer sits in an absolutely positioned, clipped track.
- **Breaking:** `parseQuery`, `parseImportRows`, and `validateChange` refuse short exponent text that builds a huge number. An int or decimal value that expands beyond `maxNumberLength` digits, such as `1e9999` or `1e50`, is refused, where it was built before. A filter value or group key answers `invalid-value`, a search phrase matches no int or decimal column, an import or change cell answers `out-of-range`, and a decimal row id answers `not-an-id` from `validateChange` and `invalid-value` as a `parseSelection` excluded id. Trailing zeros do not count, so `1.000e-9` passes. Raise `maxNumberLength` to accept longer values. A float keeps its exponent, and a float filter value clamps by sign as before. An int cell with a fraction, such as `1e-50`, still answers `not-a-whole-number`, and a decimal cell with more places than its `scale` answers `too-many-decimals`. Write such a value in a form within `maxNumberLength` digits, or raise the limit. <!-- row: number-bound-expansion -->
- Fixed `parseImportRows` and the rows answer of `createGridQuery` setting the row's prototype for a mapped column with the id `__proto__`. The value is a plain key of the row.
- Added server pivot to `createGridQuery`. A groups request with `spec.pivot = { columnIds: [id] }` answers `pivotColumns` (one generated column per pivot key and value, key-major), `pivotOmitted`, and `pivotCells` per group row, with one number or `null` per generated column. The values are `spec.aggregates`. The limit `maxPivotColumns` (default 200) caps keys times values: the layer keeps the first keys in key order and counts the cut columns in `pivotOmitted`. An adapter turns pivot on with the capability `pivot` and the executor call `selectPivotKeys`; without them, a pivot is `unsupported`. `createDrizzleGridQuery` and `createKyselyGridQuery` turn it on; their group SQL without a pivot does not change. `createSupabaseGridQuery` turns it on when `rpc` is set: its grid function answers the keys and the cells, and its argument `max_pivot_columns` (default 200) caps the cells per group in SQL; a lower value cuts the keys, and `pivotOmitted` counts the cut columns. Without `rpc`, a pivot is `unsupported`. A `time` pivot column is `unsupported`. A `maxPivotColumns` over 200 reads as 200. A stored key with no exact test (a native enum value outside `choices`, a number over `maxNumberLength`) drops, and its columns count in `pivotOmitted`.
- Added `paging: "cursor"` to `createDrizzleGridQuery` and `createKyselyGridQuery`. `fetchRows` then answers `{ rows, hasMore, nextCursor }` with a keyset cursor and runs no count query. Every sortable text and `select` column needs `maxLength`, or the factory throws at creation.
- Added the last type parameter `TCursor` to `GridQuery` and `RowsAnswer`. It defaults to `never`, so existing types do not change. A cursor factory sets it to `string`.
- Added the error code `bad-cursor` (400) for a cursor that does not parse, is over `maxCursorBytes`, or comes from another filter or sort.
- Added the limit `maxCursorBytes` (default 2,048). It bounds the cursor text before the layer decodes it.
- Added `query.selection` and `query.selectionPlan`. `selection` answers the count of the rows of a `DataGridSelectedRows` value within `rowScope`, and with `include` one page of their ids or rows. `selectionPlan` gives the filter of a bulk write over the same rows.
- Added the limit `maxSelectionIds` (default 200,000). It bounds `ids` and `excludedIds` of a selection.
- Added `query.validateChange` and `query.save(apply)`. `save` checks the `DataChange` of `onSave` against the column map and `rowScope`, hands the scoped writes to `apply`, and answers `{ rejected }`. A write that matches no row answers `not-found`. The limits `maxChangeOps` (default 10,000) and `maxChangeBytes` (default 8 MiB) bound one change.
- Added optional adapter capabilities for ORM adapters that cannot run SQL: `caseInsensitiveText: "like-only"`, `caseSensitiveLike`, `nativeLike`, `expressionValues`, `blankTextAggregates`, `maxBoundIds`, and `exactInstantKeys`. The core refuses a request that an adapter cannot answer with `unsupported` or `limit-exceeded` before it calls the adapter. Drizzle and Kysely use none of these restrictions.
- **Breaking:** an executor that sets `likeEscape: false` gets `unsupported-value` for `%` and `_` in a LIKE value. Before, the core passed them to the executor. Escape in the executor, or set `likeEscape: true`. <!-- row: like-escape-refusal -->
- Added the pivot wire types of a server grid: `ServerSpec.pivot` (`{ columnIds }`, 1 column), `pivotColumns` and `pivotOmitted` on `ServerGroupsAnswer`, `pivotCells` on `ServerGroupRow`, and `ServerGroupLayout.pivot`. `parseServerSpec` reads `pivot`: it needs `groupBy` and `aggregates`, and refuses an unknown or ungroupable column and a column in `groupBy`. A spec without `pivot` keeps its request and its `serverSpecKey`.
- Added server pivot to the grid. With `groupLayout.pivot`, the grid shows the `groupBy` column and at most 200 read-only generated columns, and keeps the order, pins, and hidden state of the source columns for when pivot turns off. Pivot rows show their cells at every `groupBy` level. A pivot row above the innermost level opens and closes like a group row, through its toggle, Enter, the arrows, and the menu. An innermost pivot row has no toggle and no `aria-expanded`; Enter starts no edit, and the arrows move. Generated columns offer no sort, filter, move, pin, or header menu; they resize for the session only, and the layout, the URL, and saved views never hold their ids. The header checkbox is disabled, and `selectAllMatching()` does nothing and warns in development. A consumer column id that starts with `__pivot:` or `__pivotgroup:` drops under pivot with a development error. `labels.pivot` holds the header texts, the full column name, and the "+N more columns" note below the grid. Selection values, selection stats, and Ctrl+Arrow read the pivot cells. A pivot grid announces each group's position and set size: in the whole result in scroll mode, and in the page in pages mode. No pivot row joins the checked rows: `setRowCheckedAt`, `selectRow`, `checkRowRange`, and Shift+Space leave them unchecked, and the menu of an innermost pivot row offers only Copy.
- Added pivot to `useDataGridServerRows`. It sends `spec.pivot` from `spec` or `defaultSpec` on each groups request, in scroll and pages mode, with only the `groupBy` and pivot column sorts. It pivots 1 to 4 `groupBy` levels: a pivot row above the innermost level opens, its child list is a groups request with `spec.pivot`, and each child row carries its own cells. The first top-level answer after a spec change or `refresh()` sets `groupLayout.pivot`; until it lands, the previous held set stays, so the header keeps its columns. A child answer maps its cells into the held set by column id. `groupLayout.pivot.columns` keeps its identity while the generated ids stay equal, and so do the generated column defs when only `omitted` changes. A row of the innermost level never opens, so no `childKind: "rows"` request leaves; a scroll block or a page holds at most 200 groups, the pager offers only the `pageSizeOptions` up to 200 (or 200 alone) and emits `onPageSizeChange` with the largest of them for a larger size, and past 1,000,000 held cells, child lists included, the oldest group blocks unload while the blocks of the rendered rows and their open parent rows stay. With more than 4 `groupBy` levels or no aggregates, the request carries no `pivot` and the hook warns once in development. An ungrouped request never carries `pivot`.
- Added pivot cells to copy, export, print, find, and autosize. Print, find, and autosize read the text a pivot cell shows, in the column's number format like a group aggregate; copy and export read the cell type's `toText`, as for data cells. A pivot cell with no value is empty. An export or a print holds one row per pivot row whose cells landed, with the group key in the `groupBy` column; a header under a key's header group reads `key / value`, XLSX keeps pivot cells as numbers, and `formatCell` and `processCellForClipboard` do not run on pivot rows. Find matches pivot cells and the group key of each pivot row in the `groupBy` column, and replace leaves them unchanged. Copy, export, and print write the group key of a pivot row at every depth in the `groupBy` column. XLSX writes the group key as text, also for a number `groupBy` column. The status bar counts and sums the selected pivot cells and skips the group keys. An export or a print with `source` writes the source rows in the source columns and does not read the pivot view; a generated column id in `columns` rejects. A pivot cell that is not a finite number shows, copies, and exports empty. A right-click on a generated column header leaves the browser menu, unless `getHeaderMenuItems` returns at least one item for it.
- Added the example `data-grid-pivot-demo` and the Pivot docs page: 5,000 car sales pivoted on the client, with one row per region, one generated column per make, the revenue in each cell, and buttons that switch the pivot column to Financed or turn the pivot off through the controlled `pivot` prop and `onPivotChange`.
- Added the example `data-grid-server-pivot-demo`: a server pivot on an in-browser PostgreSQL, with one row per region, one generated column per car make, and the revenue in each cell.
- Changed the data of the examples `data-grid-server-query-demo`, `data-grid-server-grouping-demo`, and `data-grid-row-grouping-demo` to fictional car sales. Each row holds the region, dealership, make, customer, price, discount, and financed state of one sale, in place of the role, score, and active state of a user. The query demo adds the sale date. The grouping demos group by region, then dealership, and sum the price. The in-browser database of the query demos holds the table `car_sales` in place of `users`.
- Changed the data of the examples `data-grid-server-side-demo`, `data-grid-server-filter-demo`, `data-grid-server-totals-demo`, and `data-grid-server-selection-demo` to fictional car sales. The rows hold the customer, region, dealership, make, model, price, and financed state of one sale, in place of a name, role, age, and score. The totals demo sums the price, and the server-side demo sorts by price and pushes price changes. `createRemoteServer` takes an optional `rows` list and a `bumpNumbers` method in place of `bumpScores`.
- Added the registry item `data-grid-server-query-prisma`. `createPrismaGridQuery` and `definePrismaColumnMap` run the query layer with the Prisma Client object API on PostgreSQL and SQLite. The adapter refuses, before any call, a request that the object API has no exact form for. On SQLite a group `sum`, `min`, or `max` of a decimal column answers `unsupported`, because Prisma's SQLite driver types each aggregate column of a `groupBy` by its first row. A pivot follows the `spec.pivot` entry above.
- Added the registry item `data-grid-server-query-supabase`. `createSupabaseGridQuery` runs the query layer through a Supabase client over PostgREST. `grid-query.sql` defines the grid function that answers set values, aggregates, groups, and pivots; without `rpc`, they answer `unsupported`.
- Fixed a landing of a grouped server grid rendering every loaded group row again. Only the landed rows render.
- Fixed a header render rendering every header cell again. `DataGridHeaderCell` is memoized, so a header render after a landing renders no cell whose props did not change.
- Added the optional executor hook `nativeValue(column, value)`. The factory applies it to the values of `validateChange`, so an adapter can hand its driver `BigInt` or `Date` values.
- Changed the shared demo data to a user directory: realistic full names with matching `example.com` emails, ages 21 to 64, and `score` shown as "Logins (30 days)". The Score column header is now Logins (30 days), and the "Standing" column group is now "Activity".

## 2.0.0 - 2026-11-17

The [2.0 breaking changes](https://gridcn.vercel.app/docs/support-upgrades/breaking-changes-2-0) page shows the 1.3 form, the 2.0 form, and the change for each breaking entry below.

- **Breaking:** every consumer callback runs isolated, and a throw goes to `reportError` (the console error where the platform has none). `onDataChange`, `onSortChange`, `onFilterChange`, `onSearchTextChange`, `onPageChange`, `onPageSizeChange`, `onColumnLayoutChange`, `onColumnResizing`, `onValidationError`, and `onEditEnd` no longer rethrow after the other callbacks ran. Handle the error inside the callback, or listen for the page `error` event. <!-- row: callback-errors -->
- **Breaking:** `updateCells` and `updateRows` need `options.source`. A call without it writes nothing and skips each patch with reason `"no-source"`. Before, the call defaulted to `"stream"`. Pass `{ source: "stream" }` for a push and `{ source: "edit" }` for a user edit. <!-- row: update-cells-source -->
- **Breaking:** a new insert, duplicate, or delete aborts the pending `createRow`, `duplicateRow`, or `onBeforeDeleteRows` promise (`onGateAborted` reports `"superseded"`) instead of being ignored, and the skip reason `"gate-pending"` is gone. Handle a second request in the promise, or call the action once. <!-- row: gate-supersede -->
- **Breaking:** `checkedRowsLifetime` defaults to `'until-cleared'` when `rowMarkers` shows a checkbox (`'checkbox'`, `'both'`, or a `reorder-` mode with one), so a cell click keeps the checked rows. `'across-filters'` with `totalRowCount` and `'until-click'` without a checkbox are unchanged. Set `checkedRowsLifetime="until-click"` for the old behavior. `useDataGridSelectionConfig()` returns the lifetime that applies, so `'across-filters'` on a server-sorted or server-filtered grid without `totalRowCount` reads `'until-cleared'`. <!-- row: checked-rows-default -->
- **Breaking:** `headerClickBehavior` defaults to `"sort"` when `totalRowCount` is set, as `useDataGridServerRows` already did. Set `headerClickBehavior="select"` for the old behavior. <!-- row: header-click-default -->
- **Breaking:** `actions.selectAllMatching()` returns `{ ok: true }` or `{ ok: false, reason }` (`"disabled"`, `"needs-across-filters"`, `"needs-total-row-count"`) instead of `void`, and no longer warns. It works without `totalRowCount`: on a client grid it checks every row, and on a client-paged grid every page, counted by `useDataGridSelectedRows()`. The status bar banner offers "Select all N matching" on a paged grid. The header checkbox still checks the shown page. <!-- row: select-all-matching -->
- **Breaking:** the presence type `PresenceHighlight` is `ViewRangePresenceHighlight`. The shape is the same. <!-- row: view-range-highlight -->
- **Breaking:** text sorts use the collation of the `locale` prop (default `"en-US"`) instead of the language of the runtime. The `text`, `longText`, `url`, `select`, and `lookup` types, an untyped column, the text range filters (`gt`, `gte`, `lt`, `lte`, `isBetween`), and the value lists of the header filter and the filter menu sort alike on the server and in the browser, so a server-rendered grid no longer reorders on hydration. An app on a runtime with another language, such as Swedish, sees a different order for letters like `ä`, and a text range filter can keep other rows. The new `sortLocale` prop on `DataGridProvider` sets the sort language, and it defaults to the `locale` prop. A tag that is malformed or that the runtime does not support falls back to `"en-US"` with a development warning. A custom text `compare` calls `sortCollator().compare` from `data-grid-sdk` to follow it. `withSortLocale` from `data-grid-sdk` runs a synchronous callback under another locale, and warns once in development when the callback returns a promise, because the scope ends at the first `await`. Under `sortMode="server"` the grid does not sort rows, and the server keeps its own order. <!-- row: sort-locale -->
- **Breaking:** the `text`, `longText`, and `url` types sort with the numeric, case- and accent-insensitive collator that an untyped column uses. Before, they compared with `localeCompare`, so `item10` came before `item2`. After, `item2` comes before `item10`, and `a` ties with `ä` in `"en-US"`. To keep the old order for a column, set `sortCompare: (a, b) => a.name.localeCompare(b.name)`. <!-- row: text-collator -->
- **Breaking:** `pasteFromClipboard` of `useDataGridClipboard` resolves `"refused"` when the grid starts no paste: a read-only grid, an open editor, no paste target, a sync `processPaste` veto, or a text that parses to no cells. It resolved `"empty"` for these cases, and `"empty"` now means only that the clipboard holds no text. A read-only grid and an open editor resolve `"refused"` before the grid reads the clipboard, so they ask for no clipboard permission. Handle `"refused"` next to `"empty"`; an exhaustive `switch` over `PasteFromClipboardResult` needs the new case. <!-- row: paste-refused -->
- **Breaking:** `cut()` of `useDataGridClipboard` resolves `"refused"` and does nothing while a cell editor is open. Before, it cleared the cells, and the open editor could commit its draft over a cleared cell. Handle `"refused"` in an exhaustive `switch` over the result. <!-- row: cut-refused -->
- **Breaking:** a Cut writes its change with the new source `"cut"`. `onDataChange`, `onSave`, and `onValidationError` tell it from a Delete clear, which keeps `"delete"`. `useDataGridHistory` records `"cut"` by default. Before, a Cut reported `"delete"`. Add `"cut"` where your code checks for `"delete"`, and to a custom `recordSources` list. <!-- row: cut-source -->
- **Breaking:** `sanitizeClipboardFormulas` defaults to `true`. A copy or cut prefixes formula-like cells (a leading `=`, `+`, `-`, `@`, TAB, or CR; plain numbers are exempt) with `'`, so a spreadsheet does not run them. A paste back into the grid still restores the raw value. CSV export already neutralizes formulas. Before, the copy kept the raw text. To copy raw text, set `sanitizeClipboardFormulas={false}`. <!-- row: clipboard-formulas -->
- **Breaking:** `open()` of `useDataGridFindReplace` opens the find mode by default, the same as Mod+F. Before, it opened the replace mode. To show the Replace field, call `open("replace")`. <!-- row: find-replace-open -->
- **Breaking:** CSV delimiter detection no longer guesses the U+001E and U+001F control characters. A file that uses one of them as separator reads as one comma column. <!-- row: csv-control-chars -->
- **Breaking:** the import dialog takes no import on a `readOnly` grid, also with `onImport`. The confirm button stays disabled and the dialog shows `labels.io.importReadOnly`. Before, an `onImport` grid imported while `readOnly`. To import, clear `readOnly` while the dialog is open. <!-- row: import-readonly -->
- **Breaking:** a row move (`reorderRows`, `moveRowsBy`, the row drag, and the move keys) does nothing while a server sort is active, and reports `"view-ordered"` to `onRowActionSkipped`, as under a client sort. Before, the move changed the loaded rows, and the next fetch put the server order back. To move rows on a server grid, clear the sort first. <!-- row: move-server-sort -->
- **Breaking:** `useDataGridPagination` is client-only (it slices an array for a list outside the grid). Server mode moved to `useDataGridServerPager({ page, pageSize, totalRowCount, hasMore, onPageChange })`, which returns `{ pager }` and hides the page-size select without `onPageSizeChange` instead of dropping a size change with a warning. The type `UseDataGridPaginationServerOptions` is now `UseDataGridServerPagerOptions`. To page a grid, set `pageSize` on the provider instead of passing `pageData`. <!-- row: server-pager -->
- **Breaking:** the barrels of `data-grid-toolbar`, `data-grid-io`, and `data-grid-keybindings` no longer export helpers that nothing teaches: `operatorsForColumnType`, `operatorLabel`, `operatorHasValue`, `buildExportHeaders`, `quoteCsvField`, `downloadBlob`, `IMPORT_PREVIEW_ROW_COUNT`, `labelForAction`, and the keybinding category helpers (`KEYBINDING_CATEGORIES`, `ACTION_CATEGORY`, `categoryForAction`, `categoryLabel`, `KeybindingCategory`). <!-- row: barrel-helpers -->
- **Breaking:** one name for the size of a pagination result and one result shape. `useDataGridPagination` returns `{ pageData, pager }` (was `{ pageData, controls }`), and `total` is `totalRowCount: number | null` (`null` for unknown) in the server options of `useDataGridPagination` (now `useDataGridServerPager`) and in `pager`. Client mode takes `defaultPageSize` for the first size (`pageSize` now controls it), `defaultPage` for the first page, and `pageSize` with `onPageSizeChange` to control the size. `reconcilePage` is removed: a `useDataGridServerPager` page outside `[1, pageCount]` always calls `onPageChange` once with the clamped page, never while the count is 0. `pageCount`, `clampPage`, `pageRange`, `pageWindow`, and `DEFAULT_PAGE_SIZES` leave the `data-grid-pagination` barrel. Migrate: `const { pageData, pager } = useDataGridPagination({ data, defaultPageSize: 25 })`, spread `{...pager}` into `DataGridPaginationBar`, and read `pager.totalRowCount`. <!-- row: pagination-shape -->
- **Breaking:** twelve exports leave the `data-grid` barrel because nothing teaches them: `useDataGridRowCount`, `useDataGridHasActiveCell`, `useDataGridIsSearchMatch`, `useDataGridIsRowSelected`, `useDataGridIsRowChannelSelected`, `useDataGridIsRowCellSelected`, `useDataGridAllRowsSelected`, `useDataGridHeaderClickBehavior`, `useDataGridRowMarkers`, `useDataGridSelectionConfig`, `deepMergeLabels`, and `measureTextWidths`. Read the store values of the hooks with a hook from `createDataGridSelector`. `useDataGridSelectionConfig` and `deepMergeLabels` import from `data-grid-sdk`. `measureTextWidths` has no public replacement; `actions.autosizeColumns()` measures the columns. <!-- row: core-exports -->
- **Breaking:** one prop, `checkedRowsLifetime`, replaces `keepCheckedRows` and `keepHiddenCheckedRows`. It takes `'until-click'` (default without `totalRowCount`: a cell click clears the checked rows), `'until-cleared'` (the checks stay across cell clicks, arrow keys, and Shift or Ctrl clicks; only Escape, the checkboxes, Ctrl+A, a click on a row number, `clearSelection()`, and row deletes change them), or `'across-filters'` (`'until-cleared'`, and a checked row that leaves the view is remembered by row id and checked again when it returns). A grid with `totalRowCount` defaults to `'across-filters'`; an explicit value always wins. `useDataGridSelectionConfig()` returns `checkedRowsLifetime` instead of `keepCheckedRows`, and `useDataGridServerRows` sets `checkedRowsLifetime: "across-filters"` in `gridProps`. The type `CheckedRowsLifetime` is exported from `data-grid`. A dev warning appears once per grid when `'across-filters'` falls back to `'until-cleared'`, as the old memory did. Migrate: <!-- row: checked-rows-lifetime -->
- **Breaking:** `printGrid` and the print button take `paperSize` only. The `pageSize` option and the `PrintPageSize` type are removed. Rename `pageSize` to `paperSize`. <!-- row: print-page-size -->
- **Breaking:** when two import columns map to one grid column, the first one wins and the later import column is skipped. Before, the later one wrote last. The same holds for `mapColumn` results, and for two grid columns with the same label, where the first column takes the header. `setMapping` moves a grid column from its previous import column to the new one. <!-- row: import-duplicate-mapping -->
- **Breaking:** `printGrid` returns `Promise<{ rowCount, truncated }>` instead of `void`. Without `source` the table and the print dialog still open before the call returns, so a caller that ignored the result keeps working. `useDataGridPrint().printGrid` returns the same promise. Add `await` or `.catch` to handle a rejection (an aborted `signal`, a failing `source`, a `css` over 65,536 characters). <!-- row: print-promise -->

  | Before | After |
  |---|---|
  | neither prop | `checkedRowsLifetime="until-click"` (default), or `"across-filters"` (default) with `totalRowCount` |
  | `keepCheckedRows` | `checkedRowsLifetime="until-cleared"` |
  | `keepCheckedRows` and `keepHiddenCheckedRows` | `checkedRowsLifetime="across-filters"` |
  | `keepHiddenCheckedRows` alone | It had no effect without `keepCheckedRows`; drop it. |
- **Breaking:** the row range type `RowRange` (was `Range` in `data-grid-lazy`) imports from `@/components/data-grid/data-grid`. Migration: change `Range` imports to `RowRange`. <!-- row: row-range -->
- **Breaking:** `data-grid-lazy` is removed, with `useDataGridLazyRows` and `DataGridLazyGuard`. `useDataGridServerRows({ mode: "scroll" })` from `data-grid-server` replaces them. The core warns once per grid in development when a client sort or filter changes over unloaded rows, so the guard has no replacement to mount. The demos `data-grid-lazy-demo`, `data-grid-lazy-react-query-demo`, `data-grid-lazy-swr-demo`, and `data-grid-server-filter-demo` use the new hook. Migration: install `data-grid-server`, drop `DataGridLazyGuard`, and map the options: `total` becomes the `totalRowCount` of the answer, `batchSize` becomes `blockSize`, `fetchRows(request)` takes one object in place of `(start, end, signal)` and resolves `{ rows, totalRowCount }` instead of the rows, `reset()` becomes `refresh()`, `isLoading` becomes `loading`, and the hook owns the sort and filter wiring, so pass no `onRenderedRowsChange` or `onDataChange`. `onError(error, range)` becomes `onError(error)`. `maxFetchRows` is removed; each request covers one block. Spread `server.gridProps` (or `providerProps` and `rootProps`) instead of wiring `data`, `getRowId`, `onDataChange`, and `onRenderedRowsChange` by hand. <!-- row: lazy-removed -->
- **Breaking:** a `source: "stream"` call of `updateCells` or `updateRows` takes at most 100,000 patches (`updateRows` counts the cells it expands); the rest skip with reason `"limit"`, and development builds warn once per grid. Split a bigger batch. A batch with another `source` keeps its own bounds. <!-- row: stream-limit -->
- **Breaking:** a `source: "stream"` batch of `updateCells`, `updateRows`, or `deleteRows` writes into a `readOnly` grid and into read-only columns and rows. `readOnly` stops user edits, and the server stays the source of truth. A call to `updateCells` or `updateRows` without `source` is refused (see `update-cells-source`), so pass `source: "stream"` for a push. Pass `source: "edit"` to keep the read-only checks. A column with no `accessorKey` and no `setValue` still skips with reason `"readOnly"`. <!-- row: stream-readonly -->
- **Breaking:** `FilterOperator` is a built-in operator or any string, and `FilterSpec.operator` accepts a custom id. A `switch` over `FilterOperator` that relied on a closed union needs a default branch; use `BuiltInFilterOperator` for the closed set. `useDataGridUrlState` writes a custom id to the URL and reads it back. <!-- row: filter-operator -->
- **Breaking:** a grid with zero rows because a filter, or a search under `filterMode="server"`, hides them shows `labels.grid.noResults` ("No results") instead of `labels.grid.emptyState` ("No rows") (a client search never hides rows). An empty source with no filter keeps "No rows". Set `labels.grid.noResults` to restore the old text. The announcement of a count of 0 reads `labels.grid.noResults`. <!-- row: no-results -->
- **Breaking:** scroll mode of `useDataGridServerRows` starts a block request only after the block stays in the rendered rows plus `overscan` for `loadDelayMs` milliseconds (default 100). A fast scroll or a thumb drag starts no request until it rests. Block 0, `refresh()`, `retry()`, and the refetch after the first answer or a count change start at once. Migration: pass `loadDelayMs: 0` for the old timing. <!-- row: load-delay -->
- **Breaking:** scroll mode keeps at most `maxLoadedRows` loaded rows (default 10,000) and unloads the least recently viewed blocks outside the rendered rows plus `overscan` plus one block. Rows with an open edit, a pending save, or an unsaved change, and the row under the active cell, stay. Migration: pass `maxLoadedRows: Infinity` to keep every row. <!-- row: max-loaded-rows -->
- **Breaking:** the header checkbox, the row marker checkboxes, the row `aria-selected`, and the Ctrl+Shift+Space toggle (`toggleRow`) read the checked rows only. A cell range, such as Ctrl+A over every row, no longer checks a marker, turns the header on, or sets `aria-selected="true"`; Ctrl+A stays a range action and never checks rows. Ctrl+Shift+Space now checks an unchecked active row and unchecks a checked one (it always unchecked before, because the active cell range covers its own row). The row highlight still shows a range. To check rows from code, call `setAllRowsChecked(true)` or check them by id; a range alone no longer does it. The header checkbox state follows the same rule. The "3 rows checked" announcement counts the checked rows (hidden ones included) and no longer adds the rows of a cell range. `CompactSelection` and `CompactSelectionLike` gain `runs()`, the sorted `[start, end)` runs, and `useDataGridSelectedRows` walks runs instead of `toArray()`. <!-- row: checked-rows-only -->
- **Breaking:** `deleteRows`, `duplicateRows`, `insertRow`, and `insertRows` are a no-op when their target touches an unloaded row of a scroll-mode grid (`useDataGridServerRows({ mode: "scroll" })`), and warn once per grid instance in development. A delete would otherwise splice the holes out, so the array fell below `totalRowCount`, the changes omitted the holes, and the next `server.refresh()` would fetch the "deleted" rows again. Delete known rows with `deleteRows(ids)`. Docs: a "Server mode" section on the "Row operations" page. <!-- row: row-ops-unloaded -->
- **Breaking:** The clipboard failure tooltips of the context menu name the Cmd key on macOS. `labels.contextMenu.pasteBlocked` and `clipboardFailed` can be a function that receives the modifier name. Code that reads them as a string handles the function too. <!-- row: clipboard-labels -->
- **Breaking:** the pin-shadow and scroll-edge hooks use logical names. `data-grid-pin-shadow="left"` and `"right"` are now `"start"` and `"end"`, `data-scrolled-left` and `data-scrolled-right` are `data-scrolled-start` and `data-scrolled-end`, and `--grid-pin-shadow-left-x` and `--grid-pin-shadow-right-x` are `--grid-pin-shadow-start-x` and `--grid-pin-shadow-end-x`. Update custom CSS and selectors that target the old names. `setColumnPin` also reads `"left"` and `"right"` as `"start"` and `"end"`. <!-- row: pin-shadow -->
- **Breaking:** a column with `validationMode: "warn"` (`onInvalid: "warn"` in 1.3) also accepts invalid values in paste, fill, `updateCells`, and import, and flags them in `cellErrors` (before, only single-cell commits did). Each bulk write updates `cellErrors` once and does not call `onValidationError` for warned cells. Text that does not parse in the cell type (such as "abc" in a number column) is rejected in every mode: the cell keeps its value and `onValidationError` lists it. Use `validationMode: "block"` (the default) or `processPaste` to keep dropping invalid values. `buildImportedRows` returns the kept cells in a new `flagged` list, and `onImport` receives it as `ctx.flagged`. <!-- row: warn-bulk -->
- **Breaking:** row actions take a stable row id unless the name ends in `At`, which takes view indexes. `deleteRows` and `duplicateRows` take row ids, and `deleteRowsAt` and `duplicateRowsAt` take view indexes. `setRowChecked(rowId, checked)` is new, and `setRowSelected` and `setAllRowsSelected` are `setRowCheckedAt` and `setAllRowsChecked`; `setRowCheckedAt` takes a view row number. In development, `deleteRows`, `duplicateRows`, and `setRowChecked` warn once per grid when a number is used as a row id (the default `getRowId` returns strings), because a JavaScript call from before this change would otherwise do nothing silently. `onRowActionSkipped` keeps `action: "deleteRows"` for both addressings. `insertRow(s)`, `reorderRows`, `moveRowsBy`, `selectRow`, and `checkRowRange` keep their view-index parameters. <!-- row: row-actions-ids -->

  | Before | After |
  | --- | --- |
  | `deleteRows([4])` | `deleteRowsAt([4])` |
  | `deleteRowsById(ids)` | `deleteRows(ids)` |
  | `deleteRowsById(ids, { source: "stream" })` | `deleteRows(ids, { source: "stream" })` |
  | `duplicateRows([4])` | `duplicateRowsAt([4])` |
  | `setRowSelected(4, true)` | `setRowCheckedAt(4, true)` or `setRowChecked(rowId, true)` |
  | `setAllRowsSelected(true)` | `setAllRowsChecked(true)` |
- **Breaking:** `ColumnDef.filter` replaces `filterOperators` and `filterMatch`. It takes the shape of the cell type's `filter` (`operators`, `match`, `compare`, `valueInput`), and each member wins over the same member of the type's `filter`. `filterable` stays a flat column prop. The old flat keys are no longer in `ColumnDef`, so they are a type error. At runtime the grid still reads a flat key when `filter` lacks that member, and in development it warns once per key; rename the key. A column-level operator list and raw-value matcher work as before, and a custom operator still works on the client and on the server (`parseServerSpec` reads the operators you pass it). <!-- row: column-filter -->

  | Before | After |
  | --- | --- |
  | `filterOperators: ["gt", "lt"]` | `filter: { operators: ["gt", "lt"] }` |
  | `filterMatch: (value, spec) => ...` | `filter: { match: (value, spec) => ... }` |
  | both | `filter: { operators, match }` |
- **Breaking:** column pin values are `"start"` and `"end"` instead of `"left"` and `"right"` in `ColumnDef.pin`, `ColumnLayout.pins`, `setColumnPin`, the `data-pinned` attribute, and the header menu item ids (`pin-start`, `pin-end`). Saved views, URL layouts, and persisted layouts that hold `"left"` or `"right"` still load and read as start and end. A `pin: "left"` or `"right"` in a column def is a type error and, in development, warns once and reads as start or end. Every pin state stays available; consumer CSS that selects `[data-pinned="left"]` selects `[data-pinned="start"]` instead. <!-- row: pin-start-end -->
- **Breaking:** the history, fill, and find-replace add-ons declare their own shortcut actions. `undo`, `redo`, `fillDown`, `fillRight`, `openFindReplace`, and `openFind` leave the core `GridActions`, and `undo`, `redo`, `fillDown`, and `fillRight` leave `DEFAULT_KEYMAP`. Each add-on adds its names to `GridActions` and binds its default keys in its plugin `keymap`: `mod+z`, `mod+y`, and `mod+shift+z` (history), `mod+d` and `mod+r` (fill), `shift+alt+Enter` and `mod+f` (find-replace). With the add-on mounted every key, `api.runShortcut`, the keybindings dialog, and the `undo` and `redo` global-shortcut flags work as before. Without the add-on these keys are unbound, and the browser keeps them. A plugin keymap binding also takes a key from the default `focusSearch` silently. Your own `undo` command without the history add-on declares the name and binds the key: `declare module "@/components/data-grid/types" { interface GridActions { undo: true } }`, then `commands={{ undo: { run } }}` and `keymap={{ undo: ["mod+z"] }}`. Before, the command ran on the built-in `mod+z`. `keymap` remaps or unbinds the add-on actions as before (`keymap={{ undo: ["mod+u"] }}`, `keymap={{ fillDown: [] }}`). <!-- row: addon-actions -->
- **Breaking:** the `onEditStart` prop is `onBeforeEditStart`. It receives the same first argument, plus a second `ctx` argument with the `signal`. It is a gate: `false` vetoes the edit and a promise holds the editor, so the name says it runs before the edit like `onBeforeDeleteRows`. Before: `<DataGrid onEditStart={veto} />`. After: `<DataGrid onBeforeEditStart={veto} />`. <!-- row: before-edit-start -->
- **Breaking:** the `DataGridApi` handle (`ref`, `useDataGridApi()`) drops `startEditing`, `stopEditing`, and `setSelection`. Writes go through `api.actions`; the handle keeps `scrollTo`, `focus`, and the reads. Before: `api.startEditing(ref)`, `api.stopEditing()`, `api.setSelection(next)`. After: `api.actions.startEditing(ref)`, `api.actions.cancelEditing()`, `api.actions.setSelection(next)`. `stopEditing` discarded the draft, and `actions.cancelEditing` says so. <!-- row: api-writes -->
- **Breaking:** `DataGridProvider` and `DataGrid` take `locale` (`"en-US"` by default), and the status bar `locale` prop is gone. The `number` and `date` columns, the default number format of the status bar, and the numbers in the default labels read it. A column `options.locale` and the status bar `formatValue` still win. Before: `{ type: "number", options: { locale: "de-DE", format } }` on each column and `<DataGridStatusBar locale="de-DE" />`. After: `<DataGrid locale="de-DE" />`, and the columns keep only `format`. <!-- row: locale-prop -->
- **Breaking:** the `pin` and `hidden` of a `ColumnDef` apply once for each column id, when the id first appears. A new `columns` array keeps the pins, the unpins, and the visibility that `setColumnPin`, `setColumnHidden`, and the context menu set, and seeds only new ids. Before, a new array reset every runtime pin and hid a `hidden: true` column again, while a changed `hidden: false` never showed a column. To change a pin or visibility at run time, use the actions or the controlled layout. Before: `columns.map((c) => ({ ...c, pin: wide ? "left" : undefined }))`. After: `columnLayout={{ pins: wide ? { name: "start" } : {} }}`, or `actions.setColumnPin("name", wide ? "start" : null)` in an effect. A changed `pin` or `hidden` on a known id warns once in development. <!-- row: pin-hidden-seed -->
- **Breaking:** the column option `onInvalid` is `validationMode`, with the same values (`"block"` by default, `"warn"`), like `sortMode` and `filterMode`. Before: `{ id: "note", validate, onInvalid: "warn" }`. After: `{ id: "note", validate, validationMode: "warn" }`. <!-- row: validation-mode -->
- **Breaking:** `actions.setColumnWidth(id, width)` commits the width and fires `onColumnLayoutChange`, like every other `setColumn*` action, and `actions.previewColumnWidth(id, width)` is the live drag write that fires `onColumnResizing`. `commitColumnWidth` is gone. Before: `actions.commitColumnWidth(id, 200)`, and a custom drag called `actions.setColumnWidth(id, w)` per frame. After: `actions.setColumnWidth(id, 200)`, and the drag calls `actions.previewColumnWidth(id, w)`. <!-- row: set-column-width -->
- **Breaking:** the `useDataGridFill` option `onFill` is the gate `processFill`, and `FillArgs` is `ProcessFillContext` (`source`, `target`, and `cells`, without `preventDefault`). The gate returns the text grid to write, which goes through `fromText` and `validate` like a paste, or `false` to cancel the fill. Returning a changed grid rewrites the values. Before: `onFill: ({ target, preventDefault }) => { if (target.height > 100) preventDefault(); }`. After: `processFill: ({ target, cells }) => (target.height > 100 ? false : cells)`. To observe a fill, read `onDataChange` with `source: "fill"`. <!-- row: process-fill -->
- **Breaking:** `data-grid-io` no longer exports `buildXlsx` and `BuildXlsxOptions`. The `output` option of `exportGrid` receives the CSV or XLSX `Blob` without a download and takes every shape option. Before: `const blob = await buildXlsx(storeApi.getState(), { scope: "all" }); await upload(blob);`. After: `await exportGrid(storeApi.getState(), { format: "xlsx", scope: "all", output: (file) => upload(file) })`. For the CSV text without a `Blob`, use `rowsToCsv(buildExportRows(state, scope))`. <!-- row: build-xlsx -->
- **Breaking:** `Dropzone` drops `onError` and renames `src` to `files`. A throw from `onDrop` now propagates like any event handler error; before, `onError` received it and, without `onError`, it vanished. Before: `<Dropzone src={files} onError={report} onDrop={add} />`. After: `<Dropzone files={files} onDrop={(accepted, rejections) => { try { add(accepted, rejections); } catch (error) { report(error); } }} />`. <!-- row: dropzone -->
- **Breaking:** the export option `workbookName` is `sheetName`, like the import option. Before: `exportGrid(state, { format: "xlsx", workbookName: "Orders" })`. After: `exportGrid(state, { format: "xlsx", sheetName: "Orders" })`. <!-- row: sheet-name -->
- **Breaking:** `parseImportFile(file, options)` takes `signal` in its options. Before: `parseImportFile(file, options, signal)`. After: `parseImportFile(file, { ...options, signal })`. <!-- row: parse-import-signal -->
- **Breaking:** an explicit `importLimits.maxDecompressedBytes` is the XLSX part cap as given. Without it, the cap stays `maxCells` times 10 bytes plus 1 MiB. Before, the lower of `maxDecompressedBytes` and that value applied, so a higher `maxDecompressedBytes` had no effect and a text-heavy sheet needed a higher `maxCells`. `DEFAULT_IMPORT_LIMITS` no longer has `maxDecompressedBytes`. <!-- row: max-decompressed -->
- **Breaking:** `useDataGridUrlPagination` defaults `defaultPageSize` to the first of `pageSizeOptions` (10 with the default list), like every other pager. Before, it defaulted to 25, so spreading `...url` into `useDataGridServerRows` switched the grid to 25. A link without `pageSize` now opens with 10 rows. To keep 25, pass `useDataGridUrlPagination({ defaultPageSize: 25 })`, or list 25 first in `pageSizeOptions`. <!-- row: url-page-size -->
- **Breaking:** `DataGridUrlState` and `useDataGridUrlState` sync only the sort to the URL by default. Filter values and search text can hold personal data, and a URL carries them into browser history, server logs, and the `Referer` header. To keep filters and search text in the URL, pass `spec={["sort", "filter", "search"]}`. <!-- row: url-state-spec -->
- **Breaking:** `useDataGridUrlPagination` drops the `total` option. The pager clamps an out-of-range `page` and writes the clamped value through `onPageChange`: `useDataGridServerPager`, `useDataGridServerRows`, and `DataGridPaginationBar` on a `DataGridProvider` do this with the right count. Before, the hook clamped a second time against `total`. Migrate `useDataGridUrlPagination({ total: n })` to `useDataGridUrlPagination()`. For your own pager, call `url.onPageChange(clamped)`. A provider-paged grid with no pager mounted keeps the typed `?page=` in the URL. <!-- row: url-pagination-total -->
- **Breaking:** the presence `onExcessRects` option takes one context object and runs after the overlay commits, once each time an entry's `kept` and `total` change. Before, it took `(entry, kept, total)` and ran during render on every resolve. Before: `onExcessRects: (entry, kept, total) => ...`. After: `onExcessRects: ({ entry, kept, total }) => ...`. Setting React state inside it is now safe. <!-- row: excess-rects -->
- **Breaking:** `data-grid-pinned-rows` no longer exports `DataGridPinnedRow` and `DataGridPinnedRowBand` (and their props types). Their props take grid internals, and `useDataGridPinnedRows` renders them. Before: `import { DataGridPinnedRowBand } from "@/components/data-grid-pinned-rows/data-grid-pinned-rows"`. After: import `DataGridPinnedRowBand` from the module file `.../pinned-row-band` and `DataGridPinnedRow` from `.../pinned-row`, or render a custom band with your own plugin and `rowBands.render`. <!-- row: pinned-row-exports -->
- **Breaking:** `canUndo` and `canRedo` of `useDataGridHistory` and `useDataGridState().history` are `false` while the grid is `readOnly`, because `undo` and `redo` do nothing then. Before, they stayed `true` for kept entries. After: `disabled={!canUndo}`; the `readOnly ||` guard can go. `historySize` still counts the kept entries. <!-- row: can-undo-readonly -->
- **Breaking:** `CellType.align` takes `"start" | "center" | "end"` (reading direction) instead of `"left" | "right" | "center"`, and `CellSpan` drops its `align` prop. The cell carries the alignment as `text-start`, `text-center`, or `text-end`, and the inner spans inherit it. Before: `align: "right"`, `<CellSpan text={x} align="right" />`, and `cellClassName: "[&_span]:text-center"` on a `number` column. After: `align: "end"`, `<CellSpan text={x} />`, and `cellClassName: "text-center"`. The old `[&_span]:` form still matches. `printGrid` writes the type's alignment as logical `text-align`, so a right-to-left print keeps numbers at the end. <!-- row: align -->
- **Breaking:** every header with a column `id` shows the sort arrow while its column is sorted, node headers included. A node header that embeds `DataGridSortIndicator` shows two arrows. Before: a node header drew no arrow of its own. After: set `sortIndicator: false` on the `ColumnDef`, or remove the embedded `DataGridSortIndicator`. <!-- row: node-header-sort-arrow -->
- **Breaking:** the `DataGridGlobalShortcuts` flags are booleans that add to the default set. `undo` and `redo` default to `true`, every other flag to `false`, and `undo={false}` removes one. Before, any flag replaced the default set, so `<DataGridGlobalShortcuts selectAll />` dropped undo and redo. After, it keeps them. Migration for select all alone: `<DataGridGlobalShortcuts selectAll undo={false} redo={false} />`. <!-- row: global-shortcuts -->
- **Breaking:** `DataGridGlobalShortcuts` fires a binding only when the key press carries Ctrl or Cmd. A bare key stays in the grid, and development warns once per grid. Before, a remapped bare key such as `deleteRows: ["Delete"]` fired anywhere on the page. To act on a bare key page-wide, add your own `keydown` listener. <!-- row: global-shortcuts-modifier -->
- **Breaking:** `toggleSort(columnId, { additive } = {})` takes an options object. Before: `toggleSort(id, false)` and `toggleSort(id, true)`. After: `toggleSort(id)` and `toggleSort(id, { additive: true })`. <!-- row: toggle-sort -->
- **Breaking:** `captureFindShortcut` on `DataGridSearch` is removed. `Mod+F` is the core keymap action `focusSearch`, so it shows in the keybindings dialog, rebinds, and unbinds. Migration: `<DataGridSearch captureFindShortcut={false} />` becomes `keymap={{ focusSearch: [] }}` on the provider. Without a mounted `DataGridSearch` the browser keeps the key. The find and replace add-on keeps `Mod+F` for `openFind`, and `focusSearch` has no default key while it is mounted. <!-- row: capture-find -->
- **Breaking:** `useDataGridKeybindings(options = {})` returns `{ plugin, open, close }` and replaces `DataGridKeybindingsShortcut`. The plugin mounts the dialog and binds the `openKeybindings` command to `?`, so the key shows in the dialog, rebinds with `keymap={{ openKeybindings: [...] }}`, and unbinds with `[]`. Migration: delete the `useState` for the dialog, the `<DataGridKeybindingsShortcut onOpen />`, and the dialog element; pass `plugins={[keys.plugin]}`; call `keys.open()` from a button. `DataGridKeybindingsDialog` stays for a controlled or custom placement and takes `className`. A bare punctuation binding such as `?` matches with or without Shift. <!-- row: keybindings-plugin -->
- **Breaking:** `operatorsForColumn` of `DataGridFilterMenu` is removed. The `filter.operators` of the column and of the cell type are the only sources, so the filter menu and the header filter offer the same operators. Before: `<DataGridFilterMenu operatorsForColumn={(c) => (c.id === "name" ? ["equals"] : undefined)} />`. After: `columns.map((c) => (c.id === "name" ? { ...c, filter: { operators: ["equals"] } } : c))`. <!-- row: operators-for-column -->
- **Breaking:** `enableRowReorder` and `useDataGridRowReorderEnabled` are removed. A `reorder` family `rowMarkers` mode arms the row drag and the keyboard moves; a plain mode switches them off. `reorderRows` and `moveRowsBy` keep their guards (`readOnly`, active sort or filter, unloaded rows). Before: `rowMarkers="reorder-checkbox" enableRowReorder={false}`. After: `rowMarkers="checkbox"`; `enableRowReorder` alone: delete it. <!-- row: enable-row-reorder -->
- **Breaking:** `importDefaults.autoDetectDelimiter` is removed. `defaultDelimiter` alone fixes the delimiter; leave it unset to detect. Before: `importDefaults={{ autoDetectDelimiter: false }}`. After: `importDefaults={{ defaultDelimiter: "," }}`. <!-- row: auto-detect-delimiter -->
- **Breaking:** a `labels` key that you set to `undefined` keeps its default at every depth, also in the `lookup` and saved views labels. Before, it removed the label: a string label vanished, and a function label threw when called. To blank a string label, set it to `""`. <!-- row: label-undefined -->
- **Breaking:** `onSortChange`, `onFilterChange`, and `onSearchTextChange` fire after the grid writes the change, so the store holds the new value inside the callback. Before, they fired before the write, and a throw in one of them stopped the write. After, a throw keeps the write, the other callbacks of the change still run, and the grid rethrows the first error after them. Code that read the old value from the store inside the callback keeps its own copy of the old value. <!-- row: callback-timing -->
- **Breaking:** every body cell carries an integer `z-index`, so a `z-*` class from `cellClassName` or `getCellClassName` no longer changes the stacking of the cell. Before, an unpinned cell that was not active had no `z-index`. To show content above the neighbor cells, render it in a portal. <!-- row: cell-z-index -->
- **Breaking:** Delete and Cut run the column `validate` on the cleared value when `validationMode` is `"block"`. Before, Delete emptied a required column. After, the cell keeps its value and `onValidationError` fires with `source: "delete"`. To keep the old behavior, set `validationMode: "warn"`, or accept the empty value in `validate`. <!-- row: delete-validates -->
- **Breaking:** `commitDown`, `commitUp`, `commitRight`, and `commitLeft` leave `GridActions`, the default keymap, and the shortcut labels. A binding for them never changed an editor key; the editors own those keys. Migration: delete these names from your `keymap`. <!-- row: commit-actions -->
- **Breaking:** the default key of `toggleAllRows` is `mod+shift+Enter` (was `mod+shift+e`, which opens DevTools in Firefox and Edge). The find-replace add-on binds `openFindReplace` to `shift+alt+Enter` (was `ctrl+h`, the history in some browsers). To keep an old key, bind it in `keymap`: `keymap={{ toggleAllRows: ["mod+shift+e"] }}`. <!-- row: default-chords -->
- **Breaking:** the `number` type rejects text it cannot read. A paste, fill, or import of `abc` or of an ambiguous `1,234` leaves the cell unchanged and reports it, and the editor stays open. Before, such text cleared the cell or stored `1.234`. `1,234.50`, `1,234,567`, and `1.234,50` parse as grouped numbers. <!-- row: number-rejects -->
- **Breaking:** the `select` type rejects pasted text that matches no choice value or label. A paste, fill, or import of such text leaves the cell unchanged and reports it to `onValidationError`. Before, it emptied the cell. Blank text still empties it. To empty the cell on unknown text, return `null` for it from `processCellFromClipboard`. <!-- row: select-rejects -->
- **Breaking:** a cell editor receives `commitValue(value, movement?)`, which validates and applies `value` in one call, so an editor no longer calls `onChange` before `commit` to avoid committing the old value. `onChange` and `commit` work as before. Code that builds `CellEditorProps` itself, such as an editor test, passes `commitValue` too. <!-- row: editor-commit-value -->
- **Breaking:** a column `validate` runs after the function `validate` of its cell type instead of replacing it. A `longText` column with its own rule keeps its `maxLength` bound on paste, fill, and import. Before, the column rule removed the bound. To allow longer text, raise `options.maxLength`. A Standard Schema type `validate` still applies only to a column without its own. <!-- row: validate-compose -->
- **Breaking:** a column `locale` without a format formats the display. A `number` column with only `options.locale` shows grouped digits in that language (`format: {}`), and a `date` column shows the medium date style (`displayFormat: { dateStyle: "medium" }`). Before, the locale had no effect. Copy, export, and the editor keep the raw value. To keep the raw display, remove `locale`. <!-- row: locale-implies-format -->
- **Breaking:** the `placeholder` option of the `text` cell type is removed; nothing read it. `longText` keeps its `placeholder`. Delete `placeholder` from the `options` of a `text` column. <!-- row: text-placeholder -->
- **Breaking:** `rowsToCsv(rows, options = {})` takes `{ delimiter, sanitizeFormulas }` instead of positional arguments. `rowsToCsv(rows)` writes a comma-separated file with formula neutralization on. Before: `rowsToCsv(rows, ";", false)`. After: `rowsToCsv(rows, { delimiter: ";", sanitizeFormulas: false })`. <!-- row: rows-to-csv -->
- **Breaking:** `buildImportedRows(options)` always returns a Promise, and a thrown error rejects it. Before, a small import returned the result. Before: `const { rows } = buildImportedRows(opts)`. After: `const { rows } = await buildImportedRows(opts)`. `useDataGridImportPreview().build()` always returns a Promise too. <!-- row: imported-rows-promise -->
- **Breaking:** XLSX export (`exportGrid` and `DataGridExportButton`) writes `number`, `date`, and `checkbox` columns as typed cells. Before, every cell was a text cell, so exported numbers did not sum in Excel. To write text cells for a column, set `formatCell: ({ text }) => text`. <!-- row: xlsx-typed -->
- **Breaking:** the empty drop zone of the import dialog reads `labels.io.emptyDropzoneCaption(maxSize)` (default "No file chosen — up to 50 MB"). Before, it joined `labels.io.noFileChosen` and `labels.io.maxFileSize`, so an override of `noFileChosen` no longer shows. The `noFileChosen` label no longer exists. Override `emptyDropzoneCaption` instead. <!-- row: dropzone-caption -->
- **Breaking:** with `DataGridContextMenu`, a right-click on a blank area of the grid (below the last row) or on an unloaded row opens the browser menu. Before, it opened no menu. A right-click on a cell or a header opens the grid menu as before. <!-- row: right-click-blank -->
- **Breaking:** `isAnyOf` and `isNoneOf` run the built-in set match on the cell text, also on a column with `filter.match`. A `match` receives them only when the `filter` that holds it lists them in `operators`. Before, a `text` or untyped column with a custom match (`filterMatch` on the column, or `filter.match` on its cell type) lost both operators and its header filter button, and a `number`, `date`, or `select` column with a column `filterMatch` received the header filter's value list in `match`. To keep your `match` for the set operators, list `isAnyOf` and `isNoneOf` in the column's `filter.operators`. <!-- row: set-filter-match -->
- **Breaking:** a sort or a filter that names a column id missing from `columns` is dropped, with a development warning. Before, a filter on an unknown column matched no row, so the grid showed no rows. Fix the id, or remove the spec that names a removed column, such as a stored URL or saved view. <!-- row: unknown-column-spec -->
- **Breaking:** `setSorts` and `setFilters` with a spec equal to the current one, and a controlled `sortState` or `filterState` with an equal new array, fire no `onSortChange` or `onFilterChange` and keep the view. Before, they fired the callback. Where you relied on the callback to refetch, call your own refetch. <!-- row: equal-spec-no-callback -->
- **Breaking:** when two plugins define the same command name, the first plugin keeps it and the later plugin's command is dropped, with a development warning. Before, the later plugin won. A key that two plugins bind already stayed with the earlier plugin. The consumer's `commands` and `keymap` still win over every plugin. Order the plugins so the one you want comes first, or define the command in `commands`. <!-- row: plugin-command-first -->

- **Server data:** a sequential (cursor) scroll source evicts like a random access one. Past `maxLoadedRows` (default 10,000) it unloads the blocks furthest from the rendered rows, and reloads a block with its stored cursor when the user scrolls back. Before, a finite `maxLoadedRows` ended the chain. Pass `maxLoadedRows: Infinity` to keep every row.
- **Server data:** `useDataGridServerRows` (new `data-grid-server` item) fetches rows by scroll window or by page, with save acknowledgement, conflict resolution, and selection over a server result.
- **Sorting and filtering:** server modes for both, custom filter operators, a root join of `"and"` or `"or"` for the top-level filters (`filterJoin`), controls that group each filter, sort, search, and saved view row into one bordered control, and faster client-side sorting and live updates.
- **Saved views:** the `data-grid-views` add-on names, stores, and restores a grid view.
- **Pagination:** `DataGridProvider` pages its view with `pageSize`, `page`, and `pager`.
- **Server grouping contract:** `ServerSpec` carries `groupBy` and `aggregates` (absent while the grid does not group, so the key of an ungrouped spec is unchanged). A request may carry `groupPath` and `childKind`. `parseServerSpec` bounds the two spec fields, `parseGroupPath` reads the path, and `maxGroupLevels`, `maxGroupKeyLength`, and `maxGroupAggregates` set the limits. The core takes `groupMode` and `groupLayout`; under `"server"` it shows the group rows of the layout and never buckets rows.
- **Grouping keys, pages, and announcements:** on a group row Enter and Space open or close the group, ArrowRight opens a closed group and otherwise moves right, and ArrowLeft closes an open group and otherwise moves left (RTL mirrors the arrows). The actions are `toggleGroupRow`, `expandGroupRow`, and `collapseGroupRow` in `keymap`. The live region reads `labels.grouping.expanded`, `collapsed`, and `loadFailed`. With `pageSize` set, a page holds `pageSize` top-level groups with the rows opened under them; `useDataGridPager` counts groups (`pager.unit` is `"groups"`, the footer reads `labels.pagination.rangeGroups`), and a change of `groupBy` returns to page 1. `selectAllMatching` and the all-matching count cover the rows of closed groups. A grid that does not group is unchanged.
- **Grouping:** `groupBy`, `defaultGroupBy`, `expanded`, and `defaultExpanded` group the rows of a client grid into row groups with a count and one aggregate per `aggregate` column. `ColumnDef.groupable` and `ColumnDef.aggregate` set the columns. The actions `setGroupBy`, `toggleGroupBy`, `setExpanded`, `toggleGroup`, `expandAll`, and `collapseAll` change the groups. Group rows show a toggle, the group label with its row count, and the aggregates; `renderGroupLabel` replaces the label and `labels.grouping` holds the strings. The grid takes role `treegrid` while it is grouped, and the row marker numbers each row inside its innermost group. The context menu and the header dropdown get Group by and Ungroup items, and a group row gets its own menu. Export, find and replace, fill, comments, the status bar, and `useDataGridAggregate` read rows and skip group rows. A grid with none of the grouping props is unchanged.
- **Server grouping (scroll mode):** `useDataGridServerRows` in scroll mode groups the rows on the server when `defaultSpec` or `spec` holds `groupBy` (an empty array turns grouping on with no group). It sends one request per group list with `groupPath` and `childKind`, loads the children of an open group by offset in blocks, evicts the row blocks furthest from the rendered rows past `maxLoadedRows`, and hands the core a group layout. `expanded`, `defaultExpanded`, and `onExpandedChange` hold the open groups. `fetchRows` may resolve with a groups answer. While the server lays out the groups, every row operation skips with the reason `server-groups`. A scroll hook without a group option sends nothing new.
- **Server query layer, groups:** `fetchRows` answers a request with `groupBy` and `childKind: "groups"` with the groups of one level (`key`, `childCount`, `totalRowCount`, and one reduced value per requested aggregate, the empty key last in the order of the sort on the group column), and the rows of one group when `groupPath` names every level. Both Drizzle and Kysely run one statement per page on PostgreSQL and SQLite. A group key is the stored value, so a time column groups by the stored instant, as the client does. `rowScope` applies to every group and row plan, a `serverOnly` column cannot group, and the limits `maxGroupLevels`, `maxGroupKeyLength`, and `maxGroupAggregates` bound a request.
- **Breaking:** `GridQuery.fetchRows` of the query layer resolves `RowsAnswer | GroupsAnswer` instead of `RowsAnswer`. Code that calls it directly and reads `rows` narrows on `"groups" in answer` first. Passing it as the `fetchRows` option of `useDataGridServerRows` needs no change. <!-- row: query-fetchrows-union -->
- **Server grouping (pages mode, selection):** `useDataGridServerRows` in pages mode groups the same way. The top level is one page of groups (`start` is `(page - 1) * pageSize`, `childKind` is `"groups"`), `pager.totalRowCount` counts groups with `pager.unit` `"groups"`, and an open group loads its rows in blocks of `pageSize`. A change of `groupBy`, the spec, or the page size returns to page 1. `initialAnswer` may be the groups answer of the top level in both modes. A save, a refusal, and `refresh()` keep the open groups in place. `selectAllMatching()` counts the rows of the result that the server sends as `totalRowCount`, and opening or closing a group never calls `onSelectionChange` or announces a count. `labels.grouping.tooManyOpen` is read when a group stays closed because 10,000 groups are open.
- **Selection:** `checkedRowsLifetime` controls how long checked rows live, with a select-all banner for server results.
- **Add-ons:** the `lookup` cell type, cell comments (`data-grid-comments`), `useDataGridServerAggregate`, and the `gridcn-upgrade` agent skill.
- **Focus:** a grid that mounts with a seeded selection no longer takes focus on page load, so the first Tab starts at the page start. The fill handle takes focus on pointer down, so Ctrl+Z undoes a fill right after a drag, and its hit area is 24 px.
- **Dependencies:** the validation demo (`data-grid-validation-demo`) installs `zod@^4.6.7`. The core grid has no zod dependency.
- **Breaking:** `reshapeDelayMs` of `useDataGridServerRows` defaults to 1000 ms while the spec has a sort or a filter, so a pushed row that the server may place elsewhere starts one `refresh()` a second after the push. Before, it was off. Pass `reshapeDelayMs: false` to keep the old behavior. `reshape()` and a stream delete still refresh on the next frame. <!-- row: reshape-delay-default -->
- **Breaking:** with `groupBy` set, `viewIndex` and `useDataGridViewIndex()` hold entries below 0 for the group rows, and `rowIdAtViewRow` answers the group id for one. Read a row through `dataIndexAt`, which gives `undefined` for a group row. A grid that does not group is unchanged. <!-- row: view-index-group-entries -->
- **Breaking:** the reducers of `useDataGridAggregate` and `aggregateRow` follow one definition with the group rows. `count` skips `""`, and a reducer with no counted value gives `null` instead of `undefined`. <!-- row: aggregate-empty-values -->
- `defaultSpec` of `useDataGridServerRows` takes a function. It runs once on the client after mount, so it can read `localStorage`, and the first request waits for it.
- The request of `fetchRows` carries `reason` (`"load"`, `"refresh"`, `"save"`, or `"retry"`), so a cache layer can bypass its cache for a refresh. Scroll mode adds `canRevalidate()` to the result, which reports whether a timed refresh would run.
- `initialAnswer` of `useDataGridServerRows` works in scroll mode. It is the answer of block 0 for the first spec: the server HTML holds the rows, and the hook sends no request for block 0.
- `useDataGridFindReplace({ findScope: "result" })` finds over the server result. The panel shows the size of the narrowed result, and Next and Previous go on into rows that are not loaded (scroll mode scrolls there, pages mode asks for the next page). Replace and Replace all stay on loaded rows. The default `"loaded"` is unchanged. Labels: `scopeResult`, `resultRows`, `replaceLoadedRows`. `data-grid-find-replace` now depends on `data-grid-pagination`. A first Enter in the Find field of a server grid now jumps to the first match once the rows arrive.
- `refreshAfterSave: false` in scroll mode stops the refresh after an insert or a delete settles, as it does in pages mode.
- A handler or `plugins` prop after the `server.gridProps` spread joins the hook wiring in pages and scroll mode. `onDataChange`, `onSortChange`, `onFilterChange`, `onSearchTextChange`, and `onRenderedRowsChange` run next to the hook's handler, `plugins` mount after the refresh guard, and an `onSave` prop runs in place of the `onSave` option with `refreshAfterSave` still applied. Before, such a prop replaced the hook's wiring, with a development warning.
- **Fixed:** a URL link or a saved view keeps up to 1,000 set filter values on a column with static `choices` when the server lists the values (`filterMode="server"` or `fetchFilterValues`). Before, the grid cut the list at the larger of 64 and the number of choices, and an `isNoneOf` list past that bound dropped whole. With `fetchFilterValues` and a client filter mode, the grid no longer checks the values against `choices` and the loaded rows.
- URL state writes and reads the param `group`, the `groupBy` columns, and `spec` takes `"group"` (default `["sort", "group"]`). A saved view keeps `groupBy`. The open groups stay out of both. A column that is missing, hidden, or `groupable: false` drops from a link or a view.
- **Breaking:** `DataGridViewState` of `data-grid-views` has the field `groupBy: string[]`. A stored view without it reads as `[]`; code that builds a `DataGridViewState` adds `groupBy: []`. <!-- row: view-state-group-by -->
- Sorting a date, select, or checkbox column is faster: 100,000 rows sort 2 to 10 times faster. The row order is unchanged.
- `updateCells` and `updateRows` take `reorder: "frame"`. The values write at once, the rows keep their place, and one re-place at the next animation frame covers every patched row. `reconcileView()` runs it now.

Every other 2.0 entry is in [CHANGELOG-2.0.md](CHANGELOG-2.0.md).

## 1.3.0 - 2026-10-28

- Every data row carries `aria-selected`: `true` when the row is selected, and `false` when it is not and the grid has a checkbox row marker. A screen reader reads the checked state from the row, not only from the marker checkbox. Without a checkbox marker, an unselected row has no attribute.
- Presence: a highlight `color` that is invalid or an undefined token paints as `var(--color-primary)` instead of a fixed blue, so a preset sets the fallback. The name chip text is black on light colors and white on dark ones, instead of always white. `--presence-label-foreground` still overrides it. The presence demo shows four users with distinct colors, one of them with no valid color so it paints the fallback.
- `printGrid` and `DataGridPrintButton` take a `pageSize` option (`"A4"` default, `"A3"`, `"Letter"`, `"Legal"`) for the PDF page size.
- Docs: a print demo with a page size picker on the import/export page, a date picker demo for `calendarTrigger`, and a preset filter group in the sorting and filtering demo.
- Docs: the anchor `#pin-leftright` of the Columns page is now `#pin-startend`.
- The date cell type has the option `calendarTrigger`. It shows the editor as a typed input with a calendar button, and the calendar opens when the button is pressed. The default is unchanged: the calendar shows at edit start. `labels.grid.dateCalendarAriaLabel` names the button. `data-grid` now lists `input-group` as a registry dependency.
- The column mapping preview of the import dialog is a shadcn `Table` instead of a `role="table"` grid. The roles, the Tab order and the column alignment are the same. `data-grid-io` now lists `table` as a registry dependency.
- **Breaking:** the filter menu builds filter groups instead of one global join. `filterState`, `defaultFilterState`, `onFilterChange`, and `actions.setFilters` take a `FilterNode[]`, where a `FilterNode` is a `FilterSpec` row or a `FilterGroup` (`{ join: "and" | "or", filters }`). The top level always combines with "and", a group holds the "or" and nests one more group at most, and the menu draws a group as a box whose rows after the first show an "And"/"Or" select that sets the join of the whole group. A drag shows a landing line at the target slot. A flat `FilterSpec[]` stays valid. The props `joinOperator`, `defaultJoinOperator`, and `onJoinOperatorChange`, `actions.setJoinOperator`, `useDataGridJoinOperator`, and `DataGridReadState.joinOperator` are removed, as is the `join` field of the server request in the docs recipes. Migrate a saved or controlled join with `const filters = saved.joinOperator === "or" ? [{ join: "or", filters: saved.filters }] : saved.filters`. `useDataGridFilterState()`, `DataGridReadState.filterState`, and `api.getState().filterState` return `FilterNode[]`, so code that reads them as `FilterSpec[]` must walk the groups. `useDataGridIsColumnFiltered` and the header attribute `data-filtered` are now also true for a row inside a group. A link with groups that opens on a deployment from before this release drops the group markers and reads the rows as top-level "and" rows. New labels: `addFilterGroup`, `removeFilterGroupAriaLabel`, `filterGroupName`, and `filterGroupJoinAriaLabel` for the connector select of a group row, a function of the node position and the group path such as "1.2". `joinOperatorAriaLabel`, `joinOperatorAnd`, and `joinOperatorOr` are renamed to `filterGroupJoinAriaLabel`, `filterConnectorAnd`, and `filterConnectorOr`; move overrides and translations to the new keys. A server that receives the tree must validate it before it builds a query (see the server-side recipes).
- The header filter reads and writes only the top-level set filter of its column, so it always narrows the result, also when the menu holds an "or" group. Its value counts include every row that passes the other top-level nodes, and Clear removes the column's rows at every level. A line under the value list says when the column also has rows inside a group (`labels.headerFilterGroupRows`).
- **Breaking:** `data-grid-url-state` writes a group as `[or,` or `[and,` segments closed by `]`, for example `filter=country:equals:X,[or,name:contains:A,name:contains:B,]`. A flat list is written as before. A link with `join=or` wraps a flat filter list in one "or" group; the grid no longer writes `join`. The URL accepts at most 16 groups and 64 filter rows.
- **Breaking:** `labels.contextMenu` keys `pinLeft` and `pinRight` are renamed to `pinStart` and `pinEnd`, and the defaults now read "Pin to start" and "Pin to end". The start side is the `pin: "left"` zone, the end side the `pin: "right"` zone; in a left-to-right page start is left and end is right, in a right-to-left page the reverse. Overrides and translations move to the new keys. The menu item ids `pin-left` and `pin-right` and the column `pin` values are unchanged.
- The URL `pins` part of `data-grid-url-state` writes `id:s` and `id:e` pairs (start/end) instead of `id:l` and `id:r`. Links with the old codes `l` and `r` still read. A link written by this version loses its pins on a deployment with an older version.
- The grid's live region announces the number of checked rows after a row check or uncheck, for example "3 rows checked" (`labels.grid.rowsChecked`). This covers `toggleRow`, the marker checkboxes, the header checkbox, and Shift+click and marker range drags. The count includes the rows a cell range covers, as the marker checkboxes show them.
- The live region waits 500 ms after the last change before it reads. A marker range drag is read once, with its final count. Row move announcements arrive 500 ms after the move; before, they arrived at once.
- New grid prop `announceResults`, default `false`. After a filter or sort change, the live region announces the number of rows in the view, for example "42 rows" (`labels.grid.resultsCount`). It stays quiet with `sortMode="server"`, and a lazy source counts its loaded rows only.
- In the filter menu, Add filter and Add group move the focus to the column select of the new row.
- The docs ORM recipes check inherited names with `Object.hasOwn`, cap the filter tree at 16 groups, and the Supabase recipe flattens an "and" group. The fake remote server of the demos rejects more than 16 groups.
- Escape announces the rows it unchecks. The checked count includes the hidden checked rows that `keepHiddenCheckedRows` holds. With `announceResults`, a lazy source reads "N loaded rows" (`labels.grid.resultsCountLoaded`), and an unchanged view, such as a reordered filter row, stays quiet. The core live region carries the attribute `data-grid-live-region`.
- New docs demo `data-grid-announcements-demo` on the Accessibility page. A line on the page mirrors the text the live region speaks.

## 1.2.2 - 2026-10-25

- The status line of the header filter reads "N of M selected" from left to right in a right-to-left page.
- Autosize reads the horizontal padding of a mounted cell, so a column fits its widest value under a spacing scale or preset that changes the cell padding. Before, the width added a fixed 20 px.
- The docs have live demos for `keepCheckedRows` with `keepHiddenCheckedRows`, the delete confirmation (`onBeforeDeleteRows`), touch gestures, and the URL column layout (`widths` and `pins`). The URL state demo also has the header menu and the columns menu.
- Shift+click on a row marker, on its number or its checkbox, checks the rows from the anchor row to the clicked row. Each Shift+click replaces the previous Shift range, so the range grows and shrinks (click 1, Shift+click 5, Shift+click 3 checks rows 1 to 3). Rows outside the range keep their state, and when the anchor row is unchecked the range unchecks its rows. Ctrl/Cmd+Shift+click keeps the current range and adds the next one. Shift+click without an anchor starts at the active row. A sort or a filter ends the range, and the header checkbox and Escape clear the anchor.
- **Breaking:** a drag that starts on a row marker checkbox no longer unchecks the other checked rows: it checks (or, from a checked checkbox, unchecks) only the rows it crosses. A Ctrl/Cmd+drag on a row marker shrinks when the pointer moves back, and Shift+drag on a marker keeps the rows outside its range, like Shift+click. `SelectLineOptions` loses `replaceFromLast`.
- **Breaking:** after `selectRow` (Shift+Space) or `toggleRow` (Ctrl+Shift+Space), Shift+ArrowUp and Shift+ArrowDown check or uncheck rows and move the active row, instead of replacing the row check with a cell range. After a click on a cell, the keys extend the cell range as before.
- New keymap actions `extendRowsToStart`, `extendRowsToEnd`, `extendRowsPageUp`, and `extendRowsPageDown` on Shift+Home, Shift+End, Shift+PageUp, and Shift+PageDown. After a row check they move the end of the checked range; without one they do nothing and the key is not handled. The keybindings dialog lists them.
- `actions.checkRowRange(target, { commit })` checks the span from the anchor row to `target`.
- Right-to-left pages: the find and replace panel docks to the inline-end corner of the grid, the pagination chevrons mirror, and the context menu shortcut keycaps sit at the inline end. The header filter counts align to the inline end.
- `DataGridSearch` is an input group: the search icon leads and the match count trails inside the field. The field is `w-72` wide, up from `w-56` for the input alone.
- The import dialog draws the header row toggle with the shared `Checkbox` and `Label`, and announces a file error with `role="alert"`. `data-grid-io` declares the `checkbox` and `label` registry dependencies.
- Forced-colors mode: the active cell, a search match, and a cell error keep a visible outline, and a cell error exposes its message through `aria-description`.
- The header filter puts "Select all" in the search field as a labeled checkbox before the search input, with the indeterminate state when only some of the listed values are checked. The popover opens with focus in the search input, and Select all acts on the text typed so far. Before, "Select all" was a row of its own under the search field. `data-grid-toolbar` now declares the `input-group` and `checkbox` registry dependencies.
- The header filter lists the counts in a fixed-width, right-aligned column with tabular numerals.
- The status line of the header filter reads "N of M selected" (checked values of listed values) through the new label `toolbar.headerFilterSelectedCount`. Before, it showed the number of values. **Breaking:** the label `toolbar.headerFilterValueCount` is removed. Move a custom text to `headerFilterSelectedCount`.
- The header filter value list draws its checks with the shared `Checkbox`, so they follow the theme radius and colors.
- The checkbox cell box and the long text popup follow the theme radius. Before, both had square corners. The cell editors inherit the corner of their cell.
- The quick-search match tint works without the `search-highlight` theme color: it falls back to a light `primary` tint. The `data-grid` item now declares `--search-highlight` in `cssVars`.
- The find and replace panel uses the Popover surface: the `rounded-lg` corner and a ring instead of a border.
- The search match fallback tint is stronger than the selection fill in light and dark. **Breaking:** the documented color variable is `--search-highlight`. Move a color that you set on `--color-search-highlight` to `--search-highlight` (the old name still works as a fallback).

## 1.2.1 - 2026-10-25

- Sorting is faster. In the browser, a text sort at 100k rows takes about 25% less time (68 ms to 51 ms). The row order is unchanged.
- **Breaking:** `DataGridRowCellState` has the new fields `editingError` and `editingRejectionCount`, and `DataGridCellProps` has the new optional props `editingError` and `editingRejectionCount`. A caller that passes `isEditing` to `DataGridCell` must forward both from `useDataGridRowCellState`; without them the cell loses the live validation error and the commit-guard re-arm. Each cell holds fewer store subscriptions.

## 1.2.0 - 2026-10-24

- Touch input. A touch press selects on release, not on press, so a scroll or a pan selects nothing. A tap selects a cell, a column header, or a row marker. A double-tap edits a cell. Pressing and holding for 500 ms opens the context menu of a cell or a header. The grid takes no pointer capture for a touch press and registers no non-passive touch or wheel listener.
- After a touch selection, two selection handles at the corners of the range extend it. The grid scrolls at the edges while a handle is dragged. Any key press hides the handles.
- **Breaking:** a touch press no longer selects on `pointerdown`. Code that reads the selection inside its own `pointerdown` handler sees it one event later.
- `DataGridRoot` sets `touch-action: manipulation`, so a double-tap does not zoom the page. The native touch `contextmenu` event is suppressed in favor of the grid's own long-press.
- A `click` that reaches a cell without a `pointerdown` on it, such as a screen reader activation, selects that cell.
- Under `@media (pointer: coarse)`, the column resize area, the header menu button, and the header filter button grow to at least 24 px and stay visible. A column drag handle appears in the header when column reorder is on.
- The `data-grid-fill` handle hides after a touch selection. The cell context menu lists Fill down and Fill right for a touch selection when the fill add-on is mounted. `labels.contextMenu` has the new keys `fillDown` and `fillRight`.
- `OverlayPluginCtx` has the new field `selectionPointer`. The `data-grid-sdk` entry exports `useDataGridSelectionPointer`.
- `useDataGridUrlState` and `<DataGridUrlState>` take a `layout` option and sync the column layout to the URL. The default `["order", "hidden"]` writes `cols` and `hide`; `"widths"` and `"pins"` add `widths` and `pins`; `[]` turns it off. A part is in the URL only while it differs from the layout the grid started with. The URL changes once per committed gesture, never per resize frame. A layout key over 16,384 characters is ignored, and at most 1,024 entries are read. Ids of removed columns are dropped. The `data-grid-url-state` item ships a new `layout-param.ts`.
- The URL `sort` param reads at most 256 raw segments. Before, a forged link with millions of commas was split in full.
- New add-on `data-grid-find-replace`. `useDataGridFindReplace` returns a `plugin` that mounts a find and replace panel, and `open(mode)` that opens it from code (`"find"` shows Find only, `"replace"` is the default). `Mod+F` opens the panel with Find only, `Ctrl+H` opens it with Replace, and a chevron button shows and hides the Replace field. With `DataGridSearch` mounted, `Mod+F` in the grid opens the panel, the Find field and the toolbar search show the same text, and the toolbar capture skips an event that a grid binding already handled. Replace and Replace all write through each column type's `fromText` and `validate` as one change that one undo reverts. `planReplace` is the pure planner behind the buttons. Its option `skip` leaves out the cells it names, and `ReplaceSkipReason` has the member `"no-occurrence"` for a cell without the find text. `labels.findReplace` has the label `toggleReplace`.
- **Breaking:** `DataChange.source` and the `onValidationError` event `source` have the new member `"replace"`. A `switch` on `change.source` without a default branch needs a case. `useDataGridHistory` records `"replace"` by default.
- `actions.setSearch(text, options)` takes `{ matchCase, wholeCell }`, and the store holds them as `searchOptions`. Both default to `false`.
- `GridActions` has the actions `openFindReplace` and `openFind`. A plugin binds them (`useDataGridFindReplace` binds `Ctrl+H` and `Mod+F`), and no default key is bound.
- The playground demo shows the header filter on every column that offers a set filter.
- `isAnyOf` and `isNoneOf` are filter operators of the `text`, `number`, `date` and `select` cell types. `SET_FILTER_OPERATORS` (from `data-grid-sdk`) lists them. The toolbar filter menu offers them for those columns. `long-text`, `url` and `checkbox` do not get them.
- **Breaking:** `FilterOperator` has the new member `isNoneOf`. It takes a `string[]` and matches rows whose cell text equals none of the entries, case-insensitively. An empty list matches every row. The URL codec writes it like `isAnyOf` (`status:isNoneOf:new|open`). An `isNoneOf` list over its bound (1,000 entries, or the column's number of choices) drops the whole filter segment instead of shortening it. An exhaustive `switch` over `FilterOperator` needs a new case.
- `DataGridRoot` takes a `renderHeaderFilter` slot. The slot renders in the header cell of each column that is not `filterable: false` and offers `isAnyOf` or `isNoneOf`. It stays hidden until hover or focus, and stays visible while the column has a filter. A press in the slot or in a popup marked `data-grid-header-filter-popup` never sorts, selects or reorders the column. Header cells carry `data-filtered` while their column has a filter, and autosize leaves room for the slot's button. The `openColumnFilter` key action (`Shift+Alt+ArrowUp`) clicks the `data-grid-header-filter-trigger` button of the active column.
- The `data-grid-toolbar` add-on exports `DataGridHeaderFilter`. Wire it with `renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}`. Its button opens a popover with a search box, a select-all row, and a virtual list of the column's distinct values with row counts. The list counts the rows that pass every other filter. Apply replaces the column's `isAnyOf` and `isNoneOf` entries with the shorter of the checked and unchecked lists, using only operators the column offers, and keeps all other filters. Apply is disabled while nothing is checked or the stored list would pass 1,000 entries. Clear removes every filter of the column. Escape or a press outside discards the selection. `Shift+Alt+ArrowUp` opens the popover from the active cell and returns focus to the grid on close. `labels.toolbar` has the new `headerFilter*` strings.
- The header filter popover shows the hint "From loaded rows" when the grid holds unloaded lazy rows or sorts on the server. Change the text with the new `toolbar.headerFilterLoadedRowsOnly` label.
- The toolbar `isAnyOf` and `isNoneOf` value input of a column without `choices` (text, number, date) opens the same value list instead of an empty dropdown.
- The toolbar `isAnyOf` value input keeps checked values that are not in the column's `choices` when you toggle a choice. Before, a toggle dropped them.
- The `fake-remote-server` example matches `isAnyOf` without regard to case, like the grid, and supports `isNoneOf`. Before, any operator it did not know matched every row. The Drizzle and Prisma recipes map `isNoneOf` to `notInArray` and `notIn`.
- `DataGridProvider` takes a `columnGroups` prop. Each `ColumnGroupDef` has an `id`, a `header`, and `children` (column ids and nested groups). The header gets one row per group level, and a column outside a group spans all rows. A group keeps its columns together: reorder moves a column inside its group and moves a group as one block (`setColumnOrder` accepts a group id), and a saved, URL, or default `order` that splits a group is repaired. Pinning stays per column, so a group with columns in two pin zones shows one header cell per zone. A press on a group header selects its visible columns. Export and print write the column headers only.
- **Breaking:** the root context `headerHeight` is the height of the whole header block (`headerRowHeight` times `headerRowCount`). It stays the same without `columnGroups`. With groups, `aria-rowindex` of data rows and pinned rows grows by the number of group levels, and `aria-rowcount` includes the header rows. The context has the new fields `headerRowHeight`, `headerRowCount`, `headerRows`, and `columnGroupModel`.
- The `DataGridColumnsMenu` of `data-grid-toolbar` lists the members of a group under a heading with the group label.
- **Breaking:** `reorderRows(rows, to)` takes one view index or a list. A list moves as one block: the rows keep their order and land next to each other, the first at final index `to`. Duplicate indices count once. One call is one change with one `move` operation per moved row, and one undo entry. For each operation, `from` is the row's index before the batch and `to` is its index after it, so apply the operations together with `applyChange`. A server that applies them one at a time ends with the wrong order. A single index behaves as before.
- `actions.moveRowsBy(rows, delta)` shifts every listed row by `delta` and keeps the gaps between the rows. It does nothing when one row would leave the grid. It has the same guards, change shape, and return value as `reorderRows`.
- A drag from the drag handle of a checked row moves every checked row. A drag from an unchecked row moves that row alone and keeps the checks. Every dragged row dims while the drag runs. `RowReorderState` of `useRowReorder` has the new field `rows`, and `onReorder` receives the dragged rows instead of one index.
- `GridActions` has the actions `moveRowsUp` and `moveRowsDown`, bound to `Shift+Alt+PageUp` and `Shift+Alt+PageDown`. They move the checked rows one place, or the rows of the selected range, or the active row. They need `enableRowReorder` and a `reorder`-family `rowMarkers` mode, and do nothing on a `readOnly` grid or at the edge. The keybindings dialog lists both under editing.
- The live region announces a block move with `labels.markers.reorderRowsAnnouncement(count, position, total)`. The store holds the text as `rowMoveAnnouncement`, and `useDataGridRowMoveAnnouncement` reads it, so a key press and a `reorderRows` call announce like a drag.
- A move that leaves a selected range with its rows next to each other keeps the range. Otherwise the range collapses onto the active cell. The `reorderSelectionForRow` and `rowReorderMap` helpers are gone, replaced by `remapSelectionRows(selection, newIndexOf)`.
- Starting an edit no longer moves the cell text. The date and long text editors keep the text where it was (it jumped up by 7.5 px at the default row height), and the text, number and url inputs use the cell font size on narrow screens and have no tint in dark mode.
- The long text editor opens as a larger popover (400 px wide, 150 to 300 px high) over the cell, with its top-left corner on the cell's corner. The date popover starts at the cell's start edge. Neither plays an open animation.
- Fix: a click outside the grid, or in the empty space of the grid, no longer clears the checked rows. It clears the cell range and the column selection only. Before, a toolbar button outside the grid, such as Delete, ran after the checks were gone and acted on the active cell. Escape and the checkboxes still clear them. The store action `clearCellSelection` does the same clear.
- New grid prop `keepCheckedRows`, default `false`. A cell click, an arrow key, and a Shift or Ctrl click keep the checked rows. While any row is checked, Delete rows, Duplicate row, Move rows, and the cell context menu row items act only on the checked rows, not on the union with the range. Copy, cut, fill, and Delete stay on the cell range. `getSelectedViewRows` takes the option `checkedRowsOnly`. `useDataGridSelectionConfig` returns `keepCheckedRows`.
- New grid prop `keepHiddenCheckedRows`, default `false`. With `keepCheckedRows`, a checked row that a filter hides stays remembered by row id and is checked again when the filter lets it back in. Row operations, export, the clipboard, select all, and the controlled `selection` see the visible checked rows only. Escape, `clearSelection`, `setSelection(null)`, and unchecking all clear the hidden checks. While every checked row is hidden, Delete rows, Duplicate row, and Move rows do nothing. A server-sorted or lazy grid ignores the option. `useDataGridHiddenCheckedCount` returns the number of hidden checked rows, and `DataGridStatusBar` shows it through the new labels `labels.statusBar.hiddenChecked` and `labels.statusBar.hiddenCheckedOnly`.
- New grid prop `onBeforeDeleteRows({ rowIds, hiddenCount })`. It runs before every row delete the grid starts (the Delete rows shortcut, the context menu, `actions.deleteRows`, `actions.deleteRowsById`) and cancels the delete when it returns `false` or a promise of `false`. A pending promise blocks a second delete, and a stale result is dropped.
- New `settled` promise on the `updateCells` and `updateRows` verdict while `pending` is `true`. It resolves with the final verdict, or with nothing applied when a newer write supersedes the held batch.

## 1.1.0 - 2026-10-21

- In Firefox, lists longer than about 248,600 rows at 36 px no longer lose the end of the list. Rows stay visible after scrolling past about 8.9 million px.
- In Firefox, rows no longer disappear or stack on one line after scrolling more than 10,000 rows away from the active cell. An active row far outside the rendered rows is placed off-screen near them.
- A development build logs a warning once per grid when the row count times the row height passes 17,800,000 px. Firefox gives an element taller than about 17.9 million px a height of 0 and Chromium caps it at about 33.5 million px, so Firefox shows no scroll range above about 490,000 rows at 36 px, and Chromium cannot reach the rows past about 930,000.
- Starting an edit (typing, Enter, F2) on an active cell scrolled out of view scrolls the cell into view instead of jumping elsewhere.
- Pinned cells keep an opaque background under search-match, invalid and flash tints, so scrolled content no longer shows through.
- **Breaking:** data cells are transparent. The `bg-background`, `group-hover/row:bg-muted/50` and `transition-colors` classes of the data cell are gone. A `bg-*` class from `getCellClassName` or `cellClassName` hides the row hover tint. A root with `bg-card` or `bg-transparent` shows through unpinned cells. A `bg-*` class from `getRowClassName` is now visible on unpinned cells. Pinned and marker cells stay opaque.
- **Breaking:** the row hover tint follows the `data-hovered` attribute on the hovered row instead of the CSS `:hover` state. A pointer listener sets it, it stays frozen while the grid scrolls, and it moves to the row under the pointer when the scroll settles. Override the tint with `data-hovered:bg-*` instead of `hover:bg-*`. There is no hover fade.
- Scroll jumps farther than the overscan cap can cover no longer mount a leading overscan buffer, so the rendered rows stay few and commit once.
- **Breaking:** the plugin context field `windowStart` is now the grid origin, the row line the rows canvas is positioned from. It trails the first rendered row by up to 288 rows. Place a rect with `rect.y - windowStart + 1` and clamp only with `clampRowStart` and `clampRowEnd`.
- Vertical scroll ticks write one `translate` on the rows canvas instead of two inherited CSS variables, and a small window shift no longer rewrites the `gridRowStart` of every mounted row, which cuts style work on fast wheel flings.

## 1.0.0 - 2026-10-16

### Upgrading from 0.1.0

Re-run `npx shadcn add @gridcn/data-grid` (and each add-on you use) to replace the installed source. The list below names every **Breaking** entry of this release by area, with the replacement. The full entries stay under the sections that follow.

#### Core props and callbacks

- `overlayPlugins`, `rowBands`, `onUndo`, `onRedo`: removed. Pass add-ons, overlays, bands, observers, commands, and keymap entries through the `plugins` prop.
- `readOnly`, `keymap`, `onCellClick`, `onRenderedRowsChange`: on a manual `DataGridProvider` composition, set them on `<DataGridProvider>` instead of `DataGridRoot`. `DataGrid` prop names are unchanged. `DataGridCellProps` loses `onCellClick`; `DataGridRootContextValue` loses these props.
- `onRowClick` and `RowClickCtx`: removed. Use `onCellClick`, whose ctx carries `row`, `rowId`, and `viewRowIndex`.
- `onRowWindowChange`: now `onRenderedRowsChange`. The plugin ctx field `windowedColumns` is `renderedColumns`, the type `WindowedColumn` is `RenderedColumn`, and `components/data-grid/windowing/` is `components/data-grid/virtualization/`.
- `onColumnResizing` and `processPaste`: take one ctx object, `onColumnResizing({ columnId, width })` and `processPaste({ cells, target })`, instead of positional arguments.
- `onSelectionChange`: delivers `SelectionState` (`{ anchor, range, rangeStack, rowIds, columnIds }` in `CellRef` terms). Read `next.range.start`/`end` and `next.rowIds`/`next.columnIds`. `onSelectionCleared` is removed; an empty `next` is the cleared signal.
- `setSelection` takes a `SelectionState | null` and `getSelection` returns one. Selecting one cell stays `actions.selectCell(ref)`.
- `onDataChange`: fires after the grid stores the data. A write inside the handler starts from that data. Events arrive as `onActiveCellChange` and `onSelectionChange`, then `onDataChange`, then `onEditEnd`.
- `onColumnLayoutChange`: fires only on a real change. Calls that keep the current pin, visibility, order, or width no longer fire it.
- `cellTypes`: merges over the built-ins. Drop the `...cellTypes` spread; set a key to `null` to remove a type.
- `renderHeaderCell`: replaces only the contents of the grid-owned header cell. Its ctx is `{ column, index, width, headerClickBehavior, sortState }`. Remove your own `role` and `aria-colindex` handling.
- `renderCellMenuItems` and `renderHeaderMenuItems` on `DataGridContextMenu`: removed. Pass `getCellMenuItems` and `getHeaderMenuItems`, which return a `GridMenuItemSpec[]`.
- `CellEditorProps`: `rowId` and `columnId` are required. Pass both when you render an editor directly.
- `DataGridCell`: `rowIndex` is `viewRowIndex`, `columnIndex` is `viewColumnIndex`, and `rowId` is required.

#### Cell coordinates and contexts

- `CellCoord`: now `ViewCoord`. The actions `selectCell`, `setActiveCell`, `extendTo`, `pushRange`, `startEditing`, and `commitCellValue` take a `CellRef` (`{ rowId, columnId }`). Use the `*At` variants (`selectCellAt` and so on) for a `ViewCoord`. `useDataGridScrollToCell` takes a `CellRef`; `useDataGridScrollToCellAt` takes a `ViewCoord`.
- `renderCell`, `Cell` components, `onCellClick`, `onCellDoubleClick`, `onCellContextMenu`: `rowIndex` and `columnIndex` are `viewRowIndex` and `viewColumnIndex`, and the ctx adds `rowId` and `columnId`. `getCellClassName` adds `rowId` and `columnId`. `getCellMenuItems` renames `row` to `viewRowIndex` and adds `rowId`. `GridBulkValidationError`, `applyCellUpdates` entries, `BulkCandidate`, and `BulkWrite` rename `viewRow` to `viewRowIndex` and add `rowId`.
- `useDataGridRowId` and `useDataGridRowIds` return `__lazy-unloaded-<index>` for an unloaded lazy row, never `undefined`. `DataGridPinnedRow` takes a required `position`.
- `flashCells` takes `CellRef[]`. `flashCellKey` is removed. `rowIdAtViewRow(state, viewRow)` comes from `data-grid-sdk`.
- `useDataGridActions()` and `useDataGridStoreProps().actions` return only public actions. The `_`-prefixed internal actions are gone.

#### Hooks and exports

- `data-grid` splits into a consumer API and `data-grid-sdk`. Import `GRID_LAYER`, `cellLayer`, `pointerToCoord`, `useDataGridRootContext`, `useDataGridStoreApi`, `useDataGridCommands`, `createHistory`, `setCellValue`, the validation engine (`runValidateSync`, `resolveBulkWrites`, and related), `useDataGridInstanceId`, and the other add-on seams from `data-grid-sdk`.
- Removed from the `data-grid` barrel: `useDataGridEditingError`, `useDataGridRowHasError`, `useDataGridIsCellActive`, `useDataGridIsCellEditing`, `useDataGridCellInitialText`. Use `useDataGridCellState`, `useDataGridCellEditingError`, and `useDataGridRowCellState`.
- `data-grid-keybindings` no longer exports `bindingTokens`. Use `formatShortcut` from `data-grid`.
- `data-grid-fill` exports only `useDataGridFill`, `detectSeries`, `FillArgs`, and `SeriesDescriptor`. `useDataGridFill` returns `{ plugin }`: put it in `plugins` and drop `<FillHandleTracker />`.
- `data-grid-url-state` exports only the hooks and their option and result types. The URL param codecs are internal.
- `useDataGridHistory` takes `{ capacity?, datasetKey?, recordSources? }`. Remove `data`, `setData`, `getRowId`, and `readOnly`. `record(change, label?)` applies the change through the grid and registers it, so do not apply it to your own array first. `useDataGridState` takes `{ getRowId, capacity?, datasetKey? }` and returns `plugins`.
- `useDataGridImportPreview({ columnFallback, defaults, limits })` replaces the three positional arguments.
- `buildExportRows(state, scope, { text?, maxRows? })` replaces the positional `maxRows`. `text: "display"` exports display text.
- `buildImportedRows` returns `{ rows, rejected }`. `resolveBulkWrites` returns `{ writes, rejected }`, as do `buildPasteWrites` and `buildFillWrites` (`{ resolution, filled }`).
- `DataGridPagination` is replaced by `DataGridPaginationBar` plus `DataGridPaginationRange`, `DataGridPaginationPageSize`, `DataGridPaginationFirst`, `DataGridPaginationPrev`, `DataGridPaginationPages`, `DataGridPaginationNext`, and `DataGridPaginationLast`.

#### Add-on extractions

- Presence: `presenceHighlights`, `setPresenceHighlights`, `useDataGridHighlights`, and `PresenceHighlight` leave core. Install `@gridcn/data-grid-presence` and put `useDataGridPresence()` in `plugins`.
- Fill handle: `useFillHandle`, `FillHandleHandlers`, `FillPatternArgs`, and the `onFillPattern` prop leave core. Install `@gridcn/data-grid-fill`. `onFillPattern` is an option of `useDataGridFill()`.
- Pinned rows: `pinnedTopRows` and `pinnedBottomRows` leave core. Install `@gridcn/data-grid-pinned-rows` and put `useDataGridPinnedRows({ top?, bottom? })` in `plugins`.
- `data-grid-io` reads and writes Excel with `hucre` instead of SheetJS. Re-add the item to replace the dependency. `.xls` accepts only Excel 97-2003 workbooks, and an oversized sheet is rejected, never truncated.

#### Behavior changes

- Tab leaves the grid. Outside an edit, `Tab` and `Shift+Tab` move focus to the next or previous control. To keep cell navigation on Tab, set `keymap={{ moveRight: ["ArrowRight", "Tab"], moveLeft: ["ArrowLeft", "shift+Tab"] }}`.
- Keymap action renames: `retainMoveUp`, `retainMoveDown`, `retainMoveLeft`, and `retainMoveRight` are `moveUpKeepSelection`, `moveDownKeepSelection`, `moveLeftKeepSelection`, and `moveRightKeepSelection`. `editReplace` is `typeToReplace`. `deleteContents` is `clearContents`. Rename the keys in `keymap` and in `labels.keymap`.
- `DataChange.source`: `"row-op"` is `"row-operation"`, and `"rollback"` is a new value. Update `source` checks, `recordSources`, and exhaustive `switch` statements. `invertChange(change, source?)` takes the tag.
- A press on a `reorder` row-marker drag handle no longer selects or checks the row.
- Row operations and immediate re-sorts apply while an edit is open. The edit re-anchors, or cancels if its row is removed.
- The active cell, selected columns, and checked rows follow their record or column through sorts, filters, `data` swaps, and column changes. Selection changes fire only on real changes. A custom selection channel implements `CompactSelectionLike.equals`.
- `select` columns sort and quick-search by choice label. Quick search matches display text; filters match the stored value.
- Keymap ties resolve per binding: a binding that is not a default wins over a default one.
- `useDataGridClipboard().cut()` awaits the write and clears the selection only on success.
- CSV export prefixes formula-like cells with a single quote (`sanitizeFormulas: false` restores raw output) and starts with a UTF-8 BOM (`csvBom: false` removes it).
- `data-grid-io` `maxDecompressedBytes` defaults to 256 MiB, and an xlsx part is capped at `maxCells` times 10 bytes plus 1 MiB.
- Filter and pagination selects show labels, not raw values.
- `mod+F` in one grid no longer moves focus into another grid's search.
- A URL `pageSize` must be one of the pager's size options (10, 25, 50, 100 by default), and a URL `page` above 1,000,000 falls back to 1.
- Docs and comments say "virtualization" for "windowing", "operation" for "op", "drag handle" for "grip", and "override" for "escape hatch".

### Added

- **`url` cell links open with the mouse:** Ctrl+click (Cmd+click on macOS) and middle-click on the link open it in a new tab. A plain click selects the cell only.
- **Keyboard access to the column menu and row checking:** `openColumnMenu` (Shift+Alt+ArrowDown) opens the active cell's column menu and returns focus to the cell on close. `toggleRow` (Ctrl+Shift+Space) checks or unchecks the active row without replacing the other checked rows. `toggleAllRows` (Mod+Shift+E) does what the header checkbox does. The marker checkboxes and the menu trigger stay out of the Tab order.
- **Agent-readable docs (site):** `/docs/<page>.md` and `llms-full.txt` render props tables, install commands, callouts, and tabs as plain markdown instead of raw MDX components. `llms.txt` opens with a task index and lists the Add-ons overview and the skills. Each skill is served at `/skills/<name>/SKILL.md`, carries a `gridcn-version` stamp, and ends with a "Do not" list.
- **Detail panel recipe and demo (docs example):** `data-grid-detail-panel-demo` opens a non-modal side panel through `onCellClick` or a custom `openRow` command and keeps it on the active row through `onActiveCellChange`; focus stays in the grid. [Recipes](/docs/recipes/ui-patterns/detail-panel) covers the mouse, keyboard, and follow-the-active-row variants.
- **Default seeds for sort, filter, and search:** `defaultSortState`, `defaultFilterState`, `defaultJoinOperator`, and `defaultSearchText` seed the uncontrolled store once, so an initial sort no longer needs controlled state plus a callback.
- **`getRowId` is optional:** it defaults to the row's `id` field (string or number) and throws for a row without one.
- **`exportGrid` defaults to CSV:** `format` and the whole options argument are optional, as is the argument of `useDataGridExport().exportGrid`.
- **Options parameters are optional when every field is:** `useDataGridHistory()`, `useDataGridFill()`, and `filterFiles(files)` no longer need an empty `{}` argument.
- **Registry dependencies declare version ranges:** every npm package in `registry.json` now carries a range (caret for stable packages, tilde for `@dnd-kit/*`), so a fresh install no longer picks up a future major or a 0.x breaking minor. The exception is `hucre`, pinned exactly.
- **`use-sync-external-store` declared by the `data-grid` item:** the store's selector hook
  uses `zustand/traditional`, which imports `use-sync-external-store/shim` — a package the
  item now declares so strict package managers (pnpm) resolve it on a fresh install.
- **Plugin system (`data-grid`):** `DataGridProvider`/`DataGrid` take `plugins` —
  `readonly DataGridPlugin[]` — the single seam add-ons and consumer code use to extend the grid.
  A `DataGridPlugin` is a plain object with a `name` and optional members; array order is
  precedence and visual order. `Overlay` paints a `pointer-events-none` layer appended to the
  overlay stack after the built-in range layers and before the active-cell ring. `rowBands`
  contributes rows to the sticky top and bottom row bands: the root renders one segment per
  plugin in array order, and `RowBandRenderCtx` gains `rowOffset`, the rows earlier plugins
  placed in the same band. `onDataChange` is an observer that runs after the store write and
  after the consumer's own `onDataChange`; a throwing observer warns once and the remaining
  observers still run — the write is never rolled back. `commands` merges into the command map:
  the consumer's own `commands` win silently, and a built-in action name is dev-warned and
  dropped unless the action is pluggable. `keymap` binds the plugin's own commands only: an
  entry naming a command the plugin does not define, or a binding the default keymap or the
  consumer's `keymap` already owns, is dropped, dev-warned; merge order is the default keymap,
  the plugins in array order, then the consumer. `Mount` is a component rendered inside
  `DataGridRoot` after its children, with no props, reading the grid through `useDataGridApi` —
  the slot for engine work a paint-only overlay cannot do.
- **Entry-wise plugin identity (`data-grid`):** the grid compares the `plugins` list entry-wise —
  same length, the same `name` at each position, every member identity-equal — so a fresh
  `[plugin]` array per render re-resolves nothing, and the resolved `plugins`, `commands`, and
  `keymap` references stay stable across re-renders. A changed member re-resolves the list, and
  React remounts the plugin components whose type changed — dev-warned, naming the component. A
  plugin instance attaches to one grid: the same object on two grids dev-errors, and the second
  grid drops it and keeps the rest of its list.
- **The plugin's reach (`data-grid`):** every plugin ctx carries `api`, the imperative handle.
  `api.store` is a read-only wrapper — `getState`, `getInitialState`, `subscribe`, no
  `setState` — whose state reads return the store's live objects and omit the consumer's `on*`
  event callbacks and the core's internal slots (`DataGridReadState`). `api.actions` exposes
  the public actions only; the `_`-prefixed internal actions are not on it. The SDK's
  `useDataGridStoreApi` now returns that read-only wrapper (`DataGridStoreWrapper`), and the
  SDK re-exports `viewRowsMoved` and `visibleColumnsMoved`. `DataGridPlugin`, `PluginRowBands`,
  `DataGridPluginCtx`, `DataGridReadState`, and `DataGridStoreWrapper` are exported from the
  `data-grid` barrel. The `plugins` prop is typed `readonly DataGridPlugin<unknown>[]`, so a
  typed `DataGridPlugin<TData>` stays assignable.
- **Pluggable built-ins (`data-grid`):** `undo`, `redo`, `fillDown`, and `fillRight` are
  pluggable. The core keeps their keymap bindings and their `preventDefault` but hollows their
  bodies: the keys swallow the browser default (mod+R never reloads the page) and run nothing
  until a plugin — or the consumer's own `commands` — defines a command of that name. The
  first-party add-ons register through the seam: `data-grid-fill` (the drag engine moves from
  the `FillHandleTracker` child into the plugin's `Mount`; the hook returns `{ plugin }`),
  `data-grid-history` (the `onDataChange` observer records and the `undo`/`redo` commands back
  mod+Z/mod+Y; the hooks read the grid's `readOnly` flag instead of taking a `readOnly` option),
  `data-grid-presence` (the plugin's `Mount` dev-warns once when rows or columns move under an
  active view-space entry), and `data-grid-pinned-rows` (the bands live in the plugin's
  `rowBands` member; the hook returns `{ plugin }`).
- **`actions.commitChange` (`data-grid`):** the generic data-write action. Pass a `DataChange`
  and the grid applies all of its ops — `update`, `insert`, `delete`, `move` — in one write and
  fires `onDataChange` exactly once, so a history add-on records one undo entry per call. Ops
  resolve by row id through `applyChange`: an op whose row is gone is skipped, and a batch where
  no op applies writes and fires nothing. Row-moving ops run the row-operation view bookkeeping (view
  rebuild; the row channel and the cursor follow their records); update-only batches keep the
  selection and the cursor. Cell errors clear for the written cells, and errors of removed rows
  are pruned. No-op on a `readOnly` grid; a `source: "history"` change passes through without a
  second undo entry. Values are not revalidated — `updateCells` validates; the io add-on
  validates imported rows before `onImport` runs. The import demo now routes imported rows
  through `commitChange` as one `source: "import"` change.
- **Controllable selection (`data-grid`):** `DataGridProvider`/`DataGrid` take `selection`
  (controlled value) and `defaultSelection` (one-shot seed; with both set, `selection` wins and
  dev mode warns once). `onSelectionChange` now delivers the selection in stable `CellRef` terms
  as the new exported `SelectionState` — `{ anchor, range, rangeStack, rowIds, columnIds }`,
  with `CellRange` = `{ start: CellRef; end: CellRef }` — replacing the view-space
  `GridSelection` payload. Gestures are first: a gesture writes the store and fires the callback
  at once; the grid never waits for the consumer's re-render. A re-render that feeds a fired
  value back applies nothing — the store tracks its own emissions, so a consumer several drag
  steps behind never snaps the selection back — and a structurally equal inline literal applies
  nothing. An applied value resolves every ref against the current view: a range with an
  unresolvable corner and unresolvable `rowIds`/`columnIds` are dropped, an `anchor` outside its
  range resets to `range.start`, and the cursor moves to the `anchor` (a normal cursor move,
  `onActiveCellChange`); dev mode warns once per grid for the dropped refs. `onSelectionChange`
  fires only when the derived value differs structurally from the last emitted or applied value,
  so a view rebuild that re-projects the same identities fires nothing, and the callback and the
  controlled flag are the only things that run the derivation. The active cell is not part of the
  value (it moves on every arrow key); `onActiveCellChange` covers it.
- **Controllable column layout (`data-grid`):** `DataGridProvider`/`DataGrid` take
  `columnLayout` (`Partial<ColumnLayout>`), controlled and gesture-first like `selection`, with
  the same echo rule: each given part replaces that part, and an omitted part stays uncontrolled
  (`columnLayout={{ widths }}` controls only widths, and a user reorder survives).
  `defaultColumnLayout` is now `Partial<ColumnLayout>` (the seed is unchanged).
  `actions.setColumnLayout(parts)` replaces the given parts and commits once, like the gestures.
  The store gains `columnLayout`: the always-current snapshot the event fires, recomputed at
  every layout write.
- **Number format, `url`, and `longText` cell types (`data-grid`):** `number` gains
  `options.format` (`Intl.NumberFormatOptions`) and `options.locale` (default `"en-US"`) for
  display-only locale formatting — currency, percent, compact; `toText`, copy, export, sort, and
  the editor keep the raw value, and one `Intl.NumberFormat` is cached per options object. The new
  `url` cell type renders a safe link from the stored URL (`options.label` maps the URL to the
  shown text): only `http`, `https`, and `mailto` render as links — the grid routes every
  `CellType.href` result through the new exported `safeHref()`, so a type cannot widen the list —
  and `openLink` (new built-in action, default alt+Enter) opens the active cell's safe href via
  `window.open(…, "_blank", "noopener,noreferrer")`. The new `longText` cell type stores
  multi-line text verbatim, renders the first 500 characters with line breaks as spaces, and
  edits in a popover textarea (Enter commits and moves down, Shift/Alt+Enter insert a line break,
  Escape cancels, an outside press commits); `options.maxLength` (default 100,000) caps the
  stored text through the textarea and a type-level `validate`. New user-facing string:
  `labels.actions.openLink`.
- **Print and PDF (`data-grid-io`):** `printGrid(state, options)` prints the grid's rows as a
  plain paged table in a hidden, sandboxed iframe and opens the browser print dialog — its "Save
  as PDF" produces the PDF file, so no PDF library is needed. `useDataGridPrint()` wires it to the
  grid's store; `<DataGridPrintButton />` is the toolbar trigger. The scope follows export's
  (`"view"`, `"all"`, `"selection"`); the table holds the visible columns in view order and uses
  the cell type's display text, so formatted values print as they read on screen. A row cap
  (default 10,000, hard ceiling of 500,000 cells) ends the table with a "Printed N of M rows" note
  when it cuts the output. A lazy grid prints its loaded rows only. New user-facing strings:
  `labels.io.printButtonAriaLabel`, `labels.io.printTruncated`.
- **View-sampling autosize (`data-grid`):** `actions.autosizeColumns(options)` sizes columns to
  their content over the whole view, not the mounted rows: it samples `options.sampleRows` view
  rows (default 1000, clamped to [1, 10000]) evenly strided across the sorted/filtered view plus
  the mounted window's rows, measures the cell-type display text with canvas `measureText`, and
  commits every changed width in one write with one `onColumnLayoutChange`. `options.columnIds`
  narrows the pass (hidden, non-resizable, and unknown ids are skipped), `options.includeHeader`
  measures the header text too (default true). The header double-click, the header menu's
  "Autosize column", and the new "Autosize all columns" item (id `autosize-all`) all call the
  action. `DataGridProvider`/`DataGrid` take `autosizeOnMount` (`true` or the same options) to
  run one pass when the view first has rows — once per mount, and columns with a saved width
  keep it. New user-facing string: `labels.contextMenu.autosizeAll`.
- **Status bar add-on (`data-grid-status-bar`):** `<DataGridStatusBar />` shows count, sum,
  avg, min, and max of the selected cells under the grid; `useDataGridSelectionStats` is the
  headless hook. A cell is numeric when its raw value is a finite number; `count` counts the
  non-empty cells via the column's cell type `isEmpty`; sums use Neumaier-compensated
  summation. The bar renders nothing below 2 cells, computes at once for up to 5,000 selected
  cells and on a 150 ms trailing timer above, stops at 200,000 cells (`MAX_STATUS_CELLS`) and
  flags every value with `≈` plus a `title` when capped, and formats sum/avg/min/max through
  the single numeric column's `toDisplayText` when all numeric cells come from one column
  (otherwise `Intl.NumberFormat(locale, { maximumFractionDigits: 4 })`, overridable with
  `formatValue`). New user-facing strings live under `labels.statusBar`.
- **History respects a read-only grid (`data-grid-history`):** `useDataGridHistory` and
  `useDataGridState` take a `readOnly` option. When it is `true`, `undo` and `redo` do nothing,
  and `canUndo` and `canRedo` are `false`.
- **Typed store selectors (`data-grid`):** `createDataGridSelector<TData>()` returns a typed raw
  store selector hook. Create it once at module scope and name it `use…`, like any hook. `TData`
  types `state.data`, and the hook infers the result type from the selector, so the call takes no
  type argument. The hook takes `(selector, eq?)`; `eq` (default `Object.is`) controls
  re-renders. `useDataGridRow<TData>(viewRowIndex)` returns the typed row at a view index
  (unannotated it stays `unknown`, as before). Exported from the `data-grid` barrel.
- **Custom keymap commands (`data-grid`):** the `DataGridProvider`/`DataGrid` `commands` prop
  accepts `Record<string, GridCommand>` — consumer actions behind `keymap` bindings that name
  no built-in action. Each `GridCommand` (`{ run, when?, scope?, label?, group? }`) receives
  `GridCommandCtx` (`{ api, cell, viewRowIndex, viewColumnIndex, row, readOnly }` — `api` a
  `DataGridApi` handle with the methods `useDataGridApi` returns, `cell` a stable
  `{ rowId, columnId }` ref or `null`, `viewRowIndex`/`viewColumnIndex` the active cell's view
  position or `null`, `row` the active cell's data row) and may gate itself with `when`. `scope`
  selects when the command dispatches: `"grid"` (default) while no edit session is open,
  `"editing"` while an edit session is open (any editor, including the select list and the date
  calendar), `"always"` both. An `"editing"` command never takes over a grid binding. `label`
  and `group` set the command's row in the keybindings dialog. A command name shadowing any
  built-in action (including `typeToReplace`, which has no default binding) wins over the
  built-in; an unbound-and-unhandled name is a no-op (each case warns once in dev).
  `GridActions` is now an interface you can extend by declaration merging (like
  `GridCellTypes`), `GridAction` is `keyof GridActions`, and `useDataGridCommands`
  (`data-grid-sdk`) returns the current `commands` map. `GridCommand`, `GridCommandCtx`, and
  `CommandGroup` are exported from
  the `data-grid` barrel; the `data-grid-keybindings` dialog lists custom commands with their
  label and group. See
  [Keybindings: Custom commands](/docs/addons/keybindings#custom-commands).
- **Imperative grid handle (`data-grid`):** `DataGrid` and `DataGridProvider` accept a `ref`,
  and a new `useDataGridApi(ref?)` hook (call it anywhere under the provider, a toolbar sibling of
  `DataGridRoot` included) return the same stable `DataGridApi` object for the grid's lifetime.
  Members: `actions` (the `useDataGridActions` object), `store` (the `useDataGridStoreApi`
  store), `scrollTo(ref)` (stable-`CellRef` scroll), `focus()` (scrolls the active cell into view
  and lands on it; no-op while an edit session is open), `startEditing(ref)` / `stopEditing()` (the latter discards the draft, `cancelEditing`
  semantics), `getSelection()` (a non-reactive `SelectionState` snapshot, stable `CellRef`
  terms), `setSelection(next: SelectionState | null)` (applies a whole selection in stable
  `CellRef` terms or clears with `null`; a single cell stays `actions.selectCell(ref)`),
  `getRow(viewRowIndex)` and `getViewRowIds()` (non-reactive reads in view
  order; `getViewRowIds` gives an unloaded lazy row its placeholder id). `DataGridApi` and
  `useDataGridApi` are exported from the `data-grid` barrel.
- **Cell-type-driven behavior:** five new optional fields on `CellType`. `numeric` declares
  tabular-nums digit rendering (declared by `number` and `date`). `toSearchText(value, options)`
  supplies the quick-search text for a stored value (the default is the type's `toText`; `select`
  declares it, so select columns now search the choice label). `validate` is the default validator
  for columns of the type when the column declares none — every validation path resolves
  `column.validate ?? cellType.validate` (single-cell commit, paste, fill, `updateCells`, import).
  `activate(value, options)` gives the cell an in-place edit gesture instead of an editor —
  Enter/F2, a stationary click, and a double-click commit `activate(value, options)` directly,
  with no edit session (declared by `checkbox` as the toggle). `filter` (`{ operators?,
  match?, valueInput? }`) declares the type's filter capabilities — the filter menu's operator
  list (ahead of the type-name default, behind the column's `filterOperators`), a raw-value
  match predicate (same contract as the column's `filterMatch`), and the filter row's value
  widget (`"text" | "number" | "date" | "boolean" | "choices"`, or a component that receives
  `FilterValueInputProps` and renders for every operator with a value). `CellTypeFilter`,
  `CellTypeValueInput`, and `FilterValueInputProps` are exported from the `data-grid` barrel. The
  operator arrays `TEXT_FILTER_OPERATORS` and `COMPARISON_FILTER_OPERATORS`, for declaring custom
  lists, are on `data-grid-sdk`.
- **Grid event API:** six new optional props on `DataGrid`/`DataGridProvider`. `onActiveCellChange(next)`
  fires when the active cell becomes a different cell, when it follows its record or column to
  another view position (a sort, filter, data change, column hide, reorder, or pin), when another
  record comes under it (a lazy row load, or a clamp), or when it is cleared (`null`); a
  value-only write does not fire it. The payload is a `ViewCellRef`
  (`{ rowId, columnId, viewRowIndex, viewColumnIndex }`). `onEditStart(cell)` fires before an edit
  session opens with the target cell's `ViewCellRef` and may return `false` to veto the edit.
  `onEditEnd(event)` fires with a `GridEditEndEvent`
  `{ rowId, columnId, viewRowIndex, viewColumnIndex, result: "commit" | "cancel" | "rejected" }` —
  `rejected` fires per refused commit attempt while the session stays open. A view rebuild that
  removes the active cell's row or column clamps the active cell to the nearest in-view cell and
  collapses the selection onto it (or clears the active cell and the selection's current range when the view empties),
  and `onActiveCellChange` fires for the move. Each session ends with exactly one
  `commit` or `cancel`: a filter, hidden column, or data change that drops the edited cell, and a
  second `startEditing` over an open session (which ends the old session first), report `cancel`.
  `onValidationError(event)` fires after a bulk paste, a fill, or an `updateCells` call settles,
  only when at least one cell was rejected by validation:
  `{ source: "paste" | "fill" | "stream", rejected: [{ rowId, columnId, viewRowIndex, value, message }] }`
  (`"stream"` for `updateCells` and `updateRows`; `viewRowIndex` is `-1` for a row outside the view).
  `onCellDoubleClick` and `onCellContextMenu` fire on the matching cell gesture with the
  `CellClickCtx` shape plus the native `MouseEvent`; both are pure notifications, not veto points.
  Payload types `ViewCellRef`, `GridEditEndEvent`, `GridValidationErrorEvent`, and
  `GridBulkValidationError` are exported from the `data-grid` barrel.
- **Menu resolvers (`data-grid-context-menu`):** the context menu and the header dropdown are now
  data. `DataGridContextMenu.getCellMenuItems(ctx, defaults)` and
  `DataGridContextMenu.getHeaderMenuItems(ctx, defaults)` receive the built-in item set as a
  `GridMenuItemSpec[]` array (`defaults`) and return the complete item set — filter it by the
  stable built-in ids (`cut`, `copy`, `paste`, `clear-contents`, `insert-row-above`,
  `insert-row-below`, `duplicate-rows`, `delete-rows`; `sort-asc`, `sort-desc`, `clear-sort`,
  `pin-left`, `pin-right`, `unpin`, `hide-column`, `autosize`), reorder it, extend it, or build
  a custom set. `getHeaderMenuItems` applies to the right-click header menu AND to every
  `DataGridHeaderDropdown` rendered inside the wrapper; `DataGridHeaderDropdown` also accepts
  `getHeaderMenuItems` directly (it overrides the wrapper's resolver for that dropdown).
  `GridMenuItemSpec` (item: `id`, `label`, `icon`, `shortcut`, `disabled`, `destructive`,
  `tooltip`, `onClick`; separator: `id`, `separator: true`) and the ctx/resolver types are
  exported from the add-on barrel. A `disabled` item never runs its `onClick`, with or without a
  `tooltip`.
- **Custom cell-type helpers:** `defineCellType(key, type)` adds a compile-time check at the
  definition — the key must be a registered cell-type key (your `GridCellTypes` augmentation)
  and the type's value/options must match that key's declared shape; it costs nothing at runtime
  and returns the entry as-is. `useCellEditor(props, codec)` is the text-input editor primitive
  the built-in `text` and `number` editors are built from: it owns the draft state (seeded from
  `initialText`, or `codec.toDraft(value)`), the end-caret focus, the one-shot commit guard
  (re-armed when `rejectionCount` rises), and the Enter/Escape/blur bindings (Enter and Escape
  during IME composition do nothing), and returns
  `{ ref, value, onChange, onKeyDown, onBlur, readOnly, "aria-label", "aria-busy", dir }` to spread
  onto an input: the column label, `aria-busy` while `pending`, and `dir="auto"`. `CellEditorCodec`
  is its `{ toDraft, toValue }` codec type.
- **Typed `options` on cell components:** `CellRenderProps` and `CellEditorProps` carry an
  `options` prop typed as the type's declared `TOptions` (a third type parameter on both). Cell
  and editor components destructure it directly instead of casting `column.options`; the
  built-ins no longer cast.

- **Composition parts take props:** `DataGridHeader` accepts `className` for its header-layer
  element and `renderHeaderCell`, a per-column header contents slot. The slot is called with
  `{ column, index, width, headerClickBehavior, sortState }` and `Default`, the built-in contents
  (label, sort indicator, header menu trigger). Return `Default` to keep them or a custom node to
  replace them; the grid keeps the header cell element, its placement, ARIA, gestures, and resize
  handle. `DataGridBody` accepts `className` for its rows-canvas element.
- **`emptyState` accepts a function:** it receives `{ reason }`. The reason is `"no-data"` when
  the data array is empty and `"filtered"` when rows exist but none are in view. A plain node
  still works.
- **New `loadingState` prop:** it replaces the built-in loading presentation while `loading` is
  true — the skeleton (zero rows in view) or the indeterminate bar under the header (rows
  present). Its function form receives `{ reason: "no-data" | "rows-present" }`.

- **Shortcut label API:** `data-grid` exports `isMacPlatform()` and
  `formatShortcut(binding, isMac?)` so consumer UI can render shortcut labels that match the
  grid's own keycaps (glyphs on macOS and iOS, word names elsewhere). `isMac` defaults to
  `isMacPlatform()`. `mod` matches Cmd on iPhone and iPad, so their labels render the `⌘` glyph.
  The keybindings and context-menu add-ons use this shared API; on macOS the keybindings chips
  render `⇧` for Shift. `BindingChips` renders word names during server rendering and switches
  to glyphs after hydration, so a Mac client hydrates without a mismatch.

- **Agent skills:** `npx skills add DammersCode/gridcn` installs five skills for Claude Code,
  Cursor, Codex, and other agents: `gridcn-performance`, `gridcn-custom-cell-type`,
  `gridcn-data-source`, `gridcn-addons`, and `gridcn-upgrade`. The
  [Agent Skills](https://gridcn.vercel.app/docs/agent-skills) page describes each one. The page
  table carries a copy button per row: it copies the single-skill command
  (`npx skills add DammersCode/gridcn@<skill>`, runner prefix follows the site's package-manager
  choice) so one skill installs without the other four.
- **Docs site version and status display:** the top navigation and the docs sidebar show the
  current gridcn version (read from the repository `package.json`); a docs page frontmattered
  `status: new` shows a "new" badge next to its sidebar entry.
- **Column lines:** a 1px line separates columns in the header, the body, the marker column, and
  pinned row bands. A right-pinned column draws its line on the start side, so the line marks the
  pinned band edge. `--grid-column-border` sets the color (default `--color-border`;
  `transparent` hides the lines).
- **Row insert-above and delete-rows shortcuts:** `insertRowAbove` (`mod+shift+u`) and
  `deleteRows` (`mod+shift+Backspace`) join `insertRowBelow` and `duplicateRow` in
  `DEFAULT_KEYMAP`; the context menu's Insert row above and Delete row(s) items now show their
  shortcuts too.
- **Typed keymap binding strings:** the `keymap` prop's binding strings now use the exported
  `KeyBinding` type — a modifier prefix (`mod`, `ctrl`, `shift`, `alt`, in that order when
  combined) plus a typed key (letters, digits, `F1` to `F24`, named keys, a single printable
  character, or the literal space). The union still accepts any string, so existing keymaps keep
  compiling; a binding the matcher cannot match now warns in the browser console in
  development.
- **Global keyboard shortcuts (opt-in):** `DataGridGlobalShortcuts` keeps the effective keymap's
  undo/redo working while DOM focus is OUTSIDE the grid (custom toolbar, side panel, `body`).
  Mount the component inside `DataGridRoot`; limit the enabled actions with the `undo` and `redo`
  flags (both enabled by default). Keys come from the effective keymap, so `keymap` remaps apply
  to the global layer as well. A six-rule gate skips IME composition, already-handled events,
  editable targets (a field's native undo wins), any in-grid target, and grids that are not the
  last focused opted-in one (multi-grid tie-break). No new dependencies.
- Manual install without the CLI: the Manual tab of the installation docs now links every core
  source file (and folder) to its page in the GitHub repository, so the source folder can be
  copied straight from GitHub into `components/` — the same payload the CLI installs.
- **Lazy loading: window tuning and memory retention (`data-grid-lazy`):** `useDataGridLazyRows`
  accepts a new `maxFetchRows` option that caps the rows of a single `fetchRows` call (a wider
  gap is fetched as consecutive chunks, each deduped and aborted independently; non-integer
  values are rounded down) and an `onLoaded(range)` callback fired with the range actually
  written. The result gains three stable members: `reset()` (aborts in-flight fetches, drops all
  loaded rows, and re-requests the last reported window so the visible rows refetch — the same
  reset a `total` change performs), `evict(range)` (unloads a range so the next scroll into it
  refetches), and `getLoadedRanges()` (a non-reactive snapshot of the loaded ranges). A throwing
   `onLoaded` or `onError` is logged instead of escaping as an unhandled promise rejection. The
   demo gains an "Evict loaded rows" button that shows the eviction path live.
- **Hole-safe export (`data-grid-io`):** `buildExportRows`/`exportGrid` now skip unloaded rows
  (the holes of a `data-grid-lazy` sparse array) in every scope, so exporting a lazy grid no
  longer throws on `accessorFn` columns or writes blank rows.
- **Public barrel additions:** the `data-grid` barrel now exports `createFilterMatcher`
  (previously documented but only importable from the internal `sort-filter` path), `displayText`,
  and the `CellSpan` display primitive; the `data-grid-keybindings` barrel exports `BindingChips`
  (the binding chips the keybindings page teaches); the `data-grid-presence` barrel exports the `isRowIdPresenceHighlight` /
  `isRowIdRangePresenceHighlight` payload type guards for narrowing untrusted remote payloads.
- **`grid.datePlaceholder` label key:** the date editor's input placeholder now reads from
  `labels.grid.datePlaceholder` (default `"yyyy-mm-dd"`), so it participates in
  `DataGridLabels` localization like every other user-facing string.
- **Number stepping:** `number` columns step with ArrowUp/ArrowDown in the editor — by
  `options.step` (default 1), clamped to `min`/`max` and rounded to `decimals`. A cleared draft
  steps from the committed value.
- **`DataGrid` wrapper `renderHeaderMenu` prop:** the batteries-included `DataGrid` now forwards
  `DataGridRoot`'s `renderHeaderMenu` header-menu slot (the barrel also exports the
  `HeaderMenuRenderer` type). A compile-time guard pins the wrapper's prop surface against
  `DataGridRootProps`, so a future root prop the wrapper fails to forward is a build error.
- **Clipboard outcomes for programmatic copy/cut:** `useDataGridClipboard`'s `copy()` and `cut()`
  now resolve to `"ok"` (the async Clipboard API accepted the write), `"fallback"` (the legacy
  `execCommand` text-only path reported success), `"failed"` (both paths failed), or
  `"no-selection"` (nothing was selected).
- **Compile-time API pins:** new type tests pin `useDataGridLazyRows`' public options/result
  shapes (including the `Range` type used by `evict`/`getLoadedRanges`) and the
  `data-grid-presence` payload contract (entry union shapes, guard narrowing, malformed-payload
  rejection).
- **Column `sortCompare`:** a per-column option that compares whole data rows (not cell values),
  consulted before the cell type's `compare` and the default text compare. A non-zero result
  orders the pair; a zero, `NaN`, or thrown result defers to the default. `SortSpec` direction and
  the empty-cell-last rule still apply.
- **Search debounce tuning:** `DataGridSearch` accepts `debounceMs` (default `200`).
- **Toolbar menus can manage hidden columns:** `DataGridSortList` and `DataGridFilterMenu` accept
  `allColumns` (default `false`), which lists every column instead of only the visible ones. The
  default menu logs a development warning when a filter targets a column it cannot list.
- **Undo history dataset and stack size:** `useDataGridHistory` accepts `datasetKey` — a change
  clears both stacks (a dataset swap), and its result now exposes `historySize` (undo-stack
  length).
- **Pagination reconciliation and window:** `useDataGridPagination` accepts `reconcilePage`
  (default `false`) — when the current page is out of range, it calls the consumer's
  `onPageChange` with the clamped page. `DataGridPaginationBar` accepts `onPageSizeChange` (page-
  size changes from the footer select) and `windowSize` (number of page buttons around the
  current page; default `5`).
- **Export failure and scale controls:** `DataGridExportButton` accepts `onError(error, format)`
  for a failed export (without it, the failure logs a development-only warning). The export
  options gain `csvDelimiter` (`",""`, `";"`, `"\t"`; CSV only) and `maxRows` (truncates with a
  development warning). `buildXlsx(state, options)` is exported with `BuildXlsxOptions`
  (including `workbookName`) for server uploads or workbook inspection without a download.
- **Shared selected-view-row selector:** the `data-grid` barrel exports `getSelectedViewRows` —
  the single core derivation of the selected rows' view indices, now shared by the context menu
  and the IO export.
- **Typed streaming patches:** `CellPatch` and `RowPatch` accept an optional type argument — the
  columns' `id` union — so a typo'd column id fails to compile instead of skipping silently at
  runtime.
- **Column layout reset and clamped width writes:** the store gains `resetColumnWidth(id)` —
  drops the width override, restores the column to flex distribution, and fires
  `onColumnLayoutChange` once. `setColumnWidth`/`commitColumnWidth` now clamp to the column's
  `minWidth`/`maxWidth` (and the 32px floor) at write time, so a persisted width is always a
  renderable one.
- **Layout tuning props:** `DataGridRoot` and `DataGrid` accept `headerHeight` (default `36`)
  and `columnOverscan` (column-window overscan, default `1`). The 150px default column width and
  the 32px resize floor are now documented.
- **Global shortcuts beyond undo/redo:** `DataGridGlobalShortcuts` takes one `true` flag per action
  (`<DataGridGlobalShortcuts selectAll deleteRows />`); no flag keeps undo and redo, any flag enables
  exactly the flagged actions. The flags come from the new `DataGridGlobalShortcutActions`
  interface: the core offers `selectAll` and the row actions, `data-grid-history` adds `undo`/`redo`,
  and `data-grid-fill` adds `fillDown`/`fillRight`, so an add-on's flags exist only once it is
  installed. Each flag runs the grid's own keymap dispatch, like its in-grid binding.
- **Dropzone:** a dependency-free `dropzone` item (drag and drop or click, accept/size/count checks,
  a compact variant). The `data-grid-io` import dialog uses it to choose a file, and its compact
  variant replaces the file during column mapping.
- **Typed aggregate reducers:** `useDataGridAggregate` and its `AggregateReducer`/`AggregateSpecs`
  types accept a `TData` type parameter, so a typed reducer no longer needs a cast. An aggregate
  spec key that matches no column now logs a development warning instead of silently reducing
  nothing.
- **Presence entry lifecycle:** `useDataGridPresence` gains `removePresenceHighlight(id)` (removes
  one entry; no-op when nothing matches) and `clearPresenceHighlights()` (peer disconnect / room
  empty) beside the snapshot `setPresenceHighlights`.
- **Presence rect budget is configurable:** `useDataGridPresence` accepts `maxRects` (default
  `MAX_RESOLVED_RECTS`, now exported from the barrel) and `onExcessRects(entry, kept, total)`,
  fired once per entry when a range's fragments exceed the budget (the development warning still
  fires in dev).
- **Re-applying URL state:** `useDataGridUrlState` now returns `{ applyFromUrl }` (the
  `UseDataGridUrlStateResult` type is exported). The mount apply still runs once; call
  `applyFromUrl()` when the URL changed outside the grid's own writes — back/forward, a framework
  `setSearchParams`, or a query-only route change.
- **URL pagination gains `total` and resolved `pageSizeOptions`:** passing `total` clamps an
  out-of-range deep-linked `page` to the last page on mount and writes the clamped value back to
  the URL. The hook's result carries the resolved `pageSizeOptions` (so the bar's page-size select
  and the URL allow-list stay the same list), and the pagination barrel exports
  `DEFAULT_PAGE_SIZES`.
- **Custom fill series detection:** `useDataGridFill` accepts `detectSeries` (a
  `SeriesDescriptor`-returning detector replacing the built-in one; `null` falls back to
  tiling), and `generateFill` accepts the same detector through `GenerateFillOptions.detect`.
  Date series remain undetected by the built-in detector — that is what the option is for.
- **Raw-value filter predicates and per-column operator lists:** `ColumnDef` gains
  `filterMatch(value, filter)` — a per-column predicate over the cell's RAW value (not its
  stringified form) that replaces the built-in matcher for that column — and `filterOperators`
  (the operator list the filter menu offers for the column). `DataGridFilterMenu` accepts
  `operatorsForColumn(column)`; resolution order is that prop, then the column's
  `filterOperators`, then the built-in default for the cell type.
- **Compile-time URL operator drift guard:** a type test pins the URL-state add-on's filter
  operator set against the core `FilterOperator` union — a new core operator fails the type gate
  instead of silently dropping out of URL round-trips.
- **CSS hooks for the remaining hard-coded visuals:** `--grid-flash-duration` (default `1.2s`,
  `0s` turns the pulse off), `--grid-flash-intensity` (`24%`), and `--grid-flash-color` (primary)
  tune the write pulse after paste, fill, and replace; `--grid-loading-sweep-duration` (`1.2s`) the
  loading bar; `--presence-label-foreground` (white) the presence name chip. The dropzone root
  carries `data-drag-active` and `data-disabled`, and `GRID_ATTR.pagination` names the pagination
  footer's `data-grid-pagination` attribute. The styling guide gains "Override recipes" for the
  selection, active cell, marker cell, invalid cell, and search match. Defaults are unchanged.
- **Docs example for pinning all four sides:** `data-grid-pinning-all-sides-demo` (Examples → Rows &
  Selection → Pinning) combines pinned left/right columns with pinned top/bottom row bands.
- **Docs examples for menu resolvers and operator lists:** `data-grid-context-menu-slots-demo` shows
  `getCellMenuItems`/`getHeaderMenuItems`; `data-grid-filter-operators-demo` shows
  `operatorsForColumn`, `ColumnDef.filterOperators`, and `DataGridSortList`'s `allColumns`.

- Coverage thresholds (branch-level, ~85-90% floor) enforced in CI for every pure-lib module —
  selection math, `CompactSelection`, clipboard parse/serialize, fill/series inference, sort/filter
  matching, keymap matching, history, url-state serializers, CSV/XLSX import/export helpers, and
  context-menu target resolution.
- `LICENSE` (Apache License 2.0).
- `data-grid-lazy` add-on: `useDataGridLazyRows` + `DataGridLazyGuard` for fetching rows on demand
  as the viewport scrolls, instead of loading the full dataset up front.
- `data-grid-sort-list` add-on: toolbar sort button + popover for adding/removing/reordering
  multi-column sorts (drag handle or ArrowUp/ArrowDown while focused), mirroring the filter menu's UX.
- Filter and sort popovers: drag-to-reorder (and keyboard ArrowUp/ArrowDown)
  reordering for both the filter menu's rows and the sort-list's rows, with a live-region
  announcement on each move.
- Two-stage Ctrl+A (Excel/Sheets parity): the first press selects the active cell's contiguous data
  region, an immediate second press selects the whole grid; any selection change, active-cell move,
  or edit resets the progression back to stage one.
- The grid's empty-state text is now wired to `labels.grid.emptyState` (translatable), with the
  `emptyState` prop still taking precedence when provided.
- Type-to-replace (Excel parity): typing a printable key on an active cell now starts an edit
  seeded with the typed character (replace mode — the first character replaces the value, like
  Excel). Behavior change: printable keys without a keymap binding used to be no-ops; define
  `keymap.typeToReplace` (even `[]`) to take the action over and suppress the implicit fallback.
  `typeToReplace` is a first-class remappable keymap action — a printable binding (e.g. a letter)
  seeds the typed char, a non-printable binding (e.g. F3) starts a plain edit.

### Changed

- **Breaking:** `useDataGridClipboard`'s `cut()` now awaits the write and only clears the selection
  when it succeeded and the selection is unchanged — a failed cut keeps the selection and writes no
  `onDataChange`.
- **Breaking: `retainMoveUp`, `retainMoveDown`, `retainMoveLeft`, and `retainMoveRight` keymap actions are now `moveUpKeepSelection`, `moveDownKeepSelection`, `moveLeftKeepSelection`, and `moveRightKeepSelection` (`data-grid`).** They move the active cell and keep the selection. Rename them in any `keymap` override. The matching `labels.keymap` keys are renamed the same way (`moveUpKeepSelection`, `moveDownKeepSelection`, `moveLeftKeepSelection`, `moveRightKeepSelection`).
- **Breaking: `editReplace` keymap action is now `typeToReplace` (`data-grid`, `data-grid-keybindings`).** It matches the name the docs use. Rename it in any `keymap` override. Rename the matching key in a `labels` override too.
- **Breaking: `deleteContents` keymap action is now `clearContents` (`data-grid`).** It matches the "Clear contents" menu item. Rename it in any `keymap` override. Rename the matching key in a `labels` override too.
- **Breaking: `source: "row-op"` is now `"row-operation"` (`data-grid`).** Update any `DataChange.source` check or `recordSources` list that names it.
- **Breaking: vocabulary pass (`data-grid`, `data-grid-lazy`, docs):** the prop `onRowWindowChange` is now `onRenderedRowsChange`, the plugin context field `windowedColumns` is `renderedColumns`, the type `WindowedColumn` is `RenderedColumn`, and the install path `components/data-grid/windowing/` is `components/data-grid/virtualization/`. Update imports and re-run `npx shadcn add @gridcn/data-grid`. Docs, skills, and comments say "virtualization" instead of "windowing", "operation" instead of "op", "drag handle" instead of "grip", and "override" instead of "escape hatch". `GLOSSARY.md` lists the words, and `pnpm lint` rejects the old ones.
- **Breaking:** a press on the row-marker drag handle (`reorder`, `reorder-number`, `reorder-checkbox`, `reorder-both`) no longer selects or checks the row. Dragging reorders and leaves the selection as it was; a stationary press does nothing. Shift and Ctrl/Cmd on the drag handle no longer select. The drag handle zone is now a fixed 20px column (the whole cell in `reorder`) with a `grab` cursor, and the checkbox's extended hit area no longer overlaps it.
- **Small API gaps closed (`data-grid`, `data-grid-io`):** `EMPTY_SELECTION_STATE` is exported for a controlled `selection`; `actions.deleteRowsById(ids)` deletes rows by the ids `getRowIds()` returns; `DataGridExportButton` takes `formats` (a single format exports on click); `ColumnDef.renderCell`, `FilterSpec`, and the `select` choices have fuller JSDoc. The `columnLayout` persistence snippet in the columns docs reads `localStorage` in an effect, so it no longer crashes server rendering.
- **Breaking: `DataChange.source` gains `"rollback"` (`data-grid`, `data-grid-history`):** `useDataGridHistory().rollback(change)` reverts a failed optimistic save with `source: "rollback"` (distinct from `"history"`, which marks undo and redo) and drops the entry from the undo stack. `invertChange(change, source?)` takes the tag, and `createHistory` gains `discard(change)`. An exhaustive `switch` over `DataChange.source` needs the new case.
- **`sortMode="server"` for server-side sorting (`data-grid`):** the grid tracks the sort spec (header click cycle, `aria-sort`, sort indicator, `onSortChange`) and never reorders `data`, so a lazy grid no longer keeps `sortState` empty and reimplements the cycle. Default `"client"` is unchanged.
- **Breaking: Tab leaves the grid.** Outside an edit, `Tab` and `Shift+Tab` move focus to the next or previous focusable element instead of moving the active cell, so the grid is no keyboard trap. The `commitRight`/`commitLeft` actions no longer move the active cell. Bind Tab to `moveRight`/`moveLeft` (`keymap={{ moveRight: ["ArrowRight", "Tab"], moveLeft: ["ArrowLeft", "shift+Tab"] }}`) to keep cell navigation on Tab.
- **Breaking:** `onColumnResizing` and `processPaste` take one ctx object (`data-grid`): `onColumnResizing({ columnId, width })` and `processPaste({ cells, target })` replace the positional arguments.
- **Breaking:** `useDataGridImportPreview` takes one options object (`data-grid-io`): `useDataGridImportPreview({ columnFallback, defaults, limits })` replaces the three positional arguments. `UseDataGridImportPreviewOptions` is exported.
- **Breaking:** `DataGridCell`'s view-index props are renamed (`data-grid`): `rowIndex` is
  `viewRowIndex` and `columnIndex` is `viewColumnIndex`, the view-space names every cell ctx
  already uses. Custom compositions that render `DataGridCell` pass the new names.
- **Breaking:** one `plugins` seam replaces the overlay and row-bands seams (`data-grid`): the
  `overlayPlugins`, `rowBands`, `onUndo`, and `onRedo` props are removed. Register add-ons — and
  custom overlays, bands, observers, commands, and keymap entries — through the `plugins` prop
  (see the plugin-system entry under Added). `FillHandleTracker`, `OverlayPlugin`,
  `RowBandsSpec`, `useDataGridFillHandlers`, `useDataGridOverlayPlugins`, and
  `useDataGridRowBands` are removed from the add-on barrels. `useDataGridFill` returns
  `{ plugin }` — the plugin's `Mount` renders the drag engine inside `DataGridRoot`, so the
  `<FillHandleTracker />` child goes away. `useDataGridPinnedRows` returns `{ plugin }` instead
  of `{ rowBands }`.
- **Breaking:** `useDataGridHistory` takes `{ capacity?, datasetKey?, recordSources? }`
  (`data-grid-history`): the `data`, `setData`, `getRowId`, and `readOnly` options are removed —
  the plugin observes the grid's writes, the hooks read the grid's `readOnly` flag, and the
  grid's `getRowId` prop addresses the ops. `record(change, label?)` now applies the op batch
  to the grid through `commitChange` (`source: "app"`) AND registers it as one entry — do not
  apply the change to your own array first; the grid's `onDataChange` echo updates it.
  `useDataGridState` takes `{ getRowId, capacity?, datasetKey? }` (its `readOnly` option is
  removed) and still returns the spreadable `{ data, getRowId, onDataChange, plugins, history }`;
  the provider wiring moves from the `onUndo`/`onRedo` props to the history `plugin` in
  `plugins`. `DataGridApi.store` is now the read-only wrapper — no `setState`, public actions
  only (see the plugin-system entry under Added).
- **Breaking:** `onSelectionChange` delivers the stable `SelectionState`, and
  `onSelectionCleared` is gone (`data-grid`). The payload is now `{ anchor, range, rangeStack,
  rowIds, columnIds }` in `CellRef` terms (the new props are in the entry under Added): code
  that read the view-space `next.current.range` rect re-reads `next.range`'s `{ start, end }`
  `CellRef` corners, and the `next.rows`/`next.columns` channels become `next.rowIds`/
  `next.columnIds` id arrays. `onSelectionCleared` is removed — an empty `next`
  (`range: null`, both channels empty) is the cleared signal, and `onSelectionChange` fires it
  once on the non-empty-to-empty transition.
- **Breaking:** `setSelection` takes a `SelectionState`, and `getSelection` returns one
  (`data-grid`). The imperative handle's `setSelection(next: SelectionState | null)` applies a
  whole selection — a range, a range stack, and the row and column channels — in stable
  `CellRef` terms, or clears it with `null`, and emits like a gesture. Selecting a single cell
  stays `actions.selectCell(ref)`. `getSelection()` returns the derived `SelectionState`
  (empty fields when nothing is selected), not a view-space snapshot.
- **Breaking:** one config home (`data-grid`): `readOnly`, `keymap`, `onCellClick`,
  `onRowClick`, and `onRenderedRowsChange` move from `DataGridRoot` to `DataGridProvider`. They
  are sync props: the provider (or `useDataGridStoreProps` for an external store) feeds them to
  the store, and every reader reads the store - the root's `aria-readonly` and keymap through
  `useDataGridReadOnly()` and `useDataGridKeymap()`, interaction and clipboard at event time,
  and the cell's click handlers at click time. `DataGrid` prop names are unchanged. Manual
  composition moves the five props to `<DataGridProvider>`; `DataGridCellProps` loses
  `onCellClick` and `onRowClick`, and the SDK's `DataGridRootContextValue` loses all five -
  read the store instead. A sync prop next to `store` is a type error (`DataGridProviderProps`
  and `DataGridProps` union the two ownership shapes), and dev mode warns once when an untyped
  caller passes both. `readOnly` and `keymap` now seed the store at creation, so SSR and the
  first client paint see them: the fill handle no longer paints in a read-only grid before mount
  effects run. A `readOnly` flip syncs before passive effects flush, so a keydown right after
  the commit is already blocked, and an open editor cancels with `onEditEnd` `cancel`. `keymap`
  keeps its state identity while the action keys and binding strings are equal in the same
  order, so an inline `keymap={{ ... }}` literal neither re-syncs nor churns the interaction
  memos.
- **Breaking:** `buildExportRows` takes an options object instead of a positional `maxRows`
  (`data-grid-io`). `buildExportRows(state, scope, { text?: "export" | "display"; maxRows? })`:
  `maxRows` now lives in the object, and `text: "display"` emits the cell type's display text
  (`toDisplayText ?? toText`) instead of the export text (`toText`) — the mode print uses. Cell
  values are read through `getCellValue`; a column with neither `accessorKey` nor `accessorFn`
  (already a development warning) now throws on read instead of exporting empty cells.
- **Autosize measures the view sample, not the mounted rows (`data-grid`):** the header
  double-click and the header menu's "Autosize column" previously measured only the rendered,
  windowed cells — a column whose widest value sat off-screen fit the visible rows, and a long
  dataset could make it shrink. Both now run the store's `autosizeColumns` action, which samples
  the whole view (see the autosize entry under Added).
- **Breaking:** row ops and immediate re-sorts apply live while an edit session is open
  (`data-grid`). `insertRows`, `deleteRows`, `duplicateRows`, `reorderRows`, and an
  `updateCells` batch with `reorder: "immediate"` no longer no-op (or defer) under an open
  editor: the op applies and the open edit re-anchors to its row's new view position, keeping
  its draft while the row stays in the rendered window. A row op that removes the edited row
  cancels the session — the draft is dropped and `onEditEnd` fires with `result: "cancel"`.
  Before, the row ops were no-ops with a development warning, and an immediate re-sort
  deferred until the session ended.
- **Breaking:** `renderHeaderCell` replaces the contents of a grid-owned header cell
  (`data-grid`). Its `ctx` is `{ column, index, width, headerClickBehavior, sortState }`; the
  resize, reorder, select, and sort plumbing is gone from it. Before, the slot replaced the whole
  header cell element, so a custom cell had to place itself and set its own `role` and
  `aria-colindex`.
- **Breaking:** `select` columns sort by choice label (`data-grid`). The built-in `select` type's
  `compare` orders the labels with a numeric-aware, case-insensitive collation. A cell type's
  `compare` receives the column's `options` as a third argument. Before, `select` columns sorted
  by the stored value.
- **Breaking:** `onColumnLayoutChange` fires only on real changes (`data-grid`). `setColumnPin`
  with the current pin, `setColumnHidden` with the current visibility, `setColumnOrder` with a
  drop that keeps the order, and `commitColumnWidth` with the last committed width no longer fire
  it. `setColumnHidden` ignores a column id that `columns` does not define. Before, each call fired
  the callback, and an unknown id went into `hidden`.
- **Breaking:** the active cell follows its record and its column (`data-grid`). A sort, filter,
  consumer `data` swap, or a column hide, reorder, or pin moves the active cell with its record and
  column, and `onActiveCellChange` fires with the new view position. The grid clamps the active
  cell only when its row or column leaves the view. Before, the active cell stayed on its view
  position, so a Delete after hiding a column to its left cleared a different column.
- **Breaking:** selected columns follow their column (`data-grid`). The column channel
  (`selection.columns`, header selection) moves with each column on `setColumnOrder`,
  `setColumnHidden`, `setColumnPin`, and a new `columns` array. A column that leaves the view
  leaves the selection. `setColumnWidth` and `commitColumnWidth` ignore a column id that
  `columns` does not define. Before, the selection stayed on column positions, and an unknown id
  got a width entry.
- **Breaking:** checked rows follow their records (`data-grid`). The row channel
  (`selection.rows`, the marker checkboxes) moves with each record when a sort, filter, join
  operator, consumer `data` swap, `updateCells` reorder, or a row insert or duplicate under a sort
  or filter changes the view. A record that leaves the view leaves the selection, and it stays
  unchecked when it comes back. When a rebuild puts other records or other columns under the
  cursor range, the grid collapses the range onto the active cell. A clamp that moves the active
  cell collapses the selection onto it; a clamp in place drops the range. A row
  operation and `getRowIds()` never reach a record that was not selected. Without checked rows or
  a range, `deleteRows` and the row shortcuts act on the active cell's row.
  Before, the checks and the range stayed on view positions, so a sort moved them onto other
  records, and a row insert or duplicate under a sort cleared the checks.
- **Breaking:** `useDataGridActions()` and `useDataGridStoreProps().actions` return only the
  public actions (`data-grid`). The `_`-prefixed internal actions, such as `_registerReadOnly` and
  `_syncProps`, are gone from both the `DataGridActions` type and the returned object. The
  imperative handle's `actions` follows the same rule. The raw store (`store.getState().actions`,
  store selectors) still holds the internal actions.
- **Breaking:** `onDataChange` fires after the grid stores the new data (`data-grid`). A write
  action called inside the handler, such as `updateCells`, starts from that data, and the grid
  keeps both changes. A write that an `onActiveCellChange` or `onSelectionChange` handler makes
  during a write emits after it, in gesture order. Before, the outer write overwrote the inner
  one. A commit's events arrive in the order `onActiveCellChange` and `onSelectionChange`, then
  `onDataChange`, then `onEditEnd`; before, `onDataChange` came first.
- **Breaking:** keymap ties resolve per binding (`data-grid`). When two actions bind the same
  combo with the same number of modifiers, a `keymap` binding that is not one of the action's
  default bindings wins; a tie between default bindings keeps the earlier action (Enter: `edit`
  before `commitDown`). A `keymap` entry that repeats a default binding counts as the default,
  whatever its modifier order or key case.
  Before, the first action in keymap order won every tie. Off macOS, `ctrl` and `mod` bindings
  of the same key count as one shared combo for the development warning.
- **Breaking:** `CellEditorProps` has required `rowId` and `columnId` props (`data-grid`). A
  custom editor receives the stable ids of the edited cell. Code that renders an editor component
  directly must pass both props.
- **Breaking:** the write-pulse follows its row (`data-grid`, `data-grid-sdk`). `flashCells` takes
  `CellRef[]` (`{ rowId, columnId }`) instead of opaque string keys, so a sort, filter, or reorder
  moves the pulse with its row instead of leaving it on another record for up to 1.4 s.
  `flashCellKey` is no longer exported, and the store's `flashingCells` holds row-id keys. The
  `data-grid-sdk` barrel exports `rowIdAtViewRow(state, viewRow)` to resolve the id for a view row.
- **Breaking:** `data-grid-io` reads and writes Excel files with `hucre` instead of
  `@e965/xlsx` (SheetJS). The registry item pins `hucre@1.1.0`; re-adding the item replaces the
  dependency. SheetJS inflated every part of an xlsx without a size cap, so a 311 KB file grew to
  300 MB before any import limit ran. hucre caps each inflated part at the new
  `maxDecompressedBytes` import limit (default 512 MiB, in `DEFAULT_IMPORT_LIMITS`, `importLimits`,
  and the `parseImportFile` options; rejected as `errorFileTooLarge`) and reads only the selected
  sheet, sized by its real cells. A sheet over
  `maxRows`, `maxColumns`, or `maxCells` is rejected, never truncated, also when its far rows sit
  behind empty rows. Changed results:
  - `.xls` accepts only Excel 97-2003 (BIFF8) workbooks. An HTML table, Excel 2003 XML, or Excel
    5.0/95 workbook saved as `.xls` is rejected with the new `labels.io.errorUnsupportedExcelFormat`
    message (`ImportErrorKey` gains `"errorUnsupportedExcelFormat"`). `.xls` cells come in without
    number formats: dates as ISO dates, numbers as their value. Every sheet of an `.xls` workbook
    must stay within `maxCells`.
  - The file content, not the extension, picks the reader: an xlsx renamed to `.xls` imports.
  - xlsx display text differs from SheetJS in edge cases: a General number keeps up to 15
    significant digits (`123456789012345`, not `1.23457E+14`), the built-in short date shows a
    four-digit year (`1/15/2024`), and error cells come in as their code (`#DIV/0!`, not empty).
  - xlsx exports are compressed (a 50k x 20 export drops from about 45 MB to about 7 MB), and a
    `workbookName` that Excel rejects as a sheet name (over 31 characters, `[ ] : * ? / \`, or
    `History`) rejects the export.
  - The lazy import chunk drops from about 160 KB to about 69 KB gzip, the export chunk to about
    66 KB; they share 50 KB.
- **Breaking:** quick search matches the cell type's display text; filters match the stored
  value. Search reads the type's `toSearchText`, else its `toText`, so a `select` column searches
  the choice label and a `number` column with `decimals` searches the rounded value. A column
  without a declared type searches the raw `String(value)`. Filters, the empty check, and the
  default sort read the raw value: `equals` and `isAnyOf` on a `select` column take choice
  values, so shared URL filters keep matching. Select label lookups are cached per `choices`
  array; pass a new array to change the choices.
- **Breaking:** `CellRef` is the public cell coordinate. `CellCoord` is renamed to
  `ViewCoord` (same `{ col, row }` shape — view space, not a `data` index). The cell actions
  `selectCell`, `setActiveCell`, `extendTo`, `pushRange`, `startEditing`, and `commitCellValue`
  now take a `CellRef` (`{ rowId, columnId }`) — the stable identity that survives sorting,
  filtering, and pagination — and each gains an `*At` variant that takes a `ViewCoord`
  (`selectCellAt`, `setActiveCellAt`, `extendToAt`, `pushRangeAt`, `startEditingAt`,
  `commitCellValueAt`). `useDataGridScrollToCell` now takes a `CellRef`; a new
  `useDataGridScrollToCellAt` takes a `ViewCoord`. A `CellRef` that no longer resolves (row
  removed from `data`, column hidden) is a no-op with one console warning per grid in
  development.
- **Breaking:** every cell context has a string `rowId` (`data-grid`, `data-grid-pinned-rows`,
  `data-grid-context-menu`). `useDataGridRowId` and `useDataGridRowIds` return the placeholder
  id `__lazy-unloaded-<index>` for an unloaded lazy row instead of `undefined`; a `renderMarker`
  ctx on such a row carries the same id. A pinned row's cell ctx `rowId` comes from `getRowId`.
  If `getRowId` throws on a pinned row or returns an empty or non-string value, the row gets the
  band id `__pinned-top-<index>` or `__pinned-bottom-<index>`.
  `DataGridPinnedRow` takes a required `position` prop (`"top" | "bottom"`), and
  `DataGridCellProps.rowId` is required. Skeleton cells of an unloaded row fire no click
  events (`onCellClick`, `onRowClick`, `onCellDoubleClick`), and a right-click opens no
  context menu.
- **Breaking:** cell contexts carry row and column identity. `renderCell` (and `Cell`
  components) rename `rowIndex` to `viewRowIndex` and add `rowId` and `columnId`. The
  `getCellClassName` ctx gains `rowId` and `columnId`. `CellClickCtx` (used by `onCellClick`,
  `onCellDoubleClick`, and `onCellContextMenu`) renames `rowIndex`/`columnIndex` to
  `viewRowIndex`/`viewColumnIndex` and adds `rowId`/`columnId`; `RowClickCtx` (used by
  `onRowClick`) renames `rowIndex` to `viewRowIndex` and adds `rowId`. The context menu's `getCellMenuItems` ctx renames `row` to
  `viewRowIndex` and adds `rowId`. `GridBulkValidationError` rejected entries add `rowId` and
  rename `viewRow` to `viewRowIndex`, as do `applyCellUpdates` entries and the sdk's
  `BulkCandidate`/`BulkWrite` types.
- **Breaking:** `select` quick search matches the choice label, not the stored value
  (`data-grid`). A `select` column's stored values are opaque choice ids; quick search now
  uses the option's `label` (its `toSearchText`). Custom types can declare their own
  `toSearchText` for the same control.
- **Breaking:** `resolveBulkWrites` returns the rejected cells too (`data-grid-sdk`). The
  validation tail of paste and fill now returns `{ writes, rejected }` (`BulkResolution`)
  instead of a plain write array — `rejected` carries every cell the validators refused, with its
  `message`, and feeds the new `onValidationError`. `buildPasteWrites` and `buildFillWrites`
  follow the same shape (the latter now returns `{ resolution, filled }`).
- **Breaking:** `renderCellMenuItems` / `renderHeaderMenuItems` are replaced by menu resolvers.
  The two render-slot props of `DataGridContextMenu` are removed. Pass `getCellMenuItems` /
  `getHeaderMenuItems` instead — they return a `GridMenuItemSpec[]` item list (item-level
  control) instead of a React node (whole-set replacement only), and the header resolver also
  reaches the header dropdown.
- **Breaking:** `cellTypes` merges over the built-ins. The `cellTypes` prop previously REPLACED
  the whole registry — extending the built-ins required spreading them back in
  (`cellTypes={{ ...cellTypes, myType }}`). It now merges over them: unnamed built-ins keep
  working, a key that names a built-in replaces that built-in, and a key set to `null` removes a
  type (columns that then use the removed key fall back to the built-in `text` type and get the
  development warning). The warning checks the merged registry, so a column of a built-in type
  never warns when `cellTypes` names only custom types. Prop type is
  `Record<string, AnyCellType | null>`.
- **`gridcn-custom-cell-type` agent skill:** it now teaches the `cellTypes` merge semantics,
  `defineCellType`, `useCellEditor`, and the typed `options` prop instead of the old
  spread-the-built-ins pattern and the `column.options` cast.
- **Breaking:** the core barrel is split into a consumer API and an add-on SDK. `data-grid` is now
  the consumer surface — components, props and ctx types, the state hooks, and the op/validation
  engines the docs teach. Add-on-internal seams move to a new `data-grid-sdk` module in the same
  install: `GRID_LAYER`/`cellLayer`/`GridLayer`, `pointerToCoord`/`InteractionLayout`, the
  direction math (`applyInlineScrollDelta` and friends; the `GridDirection` type stays on
  `data-grid`), `useDataGridRootContext`/`DataGridRootContextValue`, `useDataGridStoreApi`,
  `DataGridStoreState`, `useDataGridCommands`, `useDataGridColumnFeatureFlags`,
  `useDataGridSearchMatches`, `useDataGridSearchCapped`, `useDataGridContainer`, `isDev`,
  `GRID_ATTR`/`gridAttrSelector` and their `GridAttr*` types, `createHistory` with `History` and
  `HistoryOptions`, `setCellValue`, `TEXT_FILTER_OPERATORS`, `COMPARISON_FILTER_OPERATORS`,
  `DataGridFilterOperatorLabels`, the validation engine (`runValidateSync`,
  `runValidatePending`, `runValidateBatch`, `resolveBulkWrites`, `useBulkGeneration` and the bulk
  types), `combineRects`, `getSelectedViewRows`, `measureColumnAutosizeWidth`,
  `GridColumnLayout`, and `RenderedColumn`. Add-ons import them from `data-grid-sdk`; consumer
  code that imported any of these from `data-grid` must switch to `data-grid-sdk`.
  `useDataGridStoreProps` stays on `data-grid`.
- **`useDataGridRowIdToViewRow` keeps its map across streaming ticks:** the `rowId -> view row`
  map now keys on a store-internal row-identity version (bumped only when rows move:
  insert/delete/duplicate/reorder, or a consumer `data` replacement) instead of the `data` array
  itself — value-only `updateCells` ticks no longer force the O(n) map rebuild, so consumers of
  the map stop re-rendering per tick. `getRowId` must return stable ids across value-only writes
  (row ids are identity, not content).
- **Breaking:** selection changes fire only on real changes: repeated `extendTo` at the same
  coord (a stationary drag), a clamped `extendSelection` at a grid edge, and a
  `selectRow`/`selectColumn` re-fire that leaves both channels and `lastHighlighted*` unchanged no
  longer replace the selection object. `onSelectionChange` and selection-keyed re-renders now fire
  only when the selection content actually changed. `CompactSelectionLike` gains
  `equals(other)`: a custom selection channel in a selection's `rows` or `columns` must implement
  it.
- **`data-grid-io` swaps `xlsx` for `@e965/xlsx`:** the add-on's SheetJS dependency moves from
  `xlsx@0.18.5` to the community mirror `@e965/xlsx@0.20.3` (byte-identical sources, SLSA v1
  provenance, zero npm-audit vulnerabilities). The npm `xlsx` line stopped at 0.18.5 with two
  unpatched high-severity advisories. The API is unchanged; installers now add `@e965/xlsx`,
  pinned to `0.20.3` in the registry item, instead of `xlsx`.
- **Breaking:** CSV export neutralizes formula-like cells (`data-grid-io`): `exportGrid` now
  prefixes formula-like cells — leading `=`, `+`, `-`, `@`, TAB, or CR, plain numbers exempt —
  with a single quote, so Excel, LibreOffice, and Sheets open them as text instead of running them
  (a CSV carrying `=HYPERLINK("http://x")` no longer opens as a live formula). Pass
  `sanitizeFormulas: false` to `exportGrid` for the previous raw output. XLSX exports are
  unaffected: string cells never run as formulas. `rowsToCsv(rows, delimiter, sanitizeFormulas)`
  applies the same neutralization by default; pass `false` as the third argument for raw fields.
  `data-grid` exports the `sanitizeFormulaCell(value)` helper.
- **Clipboard formula sanitizing (`data-grid`):** the new `sanitizeClipboardFormulas` prop on
  `DataGrid` and `DataGridProvider` (default `false`) applies the same neutralization to
  Ctrl+C/Ctrl+X and the context menu's Copy and Cut, in both the `text/plain` and the `text/html`
  payload. A paste back into gridcn still restores the raw value. `useDataGridClipboard`'s
  `sanitizeFormulas` option overrides the prop for custom copy UI.

- **`overlayPlugins` identity warning names the real cost:** the dev warning ends with "or every
  render re-syncs the provider props into the store". `DataGridOverlays` does not re-render for a
  shallow-equal array.

- **Checkbox cells toggle on the first click:** a click on a checkbox cell's box toggles it, even
  when the cell was not active. A click elsewhere in the cell still selects it first. The box
  carries `data-grid-checkbox`.
- **Edge shadows on every scrollable side:** the grid shows its edge shadow on each side where
  content lies beyond the visible area, with or without pinned columns or rows. The shadow sits at
  the grid edge, or at the pinned band boundary when a band is pinned. Before, it appeared only at
  pinned bands. CSS variables configure them: `--grid-scroll-shadow` (edge shadow color;
  `transparent` hides them and keeps pinned-band shadows) and `--grid-shadow-size` (strip size,
  default `8px`). A shadow at a pinned band carries `data-pinned`. Each shadow spans only the
  scrolling area between the pinned bands, so shadows never cross the header, a pinned band, or
  each other.
- **Empty checkbox cells:** a checkbox cell with a `null` or `undefined` value renders nothing
  instead of an unchecked box. Pinned summary rows without a checkbox value stay blank.
- **All-sides pinning example:** the Average and Total rows leave Department, Location, and Active
  blank.
- **Context menu shortcut keycaps:** the cell menu shows each shortcut as `Kbd` keycaps (`Ctrl`
  `Shift` `U`, or `⌘` `⇧` `U` on macOS) instead of a `+`-joined string. The add-on ships
  `components/ui/kbd.tsx`.
- **Row reorder is now marker-gated and zone-based:** the drag-to-reorder gesture only arms from
  the `reorder`-family marker modes (`rowMarkers="reorder"`, `"reorder-number"`,
  `"reorder-checkbox"`, `"reorder-both"`) — plain `number`/`checkbox`/`both` markers are pure
  row-select surfaces, so a selection drag can never reorder by accident. Within the reorder
  family the press location decides the behavior: a drag from the drag handle zone (drag handle plus
  cell background; the whole cell in `reorder` mode) reorders the row; the number and checkbox
  glyphs stay row-select surfaces (click selects/toggles, drag selects a range); a stationary
  drag handle press does nothing, and Shift or Ctrl/Cmd on the drag handle no longer selects.
  Custom-rendered markers (a `renderMarker` without the built-in marker attributes) are
  selection-only and never reorder.
- **Toolbar on narrow screens:** `DataGridToolbar` now scrolls horizontally when its controls
  outgrow the container (mobile viewports) instead of clipping the last controls.
- **Simplified install:** `npx shadcn add @gridcn/<item>` now resolves the hosted `@gridcn`
  registry directly — the separate `npx shadcn registry add "@gridcn=…"` step is no longer needed.
  The GitHub registry path (`npx shadcn add DammersCode/gridcn/<item>#<ref>`) remains the way to
  pin a tag, branch, or commit.
- **Breaking:** byte-level output change. CSV exports now start with a UTF-8 BOM by default, so
  Excel detects UTF-8 (without it, umlauts and other non-ASCII characters opened as mojibake).
  Opt out with `csvBom: false` on `exportGrid`. Related additions: `.tsv` files are now accepted on import
  (the import dialog's `accept` includes them), `IMPORT_CANCELLED_MESSAGE` is re-exported from the
  `data-grid-io` barrel, and `useDataGridState`'s `history` object now exposes `clear` (empties
  both undo/redo stacks).
- Linting moved from ESLint to **oxlint** (`pnpm lint` — whole-repo, ~0.2s): the two structural
  import-boundary rules (barrel-only cross-item imports, core-never-imports-an-add-on) now run as
  `scripts/verify-import-boundaries.mjs` in the same script, and the type-checked `no-unsafe-*`
  gate on registry source stays a separate, slower `pnpm lint:typed` step (type-aware rules need
  TypeScript's type information, which a parser-only linter cannot see).
- Distribution: gridcn is now installable as a [shadcn GitHub registry](https://ui.shadcn.com/docs/registry/github) —
  `npx shadcn add DammersCode/gridcn/<item>`, no namespace registration or registry server needed.
  Same-repo `registryDependencies` use full GitHub item addresses. The hosted `@gridcn` namespace remains
  available from any host that serves the committed `public/r/` payloads (for example a Vercel deployment of
   the documentation site). The dead `gridcn.dev` links in the docs are replaced by the GitHub registry.
- **A11y:** sorted columns now expose `aria-sort` (`ascending`/`descending`/`none`) on the header
  whenever the column is sortable, independent of `headerClickBehavior` (whose default `select`
  previously hid the sort state from screen readers). The visual indicator stays gated on the
  click behavior as before.
- **Lazy grids:** function-form row/cell callbacks (`readOnly(row)`, `getRowClassName`, and the
  function forms of `getCellClassName` / `column.cellClassName`) are now skipped for unloaded
  (hole) rows instead of being called with `row: undefined`, so the documented
  `readOnly: (row) => row.locked` pattern no longer throws while scrolling into an unloaded
  window.
- **Row operations:** `insertRows` / `deleteRows` / `duplicateRows` now rebuild the view
  (row count, virtualization, `aria-rowcount`) immediately and respect the active sort/filter, so a
  sorted grid no longer shows a stale row set after an insert/delete/duplicate. The three ops
  are now no-ops with a development warning while an edit session is open (matching
  `reorderRows`), and the keyboard `duplicateRow` binding duplicates the selected rows — falling
  back to the active row — instead of only the active one, matching the context-menu item that
  displays that shortcut.
- **Streaming:** `updateCells` with `reorder: "immediate"` now defers the view re-sort while an
  edit session is open, so a live feed can no longer pull the edited row out from under the open
  editor.
- **Breaking:** the `data-grid-fill` barrel no longer exports the pipeline internals
  `readRectAsText`, `buildFillCandidates`, `buildFillWrites`, `UseFillHandleOptions`, and
  `FillHandleHandlers` (never documented; `useDataGridFill` and `FillArgs` are unchanged).
- **`data-grid-lazy` JSDoc:** the `overscan` (30) and `batchSize` (50) defaults are now stated
  directly instead of linking to module-private constants.
- **Def-level `hidden: true` is now initial-only:** a column's def-level `hidden: true` seeds
  the hidden set, but `setColumnHidden(id, false)` (or the columns menu) can re-show it; the
  def flag re-applies only when a new `columns` array is passed. The toolbar menu checkbox and
  the `onColumnLayoutChange` snapshot now report the actual visibility instead of lying about
  re-shown def-hidden columns.
- **Edit draft survives mid-edit re-renders:** the pending edit value is re-seeded only while
  not editing, so a stream tick, search toggle, or cell-error re-render no longer resets an
  in-progress edit to the last-committed value (the documented "seeded at editor open"
  contract).
- **Number editor seeds from the displayed value:** the number editor now seeds its draft with
  the option-formatted text (`toText(value, options)`), so `decimals: 2` and value `1.2345`
  open the editor showing `1.23`, matching the cell display.
- **`data-type` attribute is always present:** cells now carry `data-type` with the column's
  type, defaulting to `text`, so `[data-type="text"]` selectors match default-typed columns.
- **Copy truncation warns in development:** copying a selection over the cell cap now warns
  once in the browser console (parity with the paste cap); the cap and the fallback behavior
  are unchanged.
- **Lazy grids and aggregates/fill/history degrade with a dev warning instead of silently or
  by throwing:** `useDataGridAggregate` over a sparse lazy array reduces the loaded rows only
  (a dev warning names the skipped holes — dataset-wide totals must come from the server or be
  computed outside the grid); a fill over unloaded rows warns once when it skips them; and
  `useDataGridHistory.undo()` warns once if it ran over a sparse data array (use a
  hole-tolerant `getRowId` and `clear()` on `lazy.reset()` or a dataset swap). The docs gained
  matching callouts (pinned-rows, fill, undo-redo, lazy-loading).
- **Docs consistency:** the clipboard page now documents `processPaste`'s real
  `(cells, target)` signature, the copy/paste cell caps, and the silent readOnly-cell skip;
  streaming-updates documents the async-validation hold/supersede contract and the readOnly
  no-op; Space is listed as an edit trigger; the accessibility page documents `aria-sort` and
  `aria-readonly`; events-state documents the `searchText`/`onSearchTextChange` controlled
  pair; the custom cell-types page states what Tab actually does in built-in editors; and the
  url-state page documents the reset-page-to-1 contract on a page-size change and flags
  `DataGridUrlState` as incompatible with lazy grids;
  the custom-cell-types page states the `cellTypes` registry's type
  erasure (per-key safety comes from `defineColumns` + `GridCellTypes` augmentation) and what a
  plain `ColumnDef` does or does not cross-check; the columns and events-state pages agree on
  what fires `onColumnLayoutChange` (drag release, double-click autosize, and menu autosize); the
  fill page documents `onFill.values` as the computed target-strip pattern (not a copy of the
  source range) and the `detectSeries` option; the sorting/filtering page documents
  `filterMatch`/`filterOperators`.
- **Streaming verdicts:** `updateCells` and `updateRows` now return a verdict —
  `{ applied, skipped, pending }`. `skipped` names every patch that was not written, with its
  index in the patch list and a reason (`unknown-row`, `unknown-column`, `hole`, `readonly`,
  `invalid`, `no-op`); `pending` is `true` while an async schema holds the batch (its outcome is
  not reportable on the return value).
- **Breaking:** import rejects are reported. `buildImportedRows` now returns `{ rows, rejected }`
  instead of the row array, which breaks code that called it directly and read the array.
  `rejected` (`ImportRejectedCell[]`) lists every cell that failed its column's `validate` and was
  cleared, with the data row, the source column, and the grid column. The import dialog shows
  the rejected-cell count and stays open until you close it.
- **Import merge lifecycle:** `DataGridImportDialog`'s `onImport` may return a Promise (e.g. a
  server upsert). The dialog stays pending until the promise settles; a rejection shows an error
  and the import can be retried. `parseImportFile` accepts an optional `AbortSignal` — the file
  read aborts when a newer file is chosen or the dialog resets.
- **Header-menu autosize commits:** the column menu's autosize now writes through
  `commitColumnWidth`, so it fires `onColumnLayoutChange` like the core double-click autosize,
  and the item is gated on the same `resizable`/resize-enable flags as the gesture.
- **Global shortcut dispatch:** the window layer now dispatches every enabled action through the
  grid's own keymap path (`dispatchGridAction`) instead of a hardcoded undo/redo branch — same
  guards, same scrolling, and `fillDown`/`fillRight` work globally when enabled.
- **Breaking:** the `data-grid-keybindings` entry point no longer exports `bindingTokens` — the
  core's `formatShortcut` (from the `data-grid` entry point) returns the same tokens. The
  `data-grid` entry point no longer exports `useDataGridInstanceId`; it is on the `data-grid-sdk`
  surface the first-party add-ons import.

- README rewritten to describe the actual shipped feature set (pinned rows, controlled props,
  styling API, url-state) and point to the docs site instead of the generic Fumadocs scaffold text.
- **Breaking:** `data-grid-pagination`'s `DataGridPagination` component was replaced by a composable
  `DataGridPaginationBar` plus standalone parts (`DataGridPaginationRange`, `DataGridPaginationPageSize`,
  `DataGridPaginationFirst`, `DataGridPaginationPrev`, `DataGridPaginationPages`,
  `DataGridPaginationNext`, `DataGridPaginationLast`), so consumers can rearrange or restyle the
  footer instead of accepting one fixed layout.
- **Breaking:** Multiplayer presence extracted out of core into a new `data-grid-presence` add-on.
  Core's `presenceHighlights` state/prop, `setPresenceHighlights` action,
  `useDataGridHighlights` hook, and the `PresenceHighlight` type are all removed — install
  `@gridcn/data-grid-presence` and call its `useDataGridPresence()` hook instead. Core gains one new
  seam in exchange: `overlayPlugins` on `DataGridProvider`/`DataGrid`, a generic overlay-plugin slot
  `DataGridOverlays` renders after its built-in range/band layers (but before the local active-cell
  ring) — `data-grid-presence` is the first consumer, `data-grid-fill` (below) the second.
- **Breaking:** The fill handle extracted out of core into a new `data-grid-fill` add-on, reusing
  the overlay-plugin seam the presence extraction built. README/docs positioning updated: core is
  now range selection + Excel clipboard + editing engine; the fill handle is its own free add-on,
  one `npx shadcn add @gridcn/data-grid-fill` away. Removed from
  core: `useFillHandle`, `FillHandleHandlers`, `FillPatternArgs`, the `fillPreview`/`setFillPreview`
  store state, `DataGridRoot`'s `onFillPattern` prop, and `DataGridOverlays`'s `fillHandleHandlers`
  prop — install the add-on and call its `useDataGridFill()` hook instead (`onFillPattern` is now
  an option to that hook). `GridAction`'s `fillDown`/`fillRight` and their `DEFAULT_KEYMAP` bindings
  stay in core (two string literals are cheaper surface than a fully extensible-action mechanism);
  without the add-on both keys are silent no-ops, matching every other optional-callback seam.
- **Breaking:** Pinned rows extracted out of core into a new `data-grid-pinned-rows` add-on.
  Unlike presence/fill (which register into the `overlayPlugins` paint
  seam), pinned rows affect band heights and `aria-rowcount`, so core needed a seam available
  SYNCHRONOUSLY at first render instead of a mount-effect registration: `DataGridProvider`/`DataGrid`
  gain `rowBands` (a `RowBandsSpec`), and `DataGridRoot`/`DataGridProvider`'s `pinnedTopRows`/
  `pinnedBottomRows` props are removed, along with `DataGridPinnedRow`/`DataGridPinnedRowBand` and
  their barrel exports — install `@gridcn/data-grid-pinned-rows` and call its
  `useDataGridPinnedRows({ top?, bottom? })` hook instead, passing its `rowBands` result straight
  into `rowBands`. v1 semantics are unchanged (separate arrays from `data`, readOnly by default, not
  navigable, excluded from sort/filter/selection). Core also now exports `DataGridCell` and
  `RenderedColumn` from its barrel, since the add-on's moved `DataGridPinnedRow` needs both.

- **Breaking:** the `data-grid-io` `maxDecompressedBytes` default drops from 512 MiB to 256 MiB
  (`DEFAULT_IMPORT_LIMITS`), and an xlsx part is also capped at `maxCells` times 10 bytes plus
  1 MiB (about 51 MiB at the default); a part over the cap is rejected with `errorFileTooLarge`
  before it is read. hucre's sparse read keeps every cell it finds, so a 234 KB file of 10 million
  styled empty cells (`<c s="0"/>`) used to peak at 1.6 GB. A sheet at the new cap peaks near
  0.9 GB. The cap covers the shared strings too, so a sheet with more than about 51 MiB of XML
  or text needs a higher `maxCells` in `importLimits`.
- The `checkbox` cell type's display renders a lightweight `span` instead of the full base-ui
  `Checkbox` control (`data-grid`): the display cell is never interactive (the interaction layer
  toggles the value; the box receives no events and was never focusable), so the span carries
  `role="checkbox"`, `aria-checked`, the `data-grid-checkbox` attribute, the same 16px box and
  check icon, and skips the control's state machine and per-row effect work. No API change; the
  element under a checkbox cell is a `span` instead of a `button`.

### Removed

- **Breaking:** `onRowClick` and `RowClickCtx` are removed (`data-grid`); use `onCellClick`, whose
  ctx carries `row`, `rowId`, and `viewRowIndex`. `OnRowClick` leaves the type exports too.
- **Breaking:** five unused hooks leave the `data-grid` barrel (`data-grid`):
  `useDataGridEditingError`, `useDataGridRowHasError`, `useDataGridIsCellActive`,
  `useDataGridIsCellEditing`, `useDataGridCellInitialText`. They were undocumented and have no
  first-party caller; cell-level reads use `useDataGridCellState` and
  `useDataGridCellEditingError`, and row-level error presence uses `useDataGridRowCellState`.
- **Breaking:** the `data-grid-fill` entry no longer exports the fill-engine internals —
  `computeFillTarget`, `generateFill`, `fillDirection`, `rectRelativeTo`, and the
  `AllowedFillDirections`, `ComputeFillTargetOptions`, `FillDirection`, and `GenerateFillOptions`
  types. The surface is `useDataGridFill`, `detectSeries`, `FillArgs`, and `SeriesDescriptor`.
- **Breaking:** the `data-grid-url-state` entry no longer exports the URL param codecs —
  `serializeSortState`/`parseSortState`, `serializeFilterState`/`parseFilterState`,
  `serializeJoinOperator`/`parseJoinOperator`, `serializePage`/`parsePage`,
  `serializePageSize`/`parsePageSize`, `DEFAULT_URL_PAGE_SIZE`, `FILTER_OPERATORS`, and
  `prefixedKey`. `useDataGridUrlState`, `useDataGridUrlPagination`, and `DataGridUrlState` use
  them internally; the surface keeps those hooks and the `Use*Options`/`Use*Result` types.
- `data-grid`: the internal `components/data-grid/clipboard/index.ts` barrel is no longer installed.
  Import `useDataGridClipboard` from `@/components/data-grid/data-grid`.

### Fixed

- **A refused pointer capture no longer breaks a fill-handle drag:** the handle captures the pointer through `safeSetPointerCapture`, so an unknown or already released pointer id degrades to a document-level drag instead of throwing.
- **Fill detects a series over a very large selection:** series detection no longer spreads every value into `Math.max`, which threw `RangeError` for selections of about 100k cells or more.
- **Global shortcuts skip the Safari IME confirming key:** `useDataGridGlobalShortcuts` no longer runs undo or redo for a keydown with `keyCode` 229 and `isComposing` false.
- **Pasting after a select-all of a very large grid no longer fails:** the paste target reads the first selected row or column instead of spreading every index into `Math.min`, which threw `RangeError` at around a million selected rows.
- **Paste ignores a plain-text clipboard payload far too large for the paste cap:** text above about 256 characters per allowed cell (at least 1 MiB) yields no cells, like an oversized HTML payload, instead of being scanned in full.
- **Grid key handling skips the Safari IME confirming key:** a keydown with `keyCode` 229 and `isComposing` false no longer reaches grid-level commands and navigation, matching the editors.
- **Hostile cell values no longer crash display or copy:** a value whose string conversion throws (a null-prototype object, a proxy with a throwing `toString`) renders as empty text in `text`, `select`, and `date` cells. Copy uses that value's safe text when a cell type's `toText` throws. Export reports a throwing `toText` through `onError`.
- **Duplicate column ids warn once per grid instance:** the development warning for duplicate column ids no longer fires on every render.
- **Consumer TypeScript infers `closest`'s type parameter:** the parameter is explicit, so TypeScript 5.9 infers it in consumer code.
- **Cell values that cannot be stringified no longer unmount the grid:** the `text`, `url`, `select`, `number`, `longText`, and `date` cell types, and the view pipeline behind filter, sort, empty check, and quick search, read an empty string for a null-prototype object or a deeply nested array instead of throwing.
- **URL state keeps sort and filter for a column the user shows again:** a URL spec is dropped only while its column is currently hidden, not for every column defined with `hidden: true`.
- **Paste cell cap applies inside one row:** a clipboard row wider than the 200,000-cell paste cap stops parsing at the cap, in both the plain-text and HTML parsers, and a first row over the cap is cropped instead of dropping the whole paste.
- **`reorderRows` under `sortMode="server"`:** a server sort no longer blocks row reordering; insert and duplicate follow the same rule.
- **History rollback restores re-created rows and multi-op rows:** `rollback(change)` reverts a whole-row update when the consumer re-created the row objects, and reverts every update op a change holds for one row.
- **Unstable `columns` identity warning sees nested values (`data-grid`):** an inline `columns` literal with `options.choices` or a JSX `header` now triggers the dev warning; the comparison goes up to four levels deep into plain objects, arrays, and elements.
- **`useDataGridState` matches `DataGrid` (`data-grid-history`):** `getRowId` and the options argument are optional (the grid default applies), and `history.rollback` is exposed next to `undo`, `redo`, and `record`.
- **`DataGridLazyGuard` respects `sortMode="server"` (`data-grid-lazy`):** a sort change no longer warns when the server owns the order, and the warning points to `sortMode="server"` instead of controlled `sortState`.
- **Streamed writes under `sortMode="server"` no longer flag the view stale (`data-grid`):** `updateCells` into the server-sorted column left `viewStale` true and offered a re-sort the grid cannot perform.
- **`useDataGridHistory().rollback` is cell-level (`data-grid-history`):** a rollback reverts only the cells that still hold the failed change's value, so later edits to other cells of the same row survive. Rolling back a change the user already undid writes nothing, and a `rollback` called synchronously inside `onDataChange` leaves no undo entry.
- **Tab out of a cell editor keeps focus on the next control:** when Tab commits a `text`, `number`, or `select` edit, the grid no longer pulls focus back to the edited cell, so focus lands on the next control after the grid.
- **A cancelled row reorder no longer commits:** when the browser cancels the pointer mid-drag (for example a touch turning into a scroll), the grid drops the reorder instead of moving the row.
- **A checkbox press that barely moves keeps the row selection:** pressing a marker checkbox and moving the pointer within the same row no longer replaces the selection with that row, so the following click toggles the row on instead of off. The range drag starts once the pointer reaches another row.
- **Marker checkboxes and the header menu trigger are not tab stops:** with `rowMarkers` checkbox modes, Tab from a cell now leaves the grid instead of landing on the next row's checkbox, and Shift+Tab no longer lands on "Select all rows".
- **Number cell parsing runs in linear time:** a long digit run followed by a letter in an imported or pasted number cell no longer freezes the page.
- **`EMPTY_SELECTION_STATE` is frozen:** the exported shared default (and its arrays) can no longer be mutated by a consumer, which used to corrupt the grid's own cleared-selection value.

- **Dragging from a row marker checkbox keeps the first row selected:** a drag that starts on the checkbox (`checkbox`, `both`, and their `reorder-` variants) and ends on another row no longer toggles the first row off on release.
- **Columns identity warning fires only for a rebuilt array:** the dev-mode "columns array identity changed" warning now fires only when the new array equals the previous one (same ids and values) — a locale switch or a toggle that swaps the column list no longer warns.
- **Cell error message meets contrast:** the error popup under an invalid cell uses the page background instead of a tinted one, which lifts the text above the 4.5:1 minimum.
- **Marker column header has an accessible name:** it renders a visually hidden label, set by the new `labels.markers.columnHeader` (default "Row markers"). The actions demo labels its header cell too.
- **Loading bar sits outside the grid element:** the visual bar is `aria-hidden` and a visually hidden `role="progressbar"` renders next to the grid, so axe no longer reports `aria-required-children` on `role="grid"` while `loading` is true.
- **Demos render the same text on server and client:** the lazy-loading, events, and related demos format numbers and times with an explicit `en-US` locale, which removes the hydration mismatch (React error #418) on servers whose default locale differs from the browser.
- **Text, URL, and select cells tolerate non-string values:** `toText`, `toDisplayText`, and `href` convert a number or boolean from a JSON API with `String()` instead of throwing, and strings behave as before.
- **Presence validates remote colors:** a peer's `color` that the browser does not parse as a CSS color falls back to a default instead of reaching the overlay styles unchecked.
- **XLSX export cuts oversized cell text:** `buildXlsx` and `exportGrid` cut cell text to Excel's 32,767-character limit, so Excel no longer offers to repair the file. Print already cut at the same limit.
- **URL state ignores excluded columns:** sort and filter specs from the URL are dropped (with a dev warning) when the column is `sortable: false`, `filterable: false`, or `hidden: true`, so a crafted link can no longer filter by a column the grid excludes.
- **Number cell rejects non-decimal input:** `fromText` returns `null` for `Infinity`, `1e999` (overflow), and hex, octal, or binary text such as `0x10`, instead of storing `Infinity` or a surprising integer. Decimal and scientific notation still parse.
- **Drags survive a refused pointer capture (`data-grid`):** range, row, column, row-reorder and column-resize drags no longer abort when the browser rejects `setPointerCapture` (an unknown pointer id from synthetic test events, or a detached element). The drag falls back to its document-level listeners.

- **Checkbox cells have an accessible name (`data-grid`):** the `checkbox` display box carries an `aria-label` from its column header, which clears axe's `aria-toggle-field-name` violation.

- **Autosize samples the whole row range (`data-grid`):** `autosizeColumns` spreads its sample rows evenly across the view and always includes the last row, so wide values in the final rows no longer go unmeasured.

- **Status bar caps the walk on lazy holes (`data-grid-status-bar`):** the 200,000-cell cap counts every visited cell, not only loaded ones, so a selection over unloaded rows stops early and reports `approximate`. A sum that overflows to infinity reports `Infinity` with no average instead of `NaN`.

- **`deleteRows` keeps the cursor on an open edit (`data-grid`):** when the edited row survives a `deleteRows` call, the active cell and selection stay on the edit cell. Before, Escape after such a delete left the grid with no active cell and dead arrow keys.

- **A `null` selection anchor no longer warns (`data-grid`):** a selection value with a `range` and a `null` `anchor` resets the anchor to `range.start` silently. The false warning also used up the one-per-grid warning for a real unresolvable value.

- **Large selections resolve in one pass (`data-grid`):** `setSelection`, the controlled `selection` prop, and `defaultSelection` look up many row ids with one index build instead of one full scan per id. Resolving 2,000 ids over 100k rows no longer makes about 100 million `getRowId` calls.

- **Plugins attach on mount (`data-grid`):** a plugin object is claimed when the grid mounts and released when it unmounts. A plugin no longer logs a false "already attached" warning under `<StrictMode>`, and re-mounting a grid with the same plugin object keeps the plugin. A second live grid with the same plugin object is still refused and warned.

- **Touch select drags survive auto-scroll past the rendered window (`data-grid`):** a
  selection drag (cell range, row marker, or column header) that reaches a viewport edge
  auto-scrolls the grid; the pressed element unmounts the moment the scroll moves it out of
  the rendered window, and the browser releases its pointer capture on unmount — which
  cancelled the touch pointer and silently ended the drag. Once the edge auto-scroll engages,
  the drag hands its capture to the grid's scroll element, which outlives the drag, so a touch
  select drag now reaches cells and rows past the initial window as on mouse. When that
  handoff has happened, the press's release-time resolution (a checkbox press toggling on
  release back on the pressed cell) runs on the true pointerup coordinate, because the
  capture-retargeted `click` no longer reaches the pressed cell; without the handoff the
  existing click-based path is untouched.
- **Touch row-reorder drags survive auto-scroll past the rendered window (`data-grid`):** a
  browser implicitly captures a touch pointer on the pressed element and releases it when that
  element unmounts — the drag handle's row unmounts the moment auto-scroll moves it out of the window,
  which silently killed the drag's document-level tracking. The gesture now takes pointer capture
  on the grid's scroll element the instant it arms, so the drag reaches rows past the initial
  window on touch as on mouse.
- **`onCellDoubleClick`/`onCellContextMenu` ignore editor-owned events (`data-grid`):** a
  double-click or right-click inside the cell's open editor — the inline text/number input,
  or the portaled date/select/long-text popover — no longer fires the consumer's events.
- **The currency recipe's codec preserves `0`:** `toValue` and `fromText` built the value with
  `Number(draft) || null`, so a typed `0` — falsy — became `null`. They now parse the trimmed
  draft and reject only `NaN`, so `0` commits as a value.
- **The server-error examples use the imperative handle, not store lifting:** the cell-errors
  demo and the server-error examples in the docs call
  `gridRef.current?.actions.setCellErrors` for the async `onDataChange` follow-up — the
  rejection lands long after mount — instead of lifting the store with
  `useDataGridStoreProps`, which stays for a store that must live outside the provider's
  render. The context-menu catalog description names `getCellMenuItems` and
  `getHeaderMenuItems`.
- **IME composition keeps the editor open (`data-grid`):** Enter and Escape that confirm or
  cancel an IME composition no longer commit or cancel the edit in the text, number, and date
  editors, or in an editor built on `useCellEditor`. This includes the confirming Enter that
  Safari sends with `keyCode` 229.
- **A new `getRowId` with new `data` prunes errors by the new ids (`data-grid`):** when the
  consumer replaces `getRowId` and `data` in the same render, the grid drops `cellErrors` entries
  and `validateRow` bookkeeping for row ids that the new `getRowId` does not return. Before, the
  grid read the ids with the old `getRowId`, so a stale entry could stay and a later `validateRow`
  run could clear a consumer error on a reused id. A `getRowId` change needs a new `data` array:
  in development, the grid warns once when a new `getRowId` returns other ids for the first or
  last loaded row while `data` keeps its array.
- **Ctrl+A is linear in the row count (`data-grid`):** the first press finds the data region by
  growing each edge to its limit, so a 100k-row grid with an empty neighbour column selects at
  once. Before, the growth rescanned that column for every added row.
- **Export with `maxRows` builds only the capped rows (`data-grid-io`):** `exportGrid`,
  `buildXlsx`, and `buildExportRows` (new optional `maxRows` argument) run the cell accessors
  for at most `maxRows` rows. Before, they built every row, then cut the result.
- **Server examples apply a move batch in the right order:** the fake remote server and the
  "Translate ops into API calls" recipe handle the `move` ops of a batch together, with
  `applyChange` semantics. Before, moves applied one at a time put rows in the wrong order.
- **Keys typed in a `contenteditable` inside the grid stay there (`data-grid`):** the grid
  ignores key events from an editable element, such as a `contenteditable` in a custom cell, that
  is not its own cell editor. Before, Delete and Backspace in such an element also cleared the
  selected cells.
- **Clipboard events from an editable element inside the grid stay there (`data-grid`):** the
  grid ignores `copy`, `cut`, and `paste` events from an input or a `contenteditable` in a custom
  cell, also inside a shadow root. Before, the grid copied its selection instead, a cut cleared
  the selected cells, and a paste wrote into the grid.
- **A grid nested in a cell owns its own clipboard and focus (`data-grid`):** a `copy`, `cut`, or
  `paste` inside a nested grid reaches only the nested grid, and the host's `api.focus()` never
  lands on the nested grid's active cell. Before, one paste wrote into both grids.
- **Registry items declare every dependency they import:** `data-grid-url-state` depends on
  `data-grid-pagination`. `data-grid` and `data-grid-context-menu` declare `@base-ui/react`,
  `data-grid-context-menu` declares `zustand`, and `data-grid-io` declares `lucide-react`.
  Several demos declare the `button`, `input`, `select`, and `dropdown-menu` components they
  use. An install no longer misses these files and packages.
- **A held fill or paste stays silent in a read-only grid (`data-grid`, `data-grid-fill`):** when
  the grid turns read-only while an async validation holds a fill or paste, the late result writes
  nothing and fires no `onValidationError`. Before, the rejected cells still fired the event.
- **`defaultColumnLayout` is normalized (`data-grid`):** the grid drops layout entries for column
  ids that `columns` does not define, clamps each width to the column's `minWidth`/`maxWidth`, and
  ignores a pin on a `pinnable: false` column. A `hidden: true` column that the saved `order` does
  not list stays hidden, and a layout part with the wrong shape is ignored. Before, a saved layout
  applied these entries as they were, showed such a column, and a malformed part threw.
- **Columns missing from the column order render after a column reorder (`data-grid`):** a column that the column order
  does not list follows the listed columns in `columns` order. This covers a column added to
  `columns` after a reorder and a column missing from a restored `defaultColumnLayout.order`.
  `onColumnLayoutChange` reports the completed order. Before, such a column never rendered.
- **A late-adopted `onDataChange` array applies in full (`data-grid`):** when a controlled
  consumer passes a refetched `data` array and then adopts an array the grid emitted earlier, the
  grid rebuilds its view from that array. Before, the grid took the array for its own echo, kept
  the refetched view, and rows disappeared.
- **A read-only grid rejects edit commits (`data-grid`):** `commitCellEdit`, `commitCellValue`,
  and `commitCellValueAt` do nothing in a `readOnly` grid. When `readOnly` turns on, the grid
  cancels an open edit session (`onEditEnd` reports `cancel`). The store takes the new `readOnly`
  in the same commit, before any passive effect runs. Before, Enter in an editor that was open
  when `readOnly` turned on wrote the value, `actions.commitCellValue` wrote in a read-only grid,
  and writes went through until the passive effects ran.
- **Undo and redo stay off in a read-only grid (`data-grid`):** in a `readOnly` grid, the undo
  and redo shortcuts no longer call `onUndo`/`onRedo`, in the grid and through
  `DataGridGlobalShortcuts`. Before, Ctrl+Z wrote the history entry back into the data.
- **Global shortcuts wait for an open edit session (`data-grid`):** while a cell editor is open,
  `DataGridGlobalShortcuts` ignores keys. Before, Ctrl+Z in a select list undid an earlier grid
  edit, and an opted-in `selectAll` fired.
- **Enter in a popup editor commits once (`data-grid`):** Enter on a select option commits the
  value and closes the editor. Before, the same keystroke reached the grid and reopened the
  editor, so `onEditStart` fired twice.
- **Development checks stay out of production builds (`data-grid`):** dev warnings and dev-only
  checks no longer run in production builds whose bundler provides no `process` global, such as
  Vite.
- **Selection follows the edited row (`data-grid`):** while a cell is in edit mode, a sort,
  filter, join, or search change (the grid's own or a controlled prop) and a consumer data
  replacement that moves its row move the selection with the active cell. The range no longer
  paints on another record, and Shift+Arrow after Escape extends from the edited cell. A
  multi-cell range collapses to the edited cell when its row moves.
- **`useDataGridEditing` return type (`data-grid`):** the hook's type now includes the `rowId`,
  `columnId`, and `session` fields the store always carried, next to `coord` and `initialText`.
- **Custom toolbars keep the mod+F capture (`data-grid-toolbar`):** a toolbar you build yourself
  that holds the `DataGridSearch` and carries the `data-grid-toolbar` attribute now scopes mod+F
  to its grid without a `data-grid-instance` attribute.
- **View-space presence warning covers every view change (`data-grid`, `data-grid-presence`):** the
  one-time development warning now also fires when a sort, filter, join operator change, or
  consumer data replacement moves rows while a view-space presence entry is active. It also fires
  when a column reorder, hide, or pin, or a consumer `columns` swap, moves or removes a visible
  column. A same-order refetch, a lazy page load, and a column unhidden at the end do not warn.
  The warning used to cover only row operations and immediate `updateCells`.
- **Lazy rows warn about dropped edits (`data-grid-lazy`):** in development,
  `useDataGridLazyRows().onDataChange` warns once when a change targets a row that `evict()`
  removed before the merge. The edit is not written into another row.
- **Date cells reject rolled-over dates (`data-grid`):** typed, pasted, or imported non-ISO dates
  such as `Feb 30, 2026`, `02/30/2026`, and `2026-02-30T10:00Z` are rejected instead of landing
  on `2026-03-02`, also when they carry a time part. Text without a day, such as `Jul 2026` or
  `2026`, is rejected too, and so is text that names two months (`Mar 30, 2026 10:00 Feb`). A
  datetime with an offset stores its local calendar day. The time part follows a fixed grammar, so
  long whitespace runs no longer make parsing slow.
- **Fill keeps long identifiers intact (`data-grid-fill`):** a series whose number has more than 15
  digits tiles instead of extrapolating. `ID 1234567890123456789` no longer fills as `…7000`, and
  a 400-digit number no longer fills as `xNaN`. A series also tiles once an
  extrapolated value would need more than 15 digits.
- **Context-menu Cut and Copy report failures (`data-grid-context-menu`, `data-grid`):** when the
  clipboard write fails, the menu disables Cut and Copy and shows the new
  `labels.contextMenu.clipboardFailed` tooltip ("clipboard access failed — use Ctrl+C or
  Ctrl+X") the next time it opens. The open after that is back to normal, so the
  user can retry. A throwing `document.execCommand("copy")` resolves the copy as `'failed'`
  instead of rejecting.
- **Pagination keeps deep links while data loads (`data-grid-pagination`):** server mode with
  `reconcilePage` no longer rewrites your page while `total` is `0`, so a deep link survives the
  first fetch. Client mode with an empty dataset shows page 1 of 1 instead of an out-of-range
  page such as "page 3 of 1"; your controlled page is left as it is.
- **Number editor stepping (`data-grid`):** ArrowUp and ArrowDown step by the column's `step`
  (default 1) and round the result to the finer precision of the draft and the step, so `0.1`
  steps read `0.3` instead of `0.30000000000000004`. A step finer than the column's
  `decimals` steps by one unit of those decimals. The arrows do nothing while an async validation
  is pending or an IME composition is active.
- **Number cells with `decimals` stay inside `min` and `max` (`data-grid`):** typed, pasted, and
  imported text rounds to `decimals` first and then clamps to the bounds on the decimals grid.
  With `max: 0.125` and `decimals: 2`, typing `0.2` stores `0.12` instead of `0.13`. A bound that
  already sits on the decimals grid, such as `min: 0.28`, is reachable by stepping. Rounding works
  on the decimal digits, so `1.005` with `decimals: 2` stores `1.01`, and a value that rounds to
  zero stores `0`, never `-0`.
- **Clipboard round trip keeps tabs, carriage returns, and non-breaking spaces (`data-grid`):** a
  cell copied from the grid and pasted back keeps its exact value when it holds a carriage
  return or a non-breaking space next to a tab. The HTML payload writes a carriage return as a
  character reference, which the HTML parser otherwise turns into a newline.
- **Resize and reorder gestures survive touch edge cases (`data-grid`):** a second touch on a
  column resize handle no longer selects the column or arms a reorder. A column or row reorder
  ends instead of blocking the next drag when the window blurs or when the element that held the
  pointer capture left the document.
- **Breaking:** filter and pagination selects show labels, not raw values: the filter row's
  boolean and choice selects show the label (`labels.toolbar.filterValueTrue`/`filterValueFalse`,
  the choice's own label) instead of the stored value, and the pagination footer's page-size
  select shows `labels.pagination.pageSizeOption(size)` (default `25 / page`). An empty checkbox
  or select filter value shows the "Value" placeholder instead of a blank trigger. The selects
  pass their labels through the `items` prop of `Select`.
- **Restarted edit sessions start clean (`data-grid`):** a second `startEditing` on the cell that is
  already being edited opens the editor on the stored value (or the new `initialText`) instead of
  the old session's draft, and drops the old session's pending async validation instead of
  committing it into the new session. `editing` carries a `session` id, unique per started
  session; `useDataGridCellState` returns it as `editSession`.
- **Import dialog select labels (`data-grid-io`):** the delimiter and column-mapping selects show
  their labels ("Tab", the grid column's header, "— Skip —") instead of the raw values (`\t`,
  the column id, `__skip__`) before their popup first opens.
- **CSV import limits run before the parse (`data-grid-io`):** `parseImportFile` counts the rows
  and the fields of each CSV row without building them and rejects a file over `maxRows`,
  `maxColumns`, or `maxCells` before papaparse runs. A 49 MB file of delimiters used to allocate
  about 1.15 GB first, because papaparse builds a whole row before any callback sees it. The
  delimiter guess reads the first MiB of the file.
- **Import preview races (`data-grid-io`):** a delimiter or sheet re-parse started while a newer
  file loads no longer overwrites that file's preview, and a superseded file load that still
  resolves no longer replaces the newer file's preview.
- **Import drop zone size limit (`data-grid-io`):** the empty drop zone in the import dialog shows
  the size limit next to "No file chosen" (for example "No file chosen — up to 50 MB"). The dialog's
  description used to hide the Dropzone's own size caption. The text comes from the new
  `labels.io.maxFileSize(bytes)` label and follows `importLimits.maxFileBytes`.
- **An inline `cellTypes` literal no longer rebuilds the view on every render:** the grid reuses
  its resolved cell-type registry while the prop's entries keep their identity. A controlled
  `onDataChange` echo keeps its deferred sort order, an unrelated sync skips the view rebuild,
  and cells do not re-render.
- **`startEditing` honors `readOnly` and `activate`:** `actions.startEditing`/`startEditingAt`
  and the imperative handle's `startEditing` open no edit session on a `readOnly` grid or on a
  cell whose type declares `activate` (such as `checkbox`), the same gate as the keyboard edit
  gestures. Before, a programmatic call opened an editor on a `readOnly` grid, and its commit wrote
  through `onDataChange`.
- **Cut clears exactly the copied cells:** Ctrl+X and `useDataGridClipboard().cut()` (the context
  menu's Cut) capture the copied rows and columns by id and clear exactly those cells. A sort,
  filter, or data change during the clipboard write no longer clears whichever rows moved into the
  old view positions; a copied row that left the view stays untouched. A multi-range selection or
  a copy truncated at the copy cap clears only the cells that were copied.
- **An open edit stays bound to its row across view changes:** the store's edit session now anchors
  on the row's id and column id, not on its view position. A re-sort, filter, column reorder, or a
  consumer data swap that moves the edited row re-anchors the editor to the row's new view
  position, and the typed draft survives the move. When the row (or column) leaves the view the
  edit is cancelled and the typed value is discarded — it is never written into a row that is no
  longer visible, and a validation that resolves after the cancel no longer commits. A consumer
  data swap resolves the edited row in the new array, so later `updateCells` calls by `rowId`
  write to the right row.
- **`validateRow` no longer wipes a reused rowId's consumer errors:** the store's per-row record of
  which `cellErrors` entries its own `validateRow` verdicts own is now pruned whenever a row leaves
  `data` — a new row reusing a deleted row's id keeps its consumer `setCellErrors` entries across
  the next `validateRow` run instead of having them cleared.
- **Lazy rows no longer drop a just-landed fetch (`data-grid-lazy`):** `useDataGridLazyRows`'
  `onDataChange` now re-applies the change's ops to the latest sparse state instead of replacing
  the array with the grid's post-op snapshot — a snapshot taken before an in-flight fetch resolved
  no longer evicts the rows that fetch just wrote (row ops that change length apply cleanly too).
- **Breaking:** `mod+F` with several grids on one page: `DataGridSearch`'s find-shortcut capture
  now scopes to the grid that holds focus (each provider stamps its root and toolbar with a
  `useId`-derived `data-grid-instance` marker) — pressing `mod+F` in grid A no longer moves focus
  into grid B's search input.
- **Import limits (`data-grid-io`):** `parseImportFile` now bounds every import against a memory/CPU
  DoS — a 16 KB xlsx with two far-apart cells used to build 100M cells. Files above 50 MB are
  rejected before they are read. A file with more than 1,000,000 rows, 1,000 columns, or
  5,000,000 cells (rows times columns) is rejected, never truncated: for xlsx/xls the real cell
  extent of the selected sheet is checked before any conversion, and only that sheet is parsed;
  CSV is checked after the parse. Both failure kinds surface with their own error messages
  (`errorFileTooLarge`, `errorTooManyCells`). `parseImportFile` accepts `maxFileBytes`,
  `maxRows`, `maxColumns`, and `maxCells`; `DataGridImportButton` and `DataGridImportDialog`
  accept the same fields as `importLimits`, whose `maxFileBytes` also sets the drop zone's
  `maxSize`. The `data-grid-io` barrel exports `DEFAULT_IMPORT_LIMITS` and the `ImportLimits`
  type; `useDataGridImportPreview` takes the limits as its third argument.

- **Pasted HTML:** the `data-gridcn-raw` cell attribute is now trusted only when it is the grid's
  own serialization of that cell (it renders back to the cell's exact innerHTML) — a crafted
  clipboard payload can no longer smuggle a value the user did not see into a paste.
- **URL state hardening:** the `filter` URL param parses at most 64 filters and reads at most 256
  raw segments. Each `isAnyOf` list holds at most `max(number of choices, 64)` values for a
  column with `choices`, or 1000 values for a column with missing or empty `choices`. The `sort`
  URL param keeps one direction per column (first segment wins) and at most 64 sorts — a
  hand-edited URL can no longer express an unbounded view state. `parseFilterState` takes an
  optional `maxChoices` option, a function from a column id to its bound.
- **Breaking:** URL pagination hardening: a URL `pageSize` is now gated by the pager's default
  size list (10/25/50/100) even when `pageSizeOptions` is omitted, and a URL `page` beyond
  1,000,000 falls back to 1 — an unbounded `?pageSize=` or `?page=` can no longer force a huge
  fetch.
- **Drag listener leaks:** a second pointer pressing a reorder drag handle, row-reorder marker, or resize
  handle while a gesture is in flight no longer arms a second document listener set, and an
  unmounted column-resize drag drops its document listeners.
- **Import dialog race conditions:** an aborted or superseded file load no longer clears the
  parsing state of a newer load, and `setDelimiter` re-parses with the parsing state, a generation
  guard against stale results, and a surfaced error instead of an unhandled rejection.
- **Missing documented keybindings:** `Backspace` and `Delete` on a focused `DataGridSortList` /
  `DataGridFilterMenu` row drag handle now remove that row, as the docs already stated.
- **Sort list row remounted on a column change:** `DataGridSortList` rows are keyed by their
  index, so changing a row's column updates it in place instead of remounting it and dropping the
  select's focus.
- **Search badge showed an out-of-range index for a frame:** when the match list shrinks (new
  search term, data change), `DataGridSearch` resets the match index during render instead of in a
  post-commit effect, so the badge never paints a stale count like "2/1".
- **Calendar-invalid ISO dates committed:** `date` cell input now rejects ISO-shaped but
  calendar-invalid values like `2026-02-30`, `2026-13-45`, and `2026-02-29` (a UTC round-trip
  probe, not `Date.parse`), so they can no longer commit; real leap days like `2024-02-29` still
  pass.
- **Deep-linked page lost while data loads:** `useDataGridUrlPagination({ total })` no longer
  clamps or rewrites `?page=` while `total` is 0, so a deep link survives until the real total
  arrives; `useDataGridPagination` client mode keeps a controlled page the same way on an empty
  dataset.
- **Validator crash on edit commit:** a cell `validate` that throws, or whose promise rejects,
  now rejects the edit with the error message — a rejecting promise also clears the pending state,
  so the editor no longer stays stuck read-only. This covers the function form and `updateCells`
  (the patch is skipped as `invalid`), and a throwing validator blocks the edit on an
  `onInvalid: "warn"` column too.

- **Import dialog on a short viewport:** the dialog caps its height at 80vh and scrolls its
  content, so on a low window the mapping table and the footer stay reachable instead of
  clipping past the window edges.

- **Docs: stable `overlayPlugins` in the fill and presence examples:** the examples and the `plugin`
  JSDoc of `useDataGridFill` and `useDataGridPresence` memoize the `overlayPlugins` array. The inline `[plugin]` literal they showed trips the core's
  identity-stability dev warning on every re-render.
- **Checkbox drag toggled the start cell:** a press on a checkbox cell dragged across other rows
  selects the range and no longer toggles the cell where the drag started, also when the drag
  ends back on that cell.
- **Async import merge:** the import dialog waits for a Promise returned by `onImport`. It closes
  after the merge succeeds, and a rejection keeps it open with the retry message.
- **`updateCells` verdict with schema validation:** a rejected patch shows up in `skipped` with
  reason `invalid`, and every `patchIndex` points into the array passed to `updateCells`.
- **URL pagination with a late `total`:** an out-of-range `?page=` is clamped in the URL once
  `total` arrives, not only when it is known on mount.
- **`applyFromUrl()` and removed params:** a sort, filter, join, or search param that is gone
  from the URL clears its state on re-apply. On mount, a missing param keeps the initial state.
- **XLSX export:** `exportGrid` builds the table once per XLSX export instead of twice.
- **Presence `maxRects`:** a fractional or negative value still caps the painted rects.
- **Row insert and duplicate under sort or filter:** the active cell stays on its row, and the
  selection collapses onto it, instead of pointing at an unrelated row.
- **Stale sheet re-parse:** a slow sheet re-parse can no longer overwrite the preview of a
  newly chosen file (generation guard on file load and reset).
- **Global shortcut ownership on config change:** flipping the `undo`/`redo` flags (or passing a
  new inline config) no longer drops the grid's multi-grid focus ownership — the grid id is now
  minted once per mount, so the global binding stays live with focus already inside the grid.
- **Stale view-space presence warning:** the dev warning fires once per grid instead of once per
  page, and `insertRows`, `deleteRows`, and `duplicateRows` trigger it too.
- **`defineColumns` on TypeScript 5.x:** callback parameters such as `renderCell`'s `{ value,
  rowIndex }` are typed again instead of implicit `any` (a `strict` build failed). An unknown
  column key still fails to compile, as "Expected 2 arguments" naming the key.
- **Composable fill detection:** the built-in `detectSeries` accepts the `readonly string[]` a custom
  `detectSeries` callback receives, so a custom detector can fall back to it without a cast.
- **Visible pin shadow after install:** the `data-grid` item ships `--grid-pin-shadow` as `cssVars`
  for light and dark mode, and the grid falls back to a light-mode value when the variable is
  missing. Before, a fresh install rendered the pinned-column and pinned-row shadow invisible.
- **Reduced motion in lazy skeleton cells:** the per-cell loading shimmer of `data-grid-lazy` holes
  respects `prefers-reduced-motion`, like the whole-grid loading skeleton.
- **Vite type-check:** the core grid declares the `process` global it reads in its own file, so
  `tsc -b` passes in a Vite project whose `tsconfig.app.json` lacks `@types/node`.
- **Demo npm dependencies:** `data-grid-context-menu-slots-demo` declares `lucide-react` and
  `data-grid-validation-demo` declares `sonner`, so a fresh install gets both packages.
- **Registry npm dependencies:** `data-grid`, `data-grid-toolbar`, `data-grid-sort-list`,
  `data-grid-context-menu`, and `data-grid-pagination` declare `lucide-react`, so a fresh install
  gets the icon package the components import.
- **Inline fill callbacks:** `useDataGridFill`'s `onFill` and `detectSeries` may be inline
  functions; a new identity no longer re-creates the fill handlers on every render.

- The empty-state row no longer renders a hardcoded "No data" literal that i18n consumers couldn't
  translate.

- **Number-format guard (`data-grid-io`):** an xlsx cell whose number format is longer than 255
  characters, has a fraction denominator of four or more placeholders (`# ?/????`), or makes
  hucre throw imports as its General text (the raw value) instead of its formatted text. hucre's
  format scan grew quadratically (about 5 s per cell at 100,000 characters) and its denominator
  search cost about a second per cell at nine placeholders. A format that throws no longer
  rejects the whole import.

- **Legacy xls bound (`data-grid-io`):** an `.xls` workbook is rejected with `errorTooManyCells` when
  its sheets together span more than `maxCells`, or when it holds more than half of `maxCells` plus
  100,000 records. The reader pads every sheet to a full rectangle and builds one object per record, and
  sheets can share one worksheet substream, so a 3 KB file with 50 such sheets peaked near 2.9 GB and
  a 50 MB file of empty records near 2.8 GB. The check reads the workbook's records in time linear in
  the file size before the reader runs, follows the OLE2 container the way the reader does, and
  rejects a workbook whose structure it cannot follow. A single sheet at the default limits peaks
  near 0.2 GB.

- **Part-size error (`data-grid-io`):** an xlsx part over the per-part cap (a worksheet or the shared
  strings, a ZIP64 marker included) is rejected with the new `labels.io.errorPartTooLarge` instead of
  `errorFileTooLarge`. The message says that a part of the file is too large to read safely and that
  the import limit can be raised. `ImportErrorKey` gains `"errorPartTooLarge"`, `parseImportFile`
  throws the error code `part-too-large`, and `labels.io` gains the key.
  `errorFileTooLarge` stays for a file over `maxFileBytes`.
- **A duplicate row id resolves to its first row (`data-grid`):** the row index map keeps the first row for an id that appears twice, so lookups by id no longer land on the last duplicate.
- **Clipboard parsing stops at the paste cell cap (`data-grid`):** the text parse ends once the cap is passed, and an HTML payload too large for the cap skips the DOM parse and falls back to the text, instead of building the whole grid before truncating.
- **Plugins re-resolve after a claim (`data-grid`):** when the resolved plugin list differs from the store state after a claim, the store takes the new list.
- **Links open only on a plain modifier-click:** a `url` cell opens its link only while the modifier is still held at click time, and a Ctrl+drag that starts on a link no longer opens it.
- **The keyboard-opened column menu behaves at the edges:** it scrolls the active column into view first, returns focus to the grid only when the keyboard opened it, and leaves focus on another control that you click while it closes.
- **Unchecking a row clears it from the cell range:** the range no longer shows the row as checked, and when the uncheck splits a range, the anchor's piece stays primary.
- **A cancelled pointer ends a drag without applying it:** `pointercancel` now cancels a column reorder and a fill drag, and ends a column resize without firing `onColumnLayoutChange`.

## 0.1.0

Initial build-out. Highlights, in rough chronological order:

- **Core engine** (`data-grid`): range selection (anchor + rectangular range, ctrl-click
  multi-range, row/column channels), full keyboard navigation and extension, Excel-style clipboard
  (TSV + HTML table, quoted/multiline cells), fill handle with series inference (arithmetic runs,
  zero-padded numbers, prefix+number sequences), built-in cell types (text, number, checkbox,
  select, date), typed `defineColumns<TData>()`.
- **Virtualization & scroll performance**: windowed row + column rendering, `isScrolling`-gated
  synchronous commits, velocity-aware overscan — smooth at 100k rows, verified with an FPS-probe
  regression harness.
- **Pinned rows**: `pinnedTopRows` / `pinnedBottomRows` sticky bands, pixel-aligned with pinned
  columns and column resize.
- **Controlled/uncontrolled**: sort, filter, and search all work uncontrolled by default, or fully
  controlled via matching value + `on*Change` props; a programmatic styling API alongside the
  CSS-token theming surface.
- **Add-ons** (each a separate registry item, depending only on `@gridcn/data-grid`):
  - `data-grid-history` — undo/redo.
  - `data-grid-toolbar` — search, filter, column visibility.
  - `data-grid-context-menu` — cell/header/row context menus.
  - `data-grid-keybindings` — keyboard-shortcuts reference dialog.
  - `data-grid-io` — CSV/XLSX import and export.
  - `data-grid-url-state` — sort/filter/search state synced to the URL via `nuqs`.
- **Registry distribution**: namespaced `@gridcn` registry, `npx shadcn build` + import-rewrite
  postbuild, cross-item `registryDependencies`, fresh-project install smoke tests (Next.js + Vite,
  including non-default import aliases).
- **Docs site**: Fumadocs-based site with a live hero demo and a feature page + live
  `<ComponentPreview>` per feature area, plus an auto-generated API reference.
- **i18n**: every user-facing string across core and add-ons routed through one typed `labels`
  object with English defaults and deep-merge overrides.
