# Code quality scoring, round 1

Branch `feat/w6-tree-heights-detail`, head `b641817c`, against `main`. Scope: 102 source files (35 added) and 68 test files changed under `registry/default/blocks`. Read-only review; the scripts live in `.crew/scratch/quality/`.

Repo gates run clean: `verify-source-size`, `verify-source-naming`, `verify-source-rules`, `check-runtime-cycles`, `verify-barrel-exports` all print ok. No circular imports. The metrics script counts every function in a changed file, including code that was already there; the "added files only" numbers isolate the branch's own code.

## Scores

| Sub-area | Score | Rule used |
|---|---|---|
| 1 Function internals | 6.5 | Start at 10. -0.5 per god function (cc > 100) that grew on this branch, -0.5 for a new function with cc > 25 and 6+ params, -1 for module-level mutable state, -0.5 for a positional/boolean-flag habit. New code is clean, but the branch fattened four old god functions. |
| 2 File split | 6.0 | -1 per new file with mixed concerns that matters, -1 for a file at the ceiling that took the branch's growth, -1 for a layer inversion, -0.5 for an unfinished split (types.ts still 1262). |
| 3 Folders and file names | 7.5 | -0.5 per misleading name, -0.5 for a folder mix-up, -0.5 for inconsistent test suffixes. |
| 4 Naming | 7.0 | -1 for tree reusing group verbs and labels, -1 for detail reusing tree words, -0.5 each for vague short names (`has`, `open`, `stale`, `built`). |
| 5 Comments | 6.5 | Rule: one idea, about one line, up to three lines / 60 words, no tracker IDs, no history, no pointers. 34 of 508 blocks break the length cap. |
| 6 Test quality | 7.0 | -1 for fixed sleeps, -1 for duplicated fixtures, -0.5 for markup-coupled queries. No empty tests found. |
| **Overall** | **6.7** | Mean of the six. |

## 1. Function internals

Measured over 2198 functions in the 102 changed source files (AST via @babel/parser):

- Functions over 80 lines: 36. Cyclomatic complexity (cc) over 15: 56. Nesting depth 4 or more: 15. Five or more parameters: 59.
- Added files only (301 functions): over 80 lines: 6, cc > 15: 8, depth >= 4: 2, 5+ params: 10. The new code is much healthier than the old code it touches.

Top 15 longest (length, cc; branch delta against main where it moved):

1. `createDataGridStore` (store/create-store.ts:175) 1396 lines, cc 43. Down from 1571 on main.
2. `createDataWriteActions` (store/data-write.ts:406) 1055 lines.
3. anonymous action table (store/create-store.ts:540) 996 lines.
4. `useGroupBlocks` (data-grid-server/use-group-blocks.ts:117) 660 lines, cc 19. Was 604 lines, cc 15.
5. `DataGridRoot` (root.tsx:83) 606 lines, cc 45. Was cc 51.
6. `useGridInteraction` (interaction/use-grid-interaction.ts:115) 598 lines.
7. `usePagesRows` (data-grid-server/use-data-grid-server-rows.ts:248) 455 lines, cc 39.
8. `createSyncPhase` (store/sync-props.ts:200) 442 lines.
9. `buildDefaultLabels` (label-defaults.ts:17) 435 lines. A data table; fine.
10. `dispatchGridAction` (interaction/dispatch-grid-action.ts:47) 422 lines, cc 140. Was 405 lines, cc 123.
11. `DataGridBody` (body.tsx:118) 358 lines, cc 12. Was 309 lines, cc 7.
12. `DataGridCellImpl` (cell.tsx:155) 346 lines, cc 75. Was 338 lines, cc 69.
13. `syncProps` (store/sync-props.ts:329) 311 lines; its inner function at line 331 has cc 149, was 136.
14. `getElementStore` (virtualization/use-scroll-snapshot.ts:129) 189 lines.
15. Added files: `createViewFollow` 174, `createDetailRows` 159, `createRowHeights` 144 (factories of small closures, cc 1; acceptable).

Most nested: `resolveHighlights` (presence-overlay.tsx:115) 5, `landPivotGroups` (group-lists.ts:128) 5, then depth 4 for `shape` (parse-query.ts:390), `readAnswer` (read-answer.ts:74), `treeSaveLists` (tree-lists.ts:190), `refreshFor` (use-group-blocks.ts:494), `computeAutosizeWidths` (autosize-columns.ts:101), `columnAtX` (pointer-geometry.ts:47), `onUp` (use-grid-interaction.ts:289).

Highest cc in new code: `layoutTreeView` (data-grid-server/tree-lists.ts:59) 37 in 106 lines; `buildTreeIndex` (store/tree-index.ts:22) 27; `followView` (store/view-follow.ts:129) 25; `followActiveCell` (view-follow.ts:55) 18.

Parameter counts and flags:
- Worst: `holdForTexts` 10 (clipboard), `runPaste` 9, `computeViewIndex` 9, `landPivotGroups` 8, `landTreeAnswer` 8 (new, tree-lists.ts:257), `carryRows` 7 (new, view-follow.ts:84), `followActiveCell` 6 and `computeTreeView` 6 (new).
- Positional settings break the AGENTS.md rule "one options object per concern": `landTreeAnswer(store, list, block, rows, count, stamp, keep, warn)` and `carryRows(..., sameRecords: boolean, visibleOnly: () => ...)`.
- Boolean parameters: about 45 across the scope. New or touched ones that read badly at a call site: `carryRows(sameRecords)`, the `useGroupBlocks` helpers `hold` and `pumpSoon`, `treeToggleAnnouncement`, `variableWindow`, `usePinShadowEdges` (2 flags).

Duplication: a 6-line shingle scan over the changed source found 21 repeats, almost all inside one file (`use-grid-clipboard.ts` latch blocks, `data-write.ts:635/669` reconcile prologue, props passthrough lists). Nothing is duplicated between the tree, heights and detail code and the grouping code. The sharing is deliberate: `ExpandToggle` serves group, tree and detail; the `ViewShape` interface serves group and tree. Structural echoes not yet shared:
- `group-lists.ts` and `tree-lists.ts` (server) each hold a land/evict/layout set.
- `group-positions.ts` and `tree-shape.ts` each implement `ViewShape`.

Dead code and unused exports (repo-wide grep, excluding self):
- `DetailRows` (store/detail-rows.ts:199) is a type alias with zero users.
- `buildTreeView` (sort-filter/build-tree-view.ts:158) is used by its test only; production uses `buildTreeSiblings` plus `flattenTree`.
- `childrenOf` (store/tree-index.ts) and `setIncrementalAssertRate` (store/compute.ts) are used by tests only.
- About 30 more exports are used only by tests or only inside their own file: `MAX_TREE_DEPTH`, `MAX_PARENT_ID_LENGTH`, `treeListFor`, `childHint`, `countFromAnswers`, `treeCellMetaAt`, `detailBandMask`, `DEFAULT_DETAIL_HEIGHT_PX`, `DETAIL_EXPANDED_CUT_MESSAGE`, `MIN_VARIABLE_ROW_HEIGHT_PX`, `MAX_ROW_TRACKS`, `BROWSER_HEIGHT_CAP_PX`, `TreeViewOptions`, `TreeIndexOptions`, `VariableGeometryOptions`. A test-only export is a seam, but nothing marks it as one.

Mutation of inputs: the only `.splice` in the new files is `detail-rows.ts:166`, on the closure's own `echo` array. No `.sort` or `.reverse` on a caller's array was found. `data-write.ts` mutates a context object (`ctx.lastEmittedData = ...`, lines 637 and 671) by design.

Module-level state, with lifecycle risk (new on the branch unless noted):

| Where | Key | Risk |
|---|---|---|
| store/tree-view-dispatch.ts:41,52,54 `buildsByView`, `indexByData`, `parentsKeptFrom` | view array, data array | Low for leaks (weak). Medium coupling: a code path that copies or slices a view array silently loses the tree build, and `treeChildCount` then returns null. |
| store/server-tree-view.ts:17,18 `builtByLayout`, `builtByView` | layout, view array | Same. |
| store/view-shape.ts:26 `shapesByView`; store/view-rows.ts:4 `layoutsByView`; store/group-positions.ts:51,52,129 | view array | Same. Eight side tables are keyed by "the exact view array"; `carryViewShape` is the one place that moves them. |
| store/detail-rows.ts:201 `detailFocusRequests` | store api | Medium. The request is consumed only when the detail row mounts; if the row never mounts (closed again, filtered out) the entry waits and can take focus on a later mouse open of the same id. |
| data-grid-server/group-lists.ts:194 `slotOfEntry` | entry object | Low. |
| virtualization/use-scroll-snapshot.ts:121 `elementStores` | HTMLElement | Low (weak); listener lifecycle depends on unsubscribe. |
| body.tsx:58 `warnedRowCountMismatch`, compute.ts:325 `filterIdCounter`, compute.ts:475 `incrementalAssertRate` (all older) | process global | Medium: survive between grids and tests; `setIncrementalAssertRate` mutates a global from a test. |
| labels.ts:608 `labelsByLocale` (older) | locale string | Low; strong Map bounded by locales used. |

## 2. File split

Sizes (lines; budget 800 source, 1500 test): `create-store.ts` 1570 (main 1759), `data-write.ts` 1460 (1475), `types.ts` 1262 (1380), `use-group-blocks.ts` 800 (main 738), `hooks.ts` 769, `parse-query.ts` 745, `compute.ts` 733 (main 1111), `use-data-grid-server-rows.ts` 728, `root.tsx` 689. The baseline ceilings went down for `create-store`, `types`, `compute`, `root`, `use-grid-interaction`, which is good. `data-grid.browser.test.tsx` is 2376 lines, over the 1500 test budget (listed in the baseline).

Findings:
- `use-group-blocks.ts` took 62 lines of tree logic and sits exactly on the 800 budget. Its name says groups, yet 39 lines mention tree, with ten `if (store.tree)` style branches (lines 207, 263, 292, 293, 298, 300, 345, 349, 423, 474, 512). One hook with two modes switched by a flag is how a god file forms. The next feature cannot land without a split.
- `store/view-shape.ts` (116 lines) holds three concerns: the shape registry, the cursor survival rule (`viewRowOfSurvivingParent`) and paging math (`groupedPageSpan`, `pageOfFullRow`, `pageUnitsOf`). Paging has its own reason to change.
- Layer inversion: `store/tree-label.ts:3` imports `treeColumnIndex` from `interaction/event-ownership.ts`. `treeColumnIndex` is a pure column helper that sits in an interaction file; `rows/tree-cell-meta.ts:2` and `rows/detail-toggle.tsx:7` import it from there too. Store and rows depend on interaction for one function.
- `rows/group-toggle.tsx` exports `ExpandToggle`, which the tree and detail toggles use. The shared part lives in the group file.
- `rows/tree-toggle.tsx` is named `-toggle` but exports `DataGridTreeLead` (indent plus toggle).
- `data-grid-server/tree-lists.ts` (324 lines) mixes layout (`layoutTreeView`, cc 37), save handling (`treeSaveLists`), failure bookkeeping (`closeFailedParent`, `reopenFailedParents`, `clearOpenFailures`, `latestFailures`) and landing answers. Three reasons to change.
- `types.ts` is still 1262 (store) and 713 (public) lines after the `cell-type-types`, `column-layout-types`, `plugin-types`, `root-props` splits. The split cut about 120 lines; it is a start.
- Store, view and DOM concerns are not mixed in the new files. `use-detail-shadow-mask.ts`, `use-content-height.ts` and `scroll-anchor.ts` hold DOM reads and sit in `virtualization/`. `overlay-runs.ts` and `row-geometry.ts` are pure.
- Placement: new files sit in `store/`, `rows/`, `virtualization/`, `interaction/` correctly apart from the inversion above. `store/` now has 199 entries including 14 tree, detail and view files; `tree-index`, `tree-shape`, `server-tree-view` are pure builders closer to `sort-filter/` than to the store.

## 3. Folder structure and file names

- Kebab-case everywhere; the `-types` suffix is used consistently (`group-types`, `cell-type-types`, `column-layout-types`); hooks are `use-*`; `rows/` has `detail-row`, `detail-toggle`, `tree-toggle`, mirroring `group-row`, `group-toggle`.
- Perf test suffixes differ: `-perf.test` (`tree-lists-perf`, `row-geometry-perf`, `tree-view-perf`, `tree-store-perf`), `.perf.browser.test` (`pivot-client.perf.browser`), `-perf.browser.test` (`variable-heights-perf.browser`). One convention would glob better.
- Vague or misleading names: `view-follow.ts` (it carries the cursor and checked rows across a view rebuild), `row-samples.ts` (a sampling check helper), `text-accessor.ts` (in `store/`, reads like a cell concern), `internal-action-types.ts`, `use-group-blocks.ts` (see above), `group-toggle.tsx` (see above), `use-scroll-rows.ts` next to `use-data-grid-server-rows.ts`. No `utils`, `helpers` or `misc` files in scope.
- Unit tests sit next to their subject (`store/detail-rows.test.ts`, `virtualization/row-geometry.test.ts`). Browser tests for detail and tree live in `data-grid/test/` (6 detail files, 2 tree files), the repo's existing pattern. The six server tree tests (`use-data-grid-server-rows.tree-*.test.tsx`) are named after the hook, not the feature, so they are hard to find by feature. `tree-fake-server.test-helper.ts` and `detail-overlay.test-helper.ts` follow the `.test-helper.ts` suffix.
- One concept per file holds for the new files except `tree-lists.ts` and `view-shape.ts` above.

## 4. Naming

- Verbs: detail toggles with `toggleDetail`; group and tree both go through `toggleGroup` / `toggleGroupRow` / `expandGroupRow` (the tree toggle calls `actions.toggleGroup(rowId)` in rows/tree-toggle.tsx). A tree parent is not a group; the action name hides that. `offersHierarchyAction` is the only place the word "hierarchy" is used for this (8 uses overall).
- Labels: tree toggles read `labels.grouping.collapse/expand/retryLoad`, detail reads `labels.detail.*`. A consumer who translates tree labels must look under `grouping`.
- Nouns: detail has `detail`, `detail row` and `panel` (49 uses: `labels.detail.panel`, `data-grid-detail-panel`, `panelOf`). "Detail row" is the row, "panel" is its content; the split works but is undocumented in code. `nested*` (129 uses) is a third meaning in the same area.
- Tree words leak into detail: `treeColumnIndex({ treeColumn: s.detailToggleColumn, ... })` (rows/detail-toggle.tsx:27) and `treeRowText` for the detail label.
- Event names: `onDetailExpandedChange`, `onExpandedChange`, `onColumnLayoutChange`, `onSelectionChange` follow `onXChange`. No violation found in the new props.
- Booleans: `has`, `open`, `stale`, `built` (store/detail-rows.ts), `held`, and `has`/`open` in `DetailCellMeta` are bare words; `is`/`has` prefixes read better. `DetailAt.open` and `TreeCellMeta.expanded` name one idea two ways (open vs expanded), with `detailExpanded` as the prop. `_hasDetail` uses a leading underscore like other internal actions.
- Abbreviations: `px` suffix (clear), `ctx`, `s` for state everywhere (house habit, 100+ uses). Not flagged.

## 5. Comments

Over the 102 changed source files: 508 comment blocks, 816 comment lines.
- Blocks over 3 lines or 60 words: 34. Worst: body.tsx:179 (12 lines, 155 words, older code), cell.tsx:242 (7 lines, 89 words), use-grid-keydown.ts:57 (6 lines, 80 words, new), root.tsx:503 (5 lines, 76 words), root.tsx:311 (5 lines, 70 words), create-store.ts:497, use-grid-interaction.ts:144, root.tsx:628, provider.tsx:213. Several are in files the branch edited but predate it (body.tsx:179, cell.tsx:45).
- Multi-line blocks (2+ lines): 162; within the rule while under 60 words.
- Tracker IDs (G5, plan 012, spec, workplan, advisor, finding): 0. The vocabulary and source-rules gates enforce this.
- History notes: 0 real. `group-lists.ts:177` ("no longer shows") is present tense.
- Pointers to other code: `cell.tsx:321` ("see use-async-validate.ts doc"), which the rule says to delete.
- Modal words (should, could, may): 12 blocks.
- Restatement: a spot check of 40 new comments found 3 that restate the next line (part of the body.tsx "Writes gridRowStart ..." paragraph, `detail-row.tsx:20`).
- The why comments are good: they name browser quirks and invariants (parked-row margin collapse, single-flushSync tick).

## 6. Test quality

68 test files, 922 `it` cases in scope.
- Tests with no assertion: 0. `.skip` / `.only`: 0. Snapshots: 0. Tests over 80 lines: 1.
- Timing: 88 sleep-like calls (setTimeout, timer advance), 216 `waitFor` / `expect.poll`, 33 `requestAnimationFrame`. Fixed sleeps in new tests: `tree-rows.browser.test.tsx:43` `settle = 300 ms`; `use-data-grid-server-rows.tree-consistency.test.tsx:11` 60 ms inside `act`. Both wait a set time instead of a condition, so they are slow and flake-prone. `scroll-origin.test-helper.ts` already exports a `settle`; the local copies duplicate it (20 `settle` and 8 `frames` definitions in scope).
- Fixtures: `makeRows` is defined in 51 test files (identical copies in `store/detail-rows.test.ts` and `store/row-heights.test.ts`); `perf-probe.test-helper.ts` already offers one and the detail browser tests use it. `columns` arrays are re-declared in 7 detail and tree browser tests.
- Behavior vs implementation: the browser tests query data attributes (`data-grid-detail-panel`, `data-grid-tree-lead`, `[data-grid-tree-toggle]`, 41 hits) more than roles, which ties them to markup names. The render-count tests (`detail-render-count`, `tree-render-count`) assert `DataGridCellImpl` render counts through `trackRenders`: an implementation contract, but a deliberate perf guard. 95 `toHaveBeenCalledTimes` assertions in scope, about 25 on tree and detail code, mostly on public callbacks.
- Some `it` titles carry several claims (for example "shows the toggle on parents only, aria-expanded on the tree cell only, and aligns leaf text ...") with 8 expectations in one test, so a failure does not say which claim broke.
- `as unknown as` / `as never` casts in tree and detail tests: 25.
- Perf tests: the unit ones (`tree-lists-perf`, `tree-store-perf`, `tree-view-perf`, `row-geometry-perf`) assert operation counts or complexity; `variable-heights-perf.browser` depends on machine speed.

## Ranked fix list

| # | Where | Change | Effort | Risk |
|---|---|---|---|---|
| 1 | data-grid-server/use-group-blocks.ts:207-523 | Split the tree path into `use-tree-blocks.ts` (or a strategy object with land, layout, refresh) so the `if (store.tree)` branches go away and the file drops well under 800. | L | Medium: shared engine state; run the six tree server tests and the group tests. |
| 2 | data-grid/interaction/event-ownership.ts:13 | Move `treeColumnIndex` to `store/tree-shape.ts`; update `store/tree-label.ts:3`, `rows/tree-cell-meta.ts:2`, `rows/detail-toggle.tsx:7`. Removes the store-to-interaction import. | S | Low. |
| 3 | rows/tree-toggle.tsx:34 and the store actions | Give tree parents their own action name (or a neutral `toggleRow`) instead of `toggleGroup(rowId)`; move tree strings out of `labels.grouping` or document the sharing. | M | Medium: public action and label names. |
| 4 | data-grid/store/view-shape.ts:78-116 | Move `groupedPageSpan`, `pageOfFullRow`, `pageUnitsOf`, `pageStartsOf` to `store/view-paging.ts`; move `viewRowOfSurvivingParent` next to `view-follow.ts`. | S | Low: pure functions, imports only. |
| 5 | rows/group-toggle.tsx:21 | Move `ExpandToggle` to `rows/expand-toggle.tsx`; rename `tree-toggle.tsx` to `tree-lead.tsx`. | S | Low. |
| 6 | store/detail-rows.ts:201-212 | Clear the focus request when the detail row closes or never mounts; add a test for "keyboard open, close before mount". | S | Low. |
| 7 | data-grid-server/tree-lists.ts | Split into `tree-layout.ts` (layoutTreeView), `tree-failures.ts` (close, reopen, clear, latest); make `landTreeAnswer` take an options object. | M | Low to medium. |
| 8 | store/view-follow.ts:55,84,129 | Replace the positional parameters (6 to 7) of `followActiveCell`, `carryRows`, `followView` with one `{ prev, next, ... }` object; name the `sameRecords` flag as a field. | M | Low: callers sit in `data-write` and `sync-props`. |
| 9 | data-grid/test/tree-rows.browser.test.tsx:43; use-data-grid-server-rows.tree-consistency.test.tsx:11 | Replace the 300 ms and 60 ms sleeps with `expect.poll` or the shared `settle`. | S | Low. |
| 10 | store/detail-rows.test.ts:15, store/row-heights.test.ts:14 and the 7 browser files | Use `makeRows` from `perf-probe.test-helper.ts`; hoist the shared `columns` into one helper. | S | Low. |
| 11 | sort-filter/build-tree-view.ts:158, store/detail-rows.ts:199, store/tree-index.ts (`childrenOf`) | Delete `buildTreeView` (port its test to `buildTreeSiblings` + `flattenTree`) and `DetailRows`; un-export the test-only symbols. | S | Low. |
| 12 | interaction/dispatch-grid-action.ts:47, store/sync-props.ts:331, cell.tsx:155 | Stop adding branches (cc 140, 149, 75). Pull the tree and detail cases out into per-feature handlers before the next feature. | L | Medium. |
| 13 | use-grid-keydown.ts:57, cell.tsx:242, root.tsx:311/503, create-store.ts:497, provider.tsx:213 and 28 more | Cut each comment to one idea within 3 lines; delete the pointer at cell.tsx:321. | S | None. |
| 14 | test file names | Pick one perf suffix (`-perf.test`); rename `variable-heights-perf.browser`, `pivot-client.perf.browser`. | S | Low. |
| 15 | store/detail-rows.ts (`has`, `open`, `stale`, `built`), `DetailCellMeta.has/open` | Rename to `hasDetail`, `isOpen`, `isStale`, `builtFrom`; settle on `open` or `expanded`. | S | Low. |

## Not checked

The AST metrics treat a JSX conditional as one level and count `&&`, `||`, `??` and `?:` in cc. I did not read every new file in full; read in detail: `tree-view-dispatch.ts`, `view-shape.ts`, `view-rows.ts`, `detail-rows.ts` (first 80 lines), `view-follow.ts` (lines 60-110), the three toggle components, the tree branches of `use-group-blocks.ts`. Duplicate-fixture claims rest on name matches, not content diffs, except the two identical `makeRows` copies.
