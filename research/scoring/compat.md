# Backward compatibility: feat/w6-tree-heights-detail vs main

Scope: a grid that uses none of the new props (`getParentId`, `getRowHeight`, `renderDetail`), compared between `main` (8b86500a) and this branch (9d6d5ca9). Method: two git worktrees, the same fixture rendered on both, scripted diffs.

## Score: 10 / 10

Rule: 10, minus 2 per undocumented break, minus 1 per break without a test.

- Undocumented breaks: 0 counted (2 watch items below, not counted).
- Breaks without a test: 0 counted (1 migration snippet untested, see fix 1).
- Check level: `node scripts/verify-breaking-rows.mjs` prints "every 2.0, 2.1, and 3.0 Breaking entry has a row".
- If watch item W1 is counted as an undocumented break the score is 8.

## Measured, no-feature grid

| Surface | Method | Result |
|---|---|---|
| Exports of 25 barrels and SDKs (`data-grid.tsx`, `data-grid-sdk.ts`, 23 add-on barrels) plus `types.ts`, `keyboard/global-shortcuts.ts`, `store/index.ts`, `layout-context.ts`, `overlays.tsx` | TS compiler `getExportsOfModule` on both trees | 0 removed, 0 renamed. Added: `DetailRenderCtx`, `RowTrack` (data-grid); `RowGeometry`, `ServerTreeLayout`, `TreeCellMeta`, `isOwnEvent`, `treeRowLabel`, `useDataGridTreeCellMeta`, `viewShapeOf` (sdk); `UseDataGridServerRowsGroupOptions`, `UseDataGridServerRowsTreeOptions` (server). Moved symbols (`DataGridPlugin` and friends to `plugin-types.ts`, root prop types to `root-props.ts`) are re-exported at the old paths. Only additions in `tests/__snapshots__/registry-surface.test.ts.snap` (4 lines). |
| DOM of the rendered grid | `outerHTML` of the same grid, 30 rows, pinned-free, with a cell holding a button, an input and a portaled div: 1037 lines on both | Rows, cells, headers, attributes and ARIA are identical. 5 lines differ, all pin-edge shadows: class `in-data-scrolled-X:opacity-100` became `[:where([data-scrolled-X])>&]:opacity-100`, `inset-block-start/inset-block` 36px became 35px, and the container gets `--grid-pin-shadow-start-x: initial` and `--grid-pin-shadow-end-x: initial`. Covered by two Fixed entries. |
| DOM of a grouped grid (jsdom) | same | same 5 shadow differences, nothing else |
| `data-*` attributes | grep of `data-grid-*` in `registry/` | 181 on main, 186 on head, 0 removed (new: `data-grid-detail`, detail panel, tree and detail toggles) |
| CSS variables | grep of `--grid-*` | 37 on both, 0 removed. 2 new inline variables on the pin-shadow container (above) |
| Store state keys | `Object.keys(getState())` | 0 removed. 7 added: `detailExpanded`, `detailExpandedControlled`, `detailToggleColumn`, `onDetailExpandedChange`, `renderDetail`, `rowGeometry`, `treeColumn`. Defaults of every primitive key are unchanged. |
| Labels | diff of `labels.ts` | additions only: `grouping.retryLoad`, `grouping.expandedUncounted`, `pagination.rangeRoots`, `pagination.pageSizeRootsAriaLabel`, `detail` group. `labels` prop takes `DeepPartialLabels`, so a partial user object still type-checks. |
| Default keymap | `DEFAULT_KEYMAP` diff | 2 changes: `scrollActiveIntoView` `mod+Enter` to `mod+Backspace`; new `toggleDetail: ["mod+Enter"]`. No other default changed. `mod+Backspace` collides with nothing (`clearContents` is unmodified `Backspace`, `deleteRows` is `mod+shift+Backspace`). `toggleDetail` does nothing and does not call `preventDefault` without `renderDetail` (`dispatch-grid-action.ts:432`), so Ctrl+Enter still reaches a surrounding form. A consumer binding on `mod+Enter` beats the default `toggleDetail` on a tie (`matchKeymap` rule), so a user who bound `mod+Enter` themselves or restated `scrollActiveIntoView: ["mod+Enter"]` keeps their key. |
| Plugin context shapes | diff of `overlays.tsx`, `pointer-geometry.ts`, `plugin-types.ts` | `OverlayPluginCtx.rowTracks` required (documented); `InteractionLayout.rowHeight` replaced by `rowGeometry` (documented); `DataGridPlugin`, `DataGridApi`, `PluginRowBands`, `DataGridPluginCtx` unchanged in shape. |
| Event behavior | browser probe on both trees: 10 keys (arrows, Enter, Escape, "a", Delete, Tab, Ctrl+Enter, Ctrl+Backspace, Shift+ArrowDown), click, contextmenu, copy, cut, paste, each dispatched on a plain cell, a button inside a cell, an input inside a cell, and a portaled div (React portal out of a cell) | Active cell, selection, editing flag, `defaultPrevented` and clipboard data are identical for all 4 targets on main and head. |
| Why user widgets keep their events | `event-ownership.ts`, `portaled-events.ts` | Only a nested grid root or a `data-grid-detail` element takes events away from the outer grid. A button, popover or custom editor in a cell has the outer root as its nearest grid root, so it is still owned. A portaled popup is "never owned" by `isOwnEvent` but `isForeignEvent` returns false for it unless a detail row marked it, so portaled popups of a grid without detail rows route as before. Clipboard already excluded nested grids on main (`closestGridRoot`); the new part is the detail element. |
| Server query | `parse-query.ts:238` | `parseQuery` throws `unsupported` (path `tree`) when the request has a non-absent `tree` key. Requests without the key are unchanged. Test: `parse-query.groups.test.ts:205`. |
| Registry layout | `registry.json`, `git diff --name-status -M` | 0 deleted, 0 renamed, 0 modified entries; 259 added lines (new files and 3 new example items). Every non-test source file is listed (the one unlisted file, `sort-filter/view-index.bench.ts`, exists on main too). So `npx shadcn add` adds the new files and asks about changed ones; no stale file is left behind. |
| Existing tests changed | diff of assertions in modified test files | only the keymap test (`keyboard/index.test.ts`, mod+Enter to mod+Backspace). No other existing assertion was weakened or removed. |

## Breaking entries of CHANGELOG Unreleased

| Entry (row id) | Migration step in changelog | Row on 3.0 page | Test |
|---|---|---|---|
| `interaction-layout-row-geometry` | yes (read `rowGeometry` with `createDataGridSelector`) | yes, with code sample | `interaction/pointer-geometry-detail.test.ts`, `store/row-heights.test.ts`, `use-grid-interaction.test.tsx` |
| `nested-grid-events` | yes (listen on the nested grid, use `isOwnEvent`) | yes | `interaction/event-ownership.test.ts`, `test/event-ownership.browser.test.tsx` |
| `overlay-row-tracks` | yes (spread `rowTracks(rect)` into the painted part) | yes | `virtualization/overlay-runs.test.ts`, `overlays.test.tsx` |
| `scroll-active-chord` | yes (keymap snippet) | yes | `keyboard/index.test.ts:285` (new chord), `test/data-grid.browser.test.tsx:593`, `test/detail-keyboard.browser.test.tsx` (Mod+Enter toggle). The migration snippet itself has no test. |

3.0 page cross-links: `upgrade-gridcn.mdx` and `version-policy-changelog.mdx` both point to it.

## Breaking changes with no entry

None that break ordinary use. Two watch items, not counted:

- W1. Type level: `DataGridStoreState` and `DataGridReadState` gain 7 required members; `DataGridLabels` gains required `detail`, `grouping.retryLoad`, `grouping.expandedUncounted`, `pagination.rangeRoots`, `pagination.pageSizeRootsAriaLabel`. A plugin test that hand-builds a read state, or code that types a complete `DataGridLabels` object, stops compiling. The docs teach partial labels and a store read through the API, so the chance is low. The project listed the same kind of change for `OverlayPluginCtx`, which is the precedent.
- W2. `parseQuery` now rejects `tree` where an old hand-written client could have sent an own `tree` field that the server ignored. Listed as "Changed" not "Breaking", has a test, no 3.0 page row. Very low chance.

Not breaking, but visible: the pin-shadow edge moves up 1px and the shadows now need to be a direct child of the `data-scrolled-*` element (nested-grid fix). A user CSS rule that relied on a wrapper between them is the only case. Both are Fixed entries.

## Fix list

| # | File:line | Change | Effort | Risk |
|---|---|---|---|---|
| 1 | `registry/default/blocks/data-grid/keyboard/index.test.ts` near line 285 | Add a case: `matchKeymap` with `{ ...DEFAULT_KEYMAP, scrollActiveIntoView: ["mod+Enter"], toggleDetail: [] }` returns `scrollActiveIntoView` for Ctrl+Enter, and without `toggleDetail: []` it still does (consumer binding wins). Locks the 3.0 migration snippet. | S | none |
| 2 | `CHANGELOG.md` line of `scroll-active-chord` and `breaking-changes-3-0.mdx:50` | Note that `toggleDetail: []` is only needed to free the chord for other uses; `scrollActiveIntoView: ["mod+Enter"]` alone already wins the tie. Avoids a false instruction. Verify with fix 1 first. | S | low (doc claim must match test) |
| 3 | `CHANGELOG.md` Unreleased, `parseQuery` entry | Optional: add a row id and 3.0 page row (or one line) for W2 so a custom client that sent `tree` finds it. | S | none |
| 4 | `CHANGELOG.md` Unreleased or `breaking-changes-3-0.mdx` | Optional: one sentence for W1 (new required label and state members; hand-built full `DataGridLabels` or read-state objects need them). | S | none |
| 5 | `registry/default/blocks/data-grid-context-menu/context-menu.tsx:156` | Add a test for a context menu whose trigger holds no grid root descendant (custom trigger): `querySelector` returns null, `isOwnEvent` is false, the native menu is left to the browser. Confirm that is intended. | S | low |

Scratch: worktrees and probes under `.crew/scratch/` (`main-compat`, `head-compat`, `compat/`).
