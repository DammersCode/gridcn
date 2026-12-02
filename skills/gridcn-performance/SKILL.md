---
name: gridcn-performance
description: "gridcn performance audit: finds and fixes what makes a gridcn grid slow. Use when a grid janks on scroll, typing, or edits, or when writing or reviewing code that passes props, callbacks, or data into DataGridProvider or DataGridRoot."
metadata:
  gridcn-version: "2.1.0"
---

Almost every gridcn slowdown traces to one cause: an unstable value defeats row or cell memoization grid-wide (`columns`, controlled `data`, render props such as `renderMarker`, and plugin `Overlay` and `Mount`; `getRowClassName`, `getCellClassName`, and `getRowId` can be inline), or the grid lacks a bounded height so virtualization never activates. Both fail silently in production — dev-mode console warnings are the only signal. Work the whole checklist top to bottom, cheapest check first; fix every hit, then remeasure.

Scope: render and scroll cost of an existing grid. Building a cell type → `gridcn-custom-cell-type`; choosing a data source → `gridcn-data-source`.

## 0. Measure first

Before changing anything, capture a baseline so the fix is verifiable:

1. Open the browser console in a dev build (`NODE_ENV !== "production"`) and reproduce the slow interaction (scroll, type, edit). Note every `[data-grid`-prefixed warning (`[data-grid]` or `[data-grid-<add-on>]`), including the `the grid viewport shows more than...` warning, verbatim.
2. Open React DevTools Profiler, record the same interaction, and note which row/cell components re-render on a single scroll tick or keystroke. A one-row scroll step should re-render about two rows of cells (the entering row plus one row of slack) — anything more is the symptom this checklist explains.

Without a browser, skip the recording: for each fix, name the checklist symptom (warning text) it removes.

Done when: you have a warning list (possibly empty) and a profiler recording to compare against after the fix, or the no-browser list.

## 1. Bounded height (cheapest check)

Grep the grid's JSX for the element carrying `className`/`style` on `DataGridRoot` or `DataGrid`. If it has no bounded height (no fixed height, no `h-full` inside a sized parent), the viewport's `clientHeight` covers the whole dataset and virtualization cannot activate — the grid renders up to 200 rows and stops there.

- Symptom in console: `[data-grid] the grid viewport shows more than {N} rows at once — its height is probably unbounded, which disables virtualization.`
- Fix: give the grid, or a sized parent, an explicit height, e.g. `className="h-150"` or `h-full` inside a container with its own bounded height.

## 2. Unstable `columns`

Grep for where `columns` is built. If it is a literal (`[...]` or `defineColumns(...)`) written inline in a component's render body (not module scope, not memoized), every render gives the grid a new array identity and every row re-renders.

- Symptom: `[data-grid] columns array identity changed since the last render; pass a stable reference (e.g. useMemo) or every row re-renders`
- Fix: move `columns` to module scope, or wrap in `useMemo` with a dependency list that only changes when the schema actually changes.

```tsx
import { DataGrid, defineColumns } from "@/components/data-grid/data-grid";

type Row = { id: string; name: string };

// Slow: a new array on every render
function SlowGrid({ rows }: { rows: Row[] }) {
  const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name" }]);
  return <DataGrid data={rows} columns={columns} onDataChange={() => {}} />;
}

// Fast: one array for the life of the module
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name" }]);

function FastGrid({ rows }: { rows: Row[] }) {
  return <DataGrid data={rows} columns={columns} onDataChange={() => {}} />;
}
```

## 3. Unstable `data`

Grep the `data`/`onDataChange` (controlled mode) call sites. If `data` is rebuilt from scratch every render (e.g. `.map()` over another source with no memoization) even though no row actually changed, row memoization is defeated grid-wide — check this even if the row count did not change.

- Symptom: `[data-grid] data array identity changed with no row changes; pass a stable reference (rebuilding it every render defeats row memoization)`
- Fix: keep row references stable across renders that don't touch them; update immutably (swap only the changed row's reference), don't rebuild the whole array. This warning does not fire in uncontrolled mode (no `data` prop) — the store's own array legitimately gets a new reference on every mutation there.
- In controlled mode, store the array `onDataChange` hands over unchanged: `onDataChange={(next) => setData(next as Row[])}`. A copy (`[...next]`), `map`, or `filter` defeats the store's echo check, so every edit or `updateCells` tick rebuilds the row-id map and the view index.

## 4. Unstable plugin members in `plugins`

The grid compares the `plugins` array entry-wise — same length, same `name`, every member identity-equal — so an inline `plugins={[fill.plugin]}` is harmless while the `plugin` objects are stable, which every first-party hook's result is. The trap is a plugin MEMBER that churns: a rebuilt `Overlay` or `Mount` component, or a fresh `onDataChange` closure. A changed member re-resolves the grid's plugin list and remounts the plugin components whose type changed, dropping their state.

- Symptoms:
  - `[data-grid] plugin "X"'s Overlay component identity changed; the overlay remounts and loses its state`
  - `[data-grid] plugin "X"'s Mount component identity changed; the mount remounts and loses its state`
- Fix: keep the add-on hook's `plugin` as-is (its members are stable). For a custom plugin, hoist `Overlay`/`Mount` to module scope or memoize them on the data they close over.

## 5. Custom `Cell`/`renderCell` allocating per render

Grep any custom cell type or `renderCell` for `new Intl.DateTimeFormat(...)`, `new Intl.NumberFormat(...)`, or any other object/array/closure literal constructed directly inside the render function. `Cell` renders once per visible cell on every window mount, and mounts happen continuously during scroll — an uncached formatter multiplies across every cell that crosses the viewport in a fling.

- Fix: hoist the formatter to module scope for a fixed configuration, or cache it in a `Map` keyed by a serialized options string (`` `${locale}|${JSON.stringify(format)}` ``), never by object identity — a column's `options` literal is commonly re-created every render, so an identity-keyed cache (`Map<object, ...>`) never hits.
- Also flag: any other allocation (object literal, array, closure) inside `Cell` beyond what's unavoidable — treat it like a `shouldComponentUpdate`-sensitive component.
- Also flag: a `Cell` that mounts a full UI control (a shadcn/base-ui root) for its look instead of rendering the visual on a plain element (a `span` with `role`/`aria-*`). The control's state machine, effects, and a11y DOM queries are paid per row per window commit; the built-in `checkbox` display control measured ~2x the scroll cost of a text column until it became a plain `span`.
- Also flag: per-cell work that grows with the dataset (a scan of `data`, a `find` or `filter` over rows, a sort). `Cell` runs for every visible cell on every scroll commit, so keep it O(1) per cell and precompute lookups outside the render path.
- Note: React Compiler does not fix this. It optimizes gridcn's own compiled components; it cannot memoize a fresh literal a consumer constructs inside their own `Cell`/`renderCell` function on every call.

## 6. High-rate live data replacing `data` wholesale

Grep for a feed/interval/subscription that calls `setData(wholeArrayRebuilt)` or the controlled `onDataChange` path on every tick, rather than patching. Full replacement re-triggers checks 3 and 5 on every tick and puts selection and open-editor state at risk.

- Fix: use `actions.updateCells(patches, { source: "stream" })` / `actions.updateRows(updates, { source: "stream" })` (writes by row id, doesn't move selection/active cell/open editor) instead of replacing `data`. Add `{ skipValidation: true }` only when the producer already validated the values, to keep a high-rate feed synchronous.
- At more than a few updates a second, buffer the patches and send one `updateCells` call per animation frame, not one call per message. With a sorted or filtered column set `reorder: "frame"` to place the rows once per frame, or keep the default `"defer"` and re-sort on demand (`viewStale`, `reconcileView()`). `{ flash: true }` marks the changed cells. Example: `data-grid-stream-rate-demo` (100k rows, 100 to 1,000 updates a second).
- Get `actions` one of two ways: `useDataGridActions()` in a child component inside `DataGridProvider`, or `const { store, actions } = useDataGridStoreProps({ ...sameProps })` with `<DataGridProvider store={store} {...sameProps}>` when code outside the provider needs the grid. A feed that needs current values reads `store.getState().data` from the second form; never assign a ref during render.
- Keep one data mode, chosen by who reads the rows:
  - No code outside the grid reads them: `defaultData` (uncontrolled). Edits, fill, and `updateCells` all land in the store.
  - App state must hold them: `data` plus `onDataChange` that stores `next` unchanged. Each tick re-renders the owning component, so keep that component small.
  - Code outside the provider reads them on demand (a Save button, a socket): `useDataGridStoreProps` with `defaultData`, and read `store.getState().data` at that moment.
  - Never `data` without `onDataChange`.

## 7. Grouped grids

- A client grid buckets every row on each rebuild, so group only a local array. Past a few ten thousand rows, group on the server (`useDataGridServerRows` with `groupBy`), where the grid holds one child list per open group.
- Pass `renderGroupLabel` and `aggregate` functions with a stable identity; an inline function rebuilds the group rows each render.
- `expanded` holds at most 10,000 open groups. Opening everything with `expandAll` on a large array renders every row.
- The grouped scroll and re-layout budgets, and the group queries of the query layer, have no performance measurement. Measure a grouped grid before you ship it.

## 8. Row heights and detail rows

- `getRowHeight` depends only on the row and its data index. A height that depends on a value outside the row needs `refreshRowHeights()` after that value changes. A new `getRowHeight` function whose result differs for a sampled row makes the grid read every row again, so keep its identity stable.
- Define `renderDetail`, `hasDetail`, and `detailHeight` outside the component, or memoize them. A new `renderDetail` function renders every open detail row again.
- Leave `enableScrollScaling` on (the default) for a grid whose rows need more than 15,000,000 px, such as 1,000,000 rows at 36 px. With `false`, the browser height limit cuts the rows past it.

## Done when

Zero `[data-grid`-prefixed warnings appear in the dev console while scrolling and editing, every checklist item above is either fixed or confirmed not applicable, and the React DevTools Profiler recording from step 2 of section 0 now shows at most about two rows of cells (the entering row plus one row of slack) re-rendering per scroll tick or keystroke.

## Docs

- `https://gridcn.vercel.app/docs/performance/performance-guidance.md` — identity-stability rules, scroll model.
- `https://gridcn.vercel.app/docs/performance/virtualization.md` — bounded-height requirement, virtualization model.
- `https://gridcn.vercel.app/docs/plugins/plugin-shape.md` — plugin identity rules (entry-wise list comparison, one plugin per grid).
- `https://gridcn.vercel.app/docs/recipes-custom-code/write-cell-type.md` — formatter caching, allocation-free `Cell`.
- `https://gridcn.vercel.app/docs/theme-style-language/variable-row-heights.md` — `getRowHeight` rules and `refreshRowHeights`.
- `https://gridcn.vercel.app/docs/rows-pages-menus/master-detail.md` — `renderDetail` and `detailHeight` identity.
- `https://gridcn.vercel.app/docs/rows-live-data/stream-updates.md` — `updateCells`/`updateRows`, `skipValidation`.

## Do not

- Do not wrap `columns`, `data`, or a render prop in a fresh literal per render.
- Do not copy, `map`, or `filter` the array that `onDataChange` hands over before storing it.
- Do not replace `data` wholesale on every live tick. Use `actions.updateCells` / `actions.updateRows`.
- Do not pass `data` without `onDataChange`.
- Do not give the grid an unbounded height.
