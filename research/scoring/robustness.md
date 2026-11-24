# Scoring loop, axis ROBUSTNESS AND EDGE CASES, round 1

Branch `feat/w6-tree-heights-detail` at `3a8974c6`, scored against `main...HEAD`. Features in scope: tree data (`getParentId`, `expanded`, a filter keeps ancestors, server children), variable row heights (`getRowHeight`), and master-detail (`renderDetail`, `hasDetail`, `detailHeight`, detail ids).

Method:
- Throwaway property and fuzz tests with a seeded PRNG (mulberry32). Each failure message holds the seed and the last actions.
- The tests live in `.crew/scratch/fuzz/` (not committed). They were copied into the test tree, run by explicit path with `--retry=0`, and removed afterwards. `git status --short` showed no source change after the cleanup.
- Browser runs held `R:/repos/danny/.review-browser-lock`.
- The rubric's Check line ran too: a grep of the added code for loops, recursion, and parsing without a limit (see Unbounded inputs).

## Rule

From the rubric: **score = 10 - 2 per defect class - 1 per unbounded input**, floored at 0.

- A defect class is one failure mode with one fix area. A class can touch two lines in one flow (D1). Several symptoms with one fix area count once.
- An unbounded input is an input that grows without a limit, or that hits a limit with no signal to the developer.
- Only behavior that is new on the branch counts. Pre-existing behavior is listed separately and does not change the score.
- A documented limit (in the docs or a spec) is not a defect.

## Measured results

| Area | Test | Result |
|---|---|---|
| Tree, pure | `buildTreeIndex` + `buildTreeView` against a naive oracle. 300 seeds, n = 1 to 2,000. Input: cycles, self parents, missing parents, 5% duplicate ids, `""`/`null`/`undefined` parents, numeric-looking ids, random sort, filter, and open set | pass. Parents match the oracle, depth is consistent, there are no duplicate rows and no orphan rows under a hidden ancestor, the count matches the oracle, and posInSet <= setSize |
| Tree, scale | 100k rows in chains of depth 300, a single 100k-deep chain, and a 100k-row cycle; sorted desc, all open | 112 ms, 92 ms, and 83 ms (index + view). No stack overflow. The 100k chain gets `level` 100,000 |
| Tree, store | Differential against a fresh store built from the same data, sorts, filters, and `expanded`. 120 seeds x 60 steps: sort, filter, toggle, expand all, delete, reparent, edit, `replaceRowId` | **75/120 seeds diverge**, and every failure ends in `replaceRowId` (D1). Without `replaceRowId`, 120/120 pass. That holds with `reorder: "immediate"`, and with the default reorder plus `reconcileView()` before each compare |
| Tree, ids | Duplicate id `a` twice; numeric `parentId` with string row ids | Duplicates: both rows show (view keys `a, b, a`). Numeric parent ids: the tree is silently flat, with no warning (note N1) |
| Heights, pure | `variableGeometry`, 300 seeds, count 0 to 400. Heights and detail px drawn from NaN, 0, -5, +/-Infinity, 1e12, `undefined`, `null`, `"40"`, 0.4, 0.6, 1.5, 40.5, 2^53, -0 | pass. All values are finite, and `offsetOf(i+1) = offsetOf(i) + heightOf(i)`. `indexAt` maps the top, middle, and last px of every row back to the row. `indexAt` of NaN, -1, +/-Infinity, `total`, and 1e300 stays in `[0, count-1]` |
| Heights, store | Every bad `getRowHeight` value at 0, 1, and 6 rows; an 80-seed differential (write, sort, filter, delete, insert, refresh) | pass |
| Heights, cap | `variableGeometry` with 1,500 rows x 10,000 px = 15,000,000 px, and with 1,501 rows | Both geometries are correct (`indexAt` of 15,005,000 = 1,500). The probe called the pure function, which never warns. The warning past the cap (`row-heights.ts:116`, strictly above the cap) was checked by reading the code |
| Heights, scale | 1M-row prefix with a detail row every 1,000 rows | 17.9 ms |
| Heights, throwing | `getRowHeight` throws for one row | It throws out of store creation and out of `_syncProps` (D3). After the function stops throwing, the store recovers (total 300 px, as expected) |
| Detail, store | Differential, 150 seeds x 50 steps with bursts of 5: toggle (also of unknown ids), `setDetailExpanded`, sort, filter, group, delete, insert, write, `replaceRowId`, and new `hasDetail`/`detailHeight` + refresh | 0 mismatches. A group row never has a detail row, and `detailOf > 0` exactly when the row is open and `hasDetail` holds |
| Detail, controlled | Differential, 150 seeds x 50 steps. Controlled `data` replaced (a subset, reversed, new ids, new objects); `renderDetail` on and off through `_syncConfig`; toggle, sort, group, `setDetailExpanded` | 0 mismatches |
| Detail, `hasDetail` change | 200 open rows; a new `hasDetail` turns one row false, without `refreshRowHeights` | **168/200 rows keep their detail row** (D2). In the browser the panel stays, and its `close()` does nothing |
| Detail, throwing | `hasDetail` / `detailHeight` throws for one row | `toggleDetail`, open-all, and the render path `_detailAt` throw. Creating the store with the row open throws (D3). A good function recovers, also after an id swap (`r1` to `r1x`) followed by a throwing `hasDetail` |
| Detail, ids | 10,000 open ids whose rows were then deleted | All 10,000 stale ids are kept. A new `toggleDetail` on a live row does nothing and logs no warning (U1) |
| Detail, focus request | A request for a row that never mounts, then a newer one | One entry per store, overwritten by the newer request and consumed once. No leak |
| Detail, focus | Browser. Focus in the panel (on its Close button or its input), then one event per mount: 22 cases | Escape and Ctrl+Enter move focus to the row's cell. A sort keeps the focused panel mounted, and so does a data replace with the same ids. **Focus is left on `body` by the content's own `close()` (Space or click), a row delete, a controlled data drop, a filter that hides the row, a collapse of its tree parent, removing `renderDetail`, and grouping** (D5) |
| Server tree | `layoutTreeView`, 400 seeds. Answers with cycles, a row under two parents, self children, and unlanded holes | No duplicate ids, every parent is above its child at level - 1, and posInSet <= setSize. **In 94/400 seeds `aria-setsize` is larger than the number of siblings shown** (D4) |
| Combined, browser | Chromium. 300 rows, tree or `groupBy`, `getRowHeight`, `hasDetail`, `detailHeight`, `renderDetail` with an input, top and bottom pinned rows. 3 seeds x 2 modes x 500 random keys: arrows, Home/End, PageUp/Down, Ctrl+Home/End, Ctrl+Enter, Enter, Escape, Space, F2, Shift+arrow, typing, Delete, Ctrl+Z, Tab | 3,000 keys: 0 invalid or NaN active cells, 0 non-finite totals, 0 duplicate rows, 0 page errors. Focus never fell to `body` from inside the grid on a key other than Tab. The check skipped steps that started with focus outside the grid, so the panel cases above were probed one by one |
| `renderDetail` throws | Open the detail row of the throwing row | The whole grid unmounts (no error boundary). A throwing `renderCell` does the same, on `main` too (P3) |

## Defects

### D1. Tree: the view and `expanded` go stale after an id swap of a parent (medium)

Repro (seed 3 of the store differential; minimal form): rows `p` (root), `c` (parent `"p"`), and `q`. Open `p` and call `replaceRowId("p", { ...p, id: "px" })`.

- The live view is `px:1, c:2, q:1`, so `c` still shows under `px`. A fresh store with the same data and state shows `px:1, c:1, q:1`, because `c` names the parent `"p"` and no row has that id any more.
- `reconcileView()` does not fix it. The next sort or filter does, and then `c` jumps to the root.
- `expanded` keeps `"p"`. The same swap renames the detail ids to `"px"`.
- The correct flow also loses the open state. `replaceRowIds` with the parent and with the child re-parented to `"px"` shows the right tree at once, but the next sort closes `px`, because `expanded` still names `"p"`.
- The master-detail spec (`research/master-detail-spec.md:125-127`) says detail ids persist "like the tree's `expanded` ids" and that "an id swap carries the id to the new one". The tree does neither.

Cause:
- `store/create-store.ts:703`: `renameRowKeys` renames the validation and detail ids, not `expanded`.
- `store/data-write.ts:245`: `reconcileAfterWrite` treats a write as a tree move only when a written row's own parent changes (`movesTreeCells`). An id swap changes which rows point to the swapped row, so the tree view is never rebuilt.

### D2. Detail: a new `hasDetail` that drops an open row is missed, and the panel cannot be closed (medium)

Repro (browser): 200 rows, all open (`defaultDetailExpanded={{ mode: "expanded", ids: [] }}`). Rerender with `hasDetail={(r) => r.id !== "m1"}`.

- The panel of `m1` still renders.
- A click on the panel's Close button (`close()`) does nothing, and the panel stays.
- By the code, the toggle of `m1` turns into the empty space: `rows/detail-toggle.tsx:44` reads the new `hasDetail`. The probe counted the toggles for the whole page only.
- Store-level, 168 of 200 single-row changes are missed.

The docs say a new `hasDetail` function "applies to every toggle at once" (`master-detail.mdx:57`). The documented sampling limit covers heights only (`master-detail.mdx:63`).

Cause:
- `store/detail-rows.ts:138`: `adopt` runs the 32-sample `sampledDiffer` also when `hasDetail` changed. The geometry keeps the old px, and `body.tsx:397` renders the panel from `rowGeometry.detailOf`.
- `store/detail-rows.ts:190`: `toggleDetail` returns early when `pxOf(...) === 0`. That makes `close()` (`rows/detail-row.tsx:58-60`) and Ctrl+Enter no-ops for that row.

### D3. New user callbacks are not guarded, so one throw crashes the grid (medium)

Repro: one of these functions throws for one row.

- `getParentId`: throws at store creation.
- `getRowHeight`: throws at creation and on sync.
- `hasDetail` or `detailHeight`: throws on toggle, on open-all, at creation when the row is open, and on render through `_detailAt` (the detail toggle cell).

The error leaves the store's `setState` and unmounts the grid.

Elsewhere in the code base, user callbacks are guarded: the filter predicate (`sort-filter/build-view-index.ts:58-65`), the server `hasChildren` (`data-grid-server/tree-lists.ts:170-176`, which warns and treats the row as a leaf), and the `getRowId` call in `replaceRowId` (`store/data-write.ts:1376-1380`). The new callbacks break that convention.

Cause: `store/row-heights.ts:51`, `store/detail-rows.ts:52-53`, `store/tree-index.ts:29`. Recovery was measured: the next good function gives a correct geometry, also after an id swap.

### D4. Server tree: `aria-setsize` counts refused rows (low)

Repro (seed 9): the top list holds 6 rows, and the layout refuses 5 of them as cycle or duplicate rows. The grid shows one root with `aria-setsize` 6. A child list whose sibling was already placed by another sibling's subtree is overcounted in the same way: row `n3` has setSize 2 with 1 sibling shown. posInSet stays <= setSize, and the grid already warns about the bad answer (`tree-cycle` / `tree-duplicate`). Screen readers announce the wrong "N of M".

The real landing path can produce this case:
- `landTreeAnswer` (`tree-lists.ts:261-274`) only sets the count.
- `clearKeptElsewhere` (`:276-287`) clears only rows kept from evicted blocks.
- So a row that the server moves to another parent between two fetches, with both blocks loaded, reaches the refusal branch. The `tree-duplicate` warning describes that case.

The fuzz landed rows with `landRows` directly.

Cause:
- `data-grid-server/tree-lists.ts:80`: the top frame's size is `end - first`, with no refusal count.
- `data-grid-server/tree-lists.ts:143-151`: the child count is taken before the push, so it checks only the rows placed so far, not the rows that the earlier siblings' subtrees place later.

### D5. Focus falls to `body` when a focused detail panel unmounts (medium)

Repro (browser, `zz-rob-focus` probe): open the detail row of `r2`, and focus its Close button or its input. Then do one of these:

- press Space on the Close button, or click it (`close()`);
- call `deleteRows(["r2"])`, or drop the row from controlled `data`;
- set a filter that hides `r2`;
- collapse the tree parent of an open child;
- remove `renderDetail`;
- turn on `groupBy`.

Each time, `document.activeElement` becomes `body`. Escape and Ctrl+Enter move focus to the cell, as the spec says (`research/master-detail-spec.md:67-70`). A keyboard user who closes the panel with its own button loses their place in the page.

Cause:
- `rows/detail-row.tsx:58-60`: `close()` only calls `toggleDetail`, with no focus hand-off.
- `rows/detail-row.tsx:109-114`: the unmount cleanup reports the focus-within change, but does not move focus to the grid.

Only the scroll-out case is handled: the panel stays mounted.

### U1. Open detail and tree ids of removed rows are never pruned, and at the cap a toggle silently does nothing (low)

Repro: open 10,000 detail rows, delete those rows, and toggle a live row. `detailExpanded.ids.length` stays 10,000, the toggle does nothing, and no warning is logged.

- Keeping the ids is by design: a row that comes back reopens.
- The cap is not new: `MAX_EXPANDED_IDS` exists on `main` for group keys. Group keys form a small value set, though. Row ids churn (streams, server pages, id swaps), so on the branch the list grows with the session.

Cause: `store/group-state.ts:102`. At the cap, `toggleExpanded` returns the state unchanged. It does not call the `onCut` warning that `normalizeExpanded` (`:72`) uses. `store/detail-rows.ts:191` reaches it.

## Unbounded inputs (rubric Check line)

The grep of the added non-test code (`while`, `do`, `for (;;)`, `JSON.parse`, `parseInt`, `parseFloat`, `new RegExp`, self-calls) gives 13 hits. All are bounded:

- `buildTreeIndex` walks (`tree-index.ts:44`, `:52`, `:85`): each node is settled once.
- `flattenTree` (`build-tree-view.ts:200`): an acyclic index pushes each row once.
- The server `layoutTreeView` stack (`tree-lists.ts:85`): the `placed` set, the depth of 256, and the row cap of 10M bound it.
- `sampleDiffers` (`row-samples.ts:12`): at most 32 positions.
- The rest: two binary searches, a DOM parent walk in `closest-grid-root.ts`, a `parseFloat` of a computed style with a `|| 0` guard, and a comment about `JSON.parse`.

There is no recursion. The tree walks are iterative, and a 100k-deep chain passes. The client tree depth has no limit, but the indent stops at 31 steps and the build is linear. The open-id list (U1) is the only input that grows without a signal.

## Notes (not scored)

- **N1. Numeric parent ids.** A JS caller with `getRowId: (r) => String(r.id)` and `getParentId: (r) => r.parentId`, where `parentId` is a number, gets a flat tree and no warning. `store/tree-index.ts:31` looks the number up in a map with string keys (`idToIndex.get(5)`), so it finds no parent. The types require a string, so a TS caller cannot write this. A one-line dev warning on a non-string, non-null result would catch it.
- **P1. Fractional uniform `rowHeight` round trip (pre-existing).** With `rowHeight` 36.6, `indexAt(offsetOf(7))` is 6 (`virtualization/row-geometry.ts:236`, a floating-point floor). `main` uses the same floor in `use-row-window.ts:93`. Variable mode rounds every height and passes.
- **P2. NaN `rowHeight` prop (pre-existing).** `rows/density.ts:12` passes NaN through. In variable mode the fallback `sanitize(NaN)` stays NaN (`row-geometry.ts:253`), so `total` is NaN. The uniform path on `main` has the same NaN.
- **P3. A throwing `renderDetail` unmounts the grid,** as a throwing `renderCell` does on `main`. Detail content is heavier consumer code (nested grids, fetches). A boundary around `DetailContent` (`rows/detail-row.tsx:46-48`) would confine the failure to one panel.
- **Documented limits, not scored:** heights past 15M px warn (`row-heights.ts:116`). A height that changes only on an unsampled row needs `refreshRowHeights()` (`variable-row-heights.mdx:73`, spec line 10).
- **Not covered:** server children through the full `useDataGridServerRows` hook with a fake server (only `layoutTreeView` was fuzzed), and a burst of more than 5 actions between reads.

## Score

5 defect classes (D1 to D5) and 1 unbounded input (U1): 10 - 10 - 1 = -1, floored to **0 / 10**.

The rule weighs every class the same. Severity: D1, D2, D3, and D5 are medium; D4 and U1 are low. No case lost data, and no input made the grid hang. Every active cell stayed valid, and every geometry stayed finite.

## Fix list

| # | Fix | File:line | Effort | Risk |
|---|---|---|---|---|
| 1 | In `renameRowKeys`, also rename the tree `expanded` ids, without an emit, as `detail.rename` does. In `replaceRowIds`, treat a renamed row that has children in a tree grid as a tree move, and rebuild the view as `movesTreeCells` does. Test: the D1 repro, compared with a fresh store, before and after a sort | `store/create-store.ts:703`, `store/data-write.ts:245`, `store/data-write.ts:1395-1430` | M | medium: touches the deferred-write path. The controlled `expanded` echo needs a test |
| 2 | When `hasDetail` changes identity, mark the open rows stale instead of sampling. That is a full read of the open rows, O(open), which keeps the documented cost of "one check of every rendered row" | `store/detail-rows.ts:133-138` | S | low. Test: the 200-row probe gives 0/200 |
| 3 | Make `toggleDetail` close an open id even when `pxOf` is 0, so `close()` and Ctrl+Enter always work on a rendered panel | `store/detail-rows.ts:190` | S | low |
| 4 | Wrap `getParentId`, `getRowHeight`, `hasDetail`, and `detailHeight` in try/catch with `warnOnce`. On a throw, the row is a root, takes `rowHeight`, has no detail, or takes the default height. This matches `hintOf` and the filter predicate | `store/tree-index.ts:29`, `store/row-heights.ts:51`, `store/detail-rows.ts:52-53` | S | low. The try block runs per row in a 100k loop; check the `tree-store-perf` and `row-heights` perf tests |
| 5 | Count the shown siblings when the frame finishes (patch `setSize` of the frame's rows on pop) instead of before the push. Use the same count for the top frame | `data-grid-server/tree-lists.ts:80`, `:143-151` | M | low; the a11y tests cover it |
| 6 | Make `close()` and the unmount of a focused panel hand focus to the grid, as Escape does. Select the data row's cell when the row is still in the view, else the nearest row, then call `apiHandleOf(storeApi).focus()`. One path in the cleanup covers delete, filter, collapse, removing `renderDetail`, and grouping | `rows/detail-row.tsx:58-60`, `:109-114` | M | medium: the cleanup runs during a commit, and focus must not move when the grid itself unmounts |
| 7 | Warn once when `toggleExpanded` hits `MAX_EXPANDED_IDS`. When the cap is reached, first drop the ids of rows that are not in `data`, so a toggle of a live row still applies | `store/group-state.ts:102` | S | low; also covers group keys |
| 8 | (Optional, N1) A dev warning when `getParentId` returns a non-string, non-null value | `store/tree-index.ts:29-31` | S | none |
| 9 | (Optional, P3) An error boundary around `DetailContent` that renders an empty panel and logs once | `rows/detail-row.tsx:46-48` | S | low |

Each fix needs the matching scratch test as a regression test: it fails before the fix and passes after it. The scratch tests are in `.crew/scratch/fuzz/`: `zz-rob-tree`, `zz-rob-heights`, `zz-rob-detail`, `zz-rob-server`, `zz-rob-dbg` (minimal D1 repros), `zz-rob-mount` (browser keyboard fuzz and the D2 and P3 probes), `zz-rob-focus` (browser, D5), and the helper `zz-rob-out.ts`.
