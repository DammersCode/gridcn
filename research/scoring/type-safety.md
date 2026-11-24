# Type safety scoring, round 1

Branch feat/w6-tree-heights-detail at b641817c. TypeScript 7.0.2 (repo) and 5.9.3 (`types:check:ts5`).

## 1. Measured counts (regex, source only, no tests/helpers)

| Set | Lines | `any` | `as` casts | `@ts-*` | non-null `!` | eslint-disable |
|---|---|---|---|---|---|---|
| Branch-changed blocks (102 files) | 25,418 | 5 (0.20/1k) | 416 (16.4/1k) | 0 | 97 (3.8/1k) | 7 |
| Baseline: main, data-grid* blocks | 62,182 | 17 (0.27/1k) | 1,046 (16.8/1k) | 0 | 284 (4.6/1k) | 20 |

The branch is at or below baseline on every ratio. The `as` count includes `import x as y` and `as const`, so it is an upper bound. The new `any` uses are under 0.2/1k. The branch adds no suppressions.

## 2. Probes (`.crew/scratch/types/probe.type-test.tsx`, own tsconfig)

Both TS 7.0.2 and 5.9.3 give identical results. Full `tsc --noEmit` is clean on both.

PASS
- P1: row type flows into `getRowHeight`, `getParentId`, `hasDetail`, `detailHeight` and `renderDetail` (`ctx.row`, `rowId`, `close()`) for `DataGridProps<Row>`.
- P2a-c: a wrong row type or an unknown field in those callbacks is rejected.
- P5c: a wrong row type in the server `getParentId` is rejected.
- P5b: `getParentId` and `hasChildren` infer `TData` through `UseDataGridServerRowsGroupOptions<Row>`.
- P6: the generic default of `getRowHeight` is `unknown` (`DataGridSyncProps` needs `columns`).
- P8: `RowGeometry` methods and `OverlayPluginCtx.rowTracks` typecheck.
- P9: `refreshRowHeights()` and `toggleDetail(id)` exist on the actions.

FAIL (misuse accepted, no error)
- P3: `detailExpanded` without `renderDetail` compiles. The doc says the toggle shows only while `renderDetail` is set.
- P4: `treeColumn: "no-such-column"` compiles. It is a plain `string`, not tied to column ids.
- P5: `useDataGridServerRows` with `hasChildren` and no `getParentId` compiles. `treeEnabled` then silently turns the tree off.

GAPS
- `refreshRowHeights` is not on `DataGridApi<TData>`, so ref and `useDataGridApi` holders cannot call it. Only `useDataGridActions()` has it.
- There is no named `DetailRenderCtx`. The ctx type is inline at `store/types.ts:376`.
- `RowTrack` and `UseDataGridServerRowsTreeOptions` are not exported from any barrel.
- Existing `*.type-test.ts` (`data-grid`, `server-spec`, `typed-hooks`, `use-data-grid-server-rows`) have zero hits for tree, row-height or detail props. No type test covers the new APIs.

## 3. Export surface

- `RowTrack` (`virtualization/overlay-runs.ts:5`) appears in the public `OverlayPluginCtx.rowTracks` return type (`overlays.tsx:288`). It is not exported, and it has no JSDoc on its fields.
- `RowGeometry` is exported from `data-grid-sdk.ts:22` and has full JSDoc.
- `UseDataGridServerRowsGroupOptions<TData = unknown>` (`use-group-blocks.ts:30`) and `UseDataGridServerRowsTreeOptions` are not in `data-grid-server.ts`. The ServerTree answer types have no public re-export for consumer answers.
- `ServerTreeLayout` is exported from the SDK with JSDoc. Its comment says only the server hook builds it, so it is internal in practice.
- `DETAIL_EXPANDED_CUT_MESSAGE` and `MAX_PARENT_ID_LENGTH` / `MAX_TREE_DEPTH` are each referenced in about 1-2 files. They are likely internal and do not belong in the public surface.
- JSDoc covers the store prop members `getParentId`, `getRowHeight`, `treeColumn`, `detailHeight`, `hasDetail`, `detailToggleColumn`, `detailExpanded`, `renderDetail` and `refreshRowHeights`.

## Score: 7 / 10

Rule: start at 10. Subtract 1 for each accepted-misuse probe (P3, P4, P5). Subtract 0.5 for missing public named types (`RowTrack`, ctx, tree options). Subtract 0.5 for no type tests on the new APIs. The count ratios (section 1) are at or below baseline, so they cost nothing. This is round 1; the counts are regex-based.

## Ranked fixes

1. `data-grid-server/tree-lists.ts:12-23` and `use-group-blocks.ts:30`: make the tree options a union, `{getParentId: F; hasChildren: F} | {getParentId?: never; hasChildren?: never}`, so one without the other is an error (P5).
2. `data-grid/store/types.ts:362`: type `treeColumn` and `detailToggleColumn` against column ids (e.g. `ColumnIdOf<TData>`), or at least `string & {}` plus a dev warning (P4).
3. `data-grid/store/types.ts:370-376`: tie `detailExpanded`/`defaultDetailExpanded` to `renderDetail` through a conditional or union prop shape (P3). The alternative is to document the warn-only behavior.
4. `data-grid/data-grid.tsx`, `data-grid-sdk.ts`, `data-grid-server.ts`: export `RowTrack`, `DetailRenderCtx` (extract it from `types.ts:376`), `UseDataGridServerRowsTreeOptions` and `UseDataGridServerRowsGroupOptions`.
5. `data-grid/types.ts` (`DataGridApi`): add `refreshRowHeights(): void`.
6. Add `tree-heights-detail.type-test.ts` from the probe file, with the three misuse cases as `@ts-expect-error` once 1-3 land.
7. `virtualization/overlay-runs.ts:5`: JSDoc on `RowTrack` fields.
8. Un-export the internal constants (`DETAIL_EXPANDED_CUT_MESSAGE`, `MAX_*`) if only used in tests.
