---
name: gridcn-data-source
description: "gridcn data sources: pick plain data, server pages, scroll loading, or streaming, and wire it. Use when connecting a grid to a backend or to a dataset too large for one payload, or when sort, filter, or search must run on the server. Triggers: server-side filtering or sorting, `filterMode`, `sortMode`, `fetchFilterValues`, nested filter groups sent to an API, async gates with a server check."
metadata:
  gridcn-version: "2.5.0"
---

Pick exactly one loading strategy for the dataset, then make every sort/filter/search path see the full dataset, not just what happened to load.

Scope: where rows come from and where sort, filter, and search run. Wiring other add-ons → `gridcn-addons`.

## 1. Pick the strategy

Answer in order, stop at the first match:

1. The whole dataset fits in one payload? Pass plain `data` to `DataGridProvider`/`DataGrid`. No add-on.
2. The user needs bookmarkable, bounded pages (page 2 in the URL, a fixed page size)? Use `useDataGridServerRows` in pages mode (`data-grid-server`). Use `data-grid-pagination` alone for client pages or your own fetch.
3. Otherwise (one continuous result, too large to fetch up front, scrolled without pages): use `data-grid-server` in scroll mode (`useDataGridServerRows({ mode: "scroll" })`).

Live value ticks (prices, statuses) are a separate question: streaming (`updateCells`/`updateRows`) layers on top of whichever base the tree picked. It never replaces it.

Record which strategy was picked and why (one sentence) before writing code — this is the completion record step 5 checks for.

**Do not combine scroll loading and pagination.** https://gridcn.vercel.app/docs/scroll-mode/load-rows-while-scrolling.md states that scroll mode and pagination on one grid are not supported; for numbered pages it points to https://gridcn.vercel.app/docs/server-pagination/load-rows-page.md. If both a continuous-scroll feel and bookmarkable pages seem needed, pagination is the one to keep — it's the one that gives pages.

## 2. Wire the chosen strategy

- Plain data: pass `data`/`onDataChange` as usual. No further steps here.
- `data-grid-server` in pages mode: `useDataGridServerRows({ fetchRows })`, where `fetchRows({ spec, page, pageSize, start, end, signal })` resolves `{ rows, totalRowCount }` or `{ rows, hasMore }`.
  - The hook owns the spec, the page, and the page size unless you control them with `spec`/`onSpecChange`, `page`/`onPageChange`, or `pageSize`/`onPageSizeChange`. A `useDataGridUrlPagination()` result spreads in.
  - Put your `onDataChange` in its options. Add `getRowId` unless the row type has a required string or number `id` field that holds the row id.
  - Spread `server.gridProps` onto `DataGrid` and `server.pager` onto `DataGridPaginationBar`.
  - The hook aborts stale requests, goes to page 1 on a spec change, and keeps the last rows on error. It returns `status`, `loading`, `error`, `retry()`, and `refresh()`.
  - It sets `headerClickBehavior="sort"`. Override it after the spread. `DataGridRoot` shows the error state (`error`, `onRetry`, `errorState`).
  - `prefetchNextPage: true` loads the next page ahead of the click.
  - `initialAnswer` (`{ rows, totalRowCount }` for the first page) shows the first page without a request, so the server HTML holds the rows.
- `data-grid-server` in scroll mode: `useDataGridServerRows({ mode: "scroll", fetchRows })`, where `fetchRows({ spec, start, end, signal })` resolves `{ rows, totalRowCount }`.
  - The first request is block 0 (`[0, blockSize)`). The hook fetches `blockSize` blocks (default 50) around the rendered rows.
  - Spread `server.gridProps`. It carries `onRenderedRowsChange`, the error bar, and Retry.
  - The hook also returns `unloadedCount`, `getLoadedRanges()`, and `evict(range)`. `retry()` repeats failed blocks only. `refresh()` refetches the rendered blocks in place.
  - The grid warns in development when a client sort or filter changes over unloaded rows.

  | Scroll option | Default | Effect |
  | --- | --- | --- |
  | `loadDelayMs` | `100` | A block starts after it stays in view this long. `0` starts at once. |
  | `maxConcurrentFetches` | `3` | The most requests that run at once. |
  | `overscan` | `30` | Rows fetched beyond the rendered rows on each side. A request aborts when its block leaves the rendered rows by more than `overscan` plus one block. |
  | `maxLoadedRows` | `10,000` | Unloads the least recently viewed blocks. `Infinity` keeps every row. Rows with an open edit, a pending save, or an unsaved change stay. |
  | `revalidateIntervalMs` | off | Refreshes on a timer, in both modes. At least `1000`. |
- Scroll mode with a next cursor and no row count (keyset, "has more"): `useDataGridServerRows({ mode: "scroll", fetchRows: ({ cursor, start, end, signal }) => ... })` resolves `{ rows, nextCursor }` (or `{ rows, hasMore }` without a cursor); `nextCursor: null` ends the source, and a spec change restarts it by itself. Send `end - start` as the page size: rows past it are dropped and the next cursor skips them. The first answer picks the fetch order; `source: "random"` or `source: "sequential"` fixes it.
- Server on Drizzle, Kysely, Prisma, or Supabase: install `data-grid-server-query-drizzle` (or `-kysely`, `-prisma`, `-supabase`), build the column map (`columnsFromDrizzleTable` with a required `pick`, `definePrismaColumnMap`, or `defineColumnMap`), and answer the route with `handleGridRequest(req, query.fetchRows)`. It replaces a hand-written translation: it escapes LIKE, binds every value, applies `rowScope`, and caps the request. Send `describeFilterOperators(columns)` to the client and merge it with `withColumnMap`. Docs: https://gridcn.vercel.app/docs/data-modes/query-layer.md
- Server spec on your endpoint (any other backend): parse the request body with `parseServerSpec(body, { columns, limits })` from `data-grid-server`; it throws `ServerSpecError` for a spec it refuses. Never trust the spec unparsed. The defaults (64 sorts, 500 characters) accept what URL state and saved views restore; `limits` lowers or raises them.
- Placeholder rows: in scroll mode an unloaded row has a placeholder id; test it with `isPlaceholderRowId(id)` from `data-grid`, never by prefix. Install per https://gridcn.vercel.app/docs/scroll-mode/load-without-row-count.md.
- `data-grid-pagination`: install per https://gridcn.vercel.app/docs/server-pagination/load-rows-page.md. Decide client mode (`<DataGridProvider defaultPageSize={25}>` plus `<DataGridPaginationBar />` inside it; the grid keeps all rows and pages the view) vs. server mode (`useDataGridServerPager({ page, pageSize, totalRowCount, onPageChange })` fully controlled, you fetch; pass `totalRowCount: null` with `hasMore` when the server sends no count).
- Streaming on top of either: wire `useDataGridActions().updateCells`/`updateRows` per https://gridcn.vercel.app/docs/rows-live-data/stream-updates.md. Skip this step if nothing needs live value pushes. On a server grid, a push into a sort, filter, or search column marks the row `data-row-stale`; see `references/server-mode.md` for `reshapeDelayMs` and `reshape()`.

A complete pages-mode grid, with the request your endpoint receives:

```tsx
import { DataGrid, defineColumns } from "@/components/data-grid/data-grid";
import { DataGridPaginationBar } from "@/components/data-grid-pagination/data-grid-pagination";
import { useDataGridServerRows } from "@/components/data-grid-server/data-grid-server";

type Order = { id: string; customer: string; total: number };

const columns = defineColumns<Order>()([
  { id: "customer", header: "Customer", accessorKey: "customer" },
  { id: "total", header: "Total", accessorKey: "total", type: "number" },
]);

function OrdersGrid() {
  const server = useDataGridServerRows<Order>({
    fetchRows: async ({ spec, page, pageSize, signal }) => {
      const response = await fetch("/api/orders", { method: "POST", body: JSON.stringify({ spec, page, pageSize }), signal });
      const answer = (await response.json()) as { rows: Order[]; total: number };
      return { rows: answer.rows, totalRowCount: answer.total };
    },
  });

  return (
    <>
      <DataGrid {...server.gridProps} columns={columns} className="h-96" />
      <DataGridPaginationBar {...server.pager} />
    </>
  );
}
```

Completion for this step: the grid renders and the chosen hook's `gridProps`/`pager` are spread onto the provider/root exactly as the relevant doc's usage example shows.

## 3. Put sort/filter/search on the server if the grid scrolls or pages

A scroll grid or a server-paged grid without `totalRowCount` has an uncontrolled sort/filter/search that only ever sees the rows currently loaded (the sparse array's loaded ranges, or the one page in `data`; a `DataGridProvider` with `pageSize` holds every row and sorts them all) — never a warning, never an error, just a wrong-looking result over part of the dataset. `searchText` is the same: a client search hides the loaded rows without a match unless `searchMode="highlight"`, and never sees the unloaded ones.

Decide per gesture, for the chosen strategy:

- **Full dataset must be searchable/sortable/filterable** → move that gesture server-side: hold the spec in your own state, send it to your fetch call, set `sortMode="server"` plus `onSortStateChange` and `filterMode="server"` plus `onFilterStateChange`, in scroll and paged server mode alike. A header click sorts by default and reaches `onSortStateChange`. Full wiring, including the exact controlled-prop rules and reset-on-spec-change requirement, is in `references/server-mode.md` — read it before writing this code.
- **Page-local or range-local result is acceptable and disclosed to the user** → leave it uncontrolled, but say so in the completion record (step 5) rather than leaving it undecided.
- Checked rows are controlled by id: `checkedRowIds` with `onCheckedRowIdsChange` (seed with `defaultCheckedRowIds`). The ids survive a filter, a sort, and a page change, so keep them in your own state and send them with a bulk server call.

`useDataGridServerRows` sets both server modes and owns the spec, so its grids take this path by default. A hand-wired grid with a sparse `data` array gets a one-time development warning from the core when a client sort or filter changes over unloaded rows; it does not block the gesture or fix production behavior.

## 4. Handle the gotchas for the chosen strategy

Applies to scroll mode:

- `useDataGridServerRows` sends `spec` to `fetchRows` and starts the blocks over when its content changes; the hook owns it unless you pass `spec` and `onSpecChange`. `retry()` repeats the failed blocks; `onError` gets a `load-failed` event with `retry` and no range. `refresh()` refetches the rendered blocks in place.
- `DataGridUrlState` (from `data-grid-url-state`) mounts on a scroll grid through a controlled `spec`/`onSpecChange` pair, or with both `sortMode="server"` and `filterMode="server"`. Fetch the rows for the restored spec.
- Every answer carries `totalRowCount` for a counted source; a changed count starts the blocks over.
- With `sortMode="server"` the header indicator, `aria-sort`, and `DataGridSortList` track the spec and the grid never reorders `data`; a controlled-empty `sortState` is the old workaround and blanks them.

Applies to `data-grid-pagination`:

- With your own fetch state, a sort, filter, or search change must call `onPageChange(1)` yourself. A `DataGridProvider` with `pageSize` and `useDataGridServerRows` reset the page by themselves.
- Server mode: guard against stale responses (a slower page-2 fetch resolving after a faster page-3 one must not overwrite page-3's rows) and expect the hook to call your `onPageChange` once with the clamped page when a shrunk `totalRowCount` leaves `page` out of range (it never sets your state itself).
- Checked rows, the cell range, and the active cell follow row ids only while the rows stay in `data`; without `totalRowCount`, a page change drops those whose rows leave. Key the provider by page or clear the selection in `onPageChange` to clear everything.
- With server pages, `data` holds one page, so `onDataChange` acts on that page only. A `DataGridProvider` with `pageSize` keeps all of `data`.
- `useDataGridUrlPagination` spreads into `DataGridProvider`, `useDataGridServerPager`, or `useDataGridServerRows`.

Applies to streaming on top of either:

- A server-paged grid skips `updateCells`/`updateRows` patches addressed to rows not on the current page: no error, only an `unknown-row` skip reason in the batch verdict. Either apply the feed to the full dataset/fetched page before it reaches `data`, or accept that only on-page rows update live. A `DataGridProvider` with `pageSize` holds every row, so its patches reach rows on every page.
- A scroll grid also reports `unknown-row` in the batch verdict (`actions.updateCells(...)` return value) for a patch to a row that is not loaded, and `hole` for a patch addressed by the placeholder id of an unloaded row — check the verdict if silent loss there matters.

## 5. Done when

- The picked strategy (plus streaming, if used) is written down with its one-sentence reason, and scroll loading and pagination are not both mounted on the same grid.
- Every sort/filter/search path either runs server-side against the full dataset (spec sent to the fetch, `sortMode="server"` and `filterMode="server"` per `references/server-mode.md`) or is a deliberate, disclosed page/range-local result — never an accidental partial one.
- Pagination's stale-response race, `onPageChange(1)` on filter/search change, and row-id-based edit merge are all handled if pagination is in play; the hook's spec handling covers scroll loading.

## Reference

- `references/server-mode.md` — server-mode wiring for scroll loading and pagination, side by side, and how to send a filter tree to an API.
- Full docs: `https://gridcn.vercel.app/docs/scroll-mode/load-rows-while-scrolling.md`, `/docs/data-modes/fetch-cache.md`, `/docs/server-pagination/load-rows-page.md`, `/docs/rows-live-data/stream-updates.md`, `/docs/events-state/event-shapes.md`.

## Do not

- Do not mount scroll mode and `data-grid-pagination` on one grid.
- Do not sort a scroll grid on the client. `useDataGridServerRows` sets `sortMode="server"` and sends the spec to `fetchRows`.
- Do not guess the row count when the server has none. Use `useDataGridServerRows({ mode: "scroll" })` with `nextCursor` or `hasMore`, or `hasMore` (pagination). Return the count as `totalRowCount` from `fetchRows`; do not hard-code it.
- Do not build your own spinner for block fetches. `server.rootProps` carries `loading`, `error`, and `onRetry` for `DataGridRoot`.
- Do not rely on the quick-search box to search server-side. It only highlights rows already in `data`. Send `searchText` to your fetch.

## Grouped server rows

- Put `groupBy` in `defaultSpec` (or `spec`) of `useDataGridServerRows`, scroll or pages mode. Each `aggregate` column adds a reducer to `spec.aggregates`. A request then carries `groupPath` (`[{ columnId, key }]`, `[]` is the top level) and `childKind`: `"groups"` while the path is shorter than `groupBy`, else `"rows"`.
- A spec carries `filterJoin: "or"` when the top-level filters join with or; absent means `"and"`. `parseServerSpec` checks it. Evaluate `rowScope AND (filters joined by filterJoin)`. A group with `not: true` matches the rows its children do not match; a NULL cell fails a condition, so the negated group keeps that row (SQL: `(<group>) IS NOT TRUE`).
- Each refusal of `parseImportRows` is `{ rowIndex, columnId, code, message }`. `message` is English. Map `code` (a key of `IMPORT_REFUSAL_MESSAGES`, such as `"not-a-number"` or `"required"`) to your own language in the import check route.
- Answer `"groups"` with `{ groups: [{ key, childCount, totalRowCount, aggregates? }], groupCount, totalRowCount }` (`totalRowCount` at the top level only). `key` is the stored value, `null` and `""` are one empty group, last. Answer `"rows"` with `{ rows, totalRowCount }`. Filter before grouping; a sort on a group column orders the groups.
- On the server read the request with `parseServerSpec` and `parseGroupPath(body, spec)`; limits are 4 levels, 1,024-character keys, 32 aggregates. Pass every key to the query as a parameter. List groupable columns with `groupable` and `aggregatable` in `ServerSpecColumnRules`.
- The grid throws on an answer without `groups`, a repeated key (`1` and `"1"` repeat), a bad count, or a top level without `totalRowCount`.
- With the query layer, `fetchRows` answers group requests itself (Drizzle, Kysely, Prisma, and Supabase with `rpc`) and resolves `RowsAnswer | GroupsAnswer`; narrow with `"groups" in answer` when you call it directly.
- Pages mode: the top level is one page of groups (`pager.unit` is `"groups"`). `initialAnswer` may be the groups answer. While the server lays out groups, insert, duplicate, delete, and move report `server-groups`.
- Known limits: a save refreshes the whole open list; a swap between grouped and ungrouped ends an open edit; group queries are not performance measured.

## Selection over a server result

- A grid whose `data` is a page or a loaded window needs `totalRowCount={total}` (or `null` when unknown); `totalRowCount` makes `checkedRowsLifetime` default to `"across-filters"` (an explicit value wins), which keeps and acts on the checks. It makes checks survive page changes, evictions, and server sort or filter changes, by row id.
- "Select all N matching": `actions.selectAllMatching()`. Read the selection with `useDataGridSelectedRows()`: `{ mode: "ids", ids }` or `{ mode: "allMatching", excludedIds, count }`. Send it with the request spec (sort, filter, search) to your own endpoint.
- While `allMatching` is on, the Delete rows, Duplicate row, and Move rows shortcuts do nothing, because the grid does not hold the checked rows.

## Saving and refusals

- Send changes to the server from `onSave(change)`, not from `onDataChange`. `onDataChange` keeps your state in step and returns nothing; the revert of a refusal reaches it with `source: "rollback"` exactly once.
- On a `useDataGridServerRows` grid, pass `onSave` to the hook, not to `DataGrid`. `refreshAfterSave` (default `"settled"`: one `refresh()` when at least one save has settled and no save is in flight, or 10 seconds after the first save started if one is still in flight; also `"each"`, `false`, or a function of the save report) replaces a hand-rolled refresh. A sequential source skips it while the rendered rows plus `overscan` end beyond 10 blocks; call `server.refresh()` there.
- Return a promise from `onSave`: resolve with nothing to accept, with `{ rejected: [{ rowId, columnId?, message?, current? }] }` to refuse rows or cells (`current` is the row as the server holds it now), or reject to refuse the whole change. The grid marks rows `saving` (`data-save-status`), reverts only the refused entries, and calls `onSaveRejected({ change, rejected })` for the toast.
- `onSave` never receives `source: "rollback"` or `source: "stream"`. Undo and redo (`"history"`) reach it.
- Resolve a refused save with `resolveSaveConflict({ rowId, mine, theirs, change, message, signal })`. It runs for a refused row that has `current`. Return `"theirs"` (the default), `"mine"`, or `{ row }` (a merged row with the same id). `"mine"` and `{ row }` commit one `source: "merge"` change that reaches `onSave`. An async resolver keeps the row `saving`.
- Swap a client id for the server's id with `actions.replaceRowId(oldId, row)` after `onSave` creates the row. It fires one `source: "id-swap"` change that `onSave` does not receive. Only a row in `data` can swap. `actions.replaceRowIds([{ oldId, row }])` swaps several rows in that one change.
- Gates that call your server (`processPaste`, `validateRow`, `onBeforeEditStart`, `createRow`, `duplicateRow`, `onBeforeDeleteRows`) receive an `AbortSignal` as the last argument. Pass it to `fetch`. `useDataGridGatePending()` reports the pending gates. `gateTimeoutMs` on the provider (one number, or one per gate name; off by default) aborts a gate that never settles, and `onGateAborted({ gate, reason })` reports it.
- The Delete rows key and menu item are off until you set `enableRowDelete`. Set it only when `onSave` handles `delete` operations.
- Row actions (`insertRowsAt`, `duplicateRows`, `duplicateRowsAt`, `deleteRows`, `deleteRowsAt`, `moveRows`, `moveRowsAt`, `moveRowsBy`) return a `RowActionResult`: `{ ok: true }` or `{ ok: false, reason }`, for example `"unloaded-rows"`, `"gate-declined"`, or `"readOnly"`.
- `onRowActionSkipped({ action, reason })` on the provider sees every skip of a call. It sees the skip of a matching shortcut when the grid is read-only, a factory is missing, or hidden or all-matching rows are checked.
- Otherwise a shortcut calls the action. Insert row with no active cell reports nothing. Duplicate row and Delete rows with no selection and no active cell report nothing.
- A disabled menu item fires nothing.
- Export, print, and totals of a `DataGridProvider` with `pageSize` cover every page; pass `scope: "page"` to `exportGrid`, `printGrid`, or `aggregateRow` for the current page only. Copy, paste, fill, and Delete act on the shown page: a column copy holds its rows only, and a paste stops at its last row.
- An undo or redo over rows that are not loaded or gone applies nothing and calls the `onSkip` option of `useDataGridHistory`. An undo that `onSave` refuses returns to the undo stack.

## Selection UI and text inputs

- Ctrl+A is a range action and never checks rows: it unchecks every row, the remembered ones too, and ends "all matching". The header checkbox reads the checked rows only, except on a scroll grid with unloaded rows, where it selects all matching. With `totalRowCount` and `checkedRowsLifetime="across-filters"`, `DataGridStatusBar` shows the banner "Select all N matching" once every row of the page is checked; do not build your own button.
- `inputDebounceMs` on the provider (default 200, `0` = each keystroke) sets the wait of the toolbar search, filter value inputs, set-filter search, find & replace, and the lookup editor. For your own debounced text input use `useDebouncedInput` from the `use-debounce` item (commits on blur, Enter, and unmount; waits for an IME composition).
- To wait for typing to pause in `useDataGridServerRows`, wait inside `fetchRows`: `await delay(300, signal)`.
