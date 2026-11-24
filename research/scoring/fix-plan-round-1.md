# Fix plan, scoring round 1

Scores before the fixes (rules are in each report):

| Axis | Score |
|---|---|
| Performance | 6.0 |
| Prior art | tree 7.5, heights 6.8, detail 8.3 |
| Type safety | 7.0 |
| API consistency, docs, demos | 5.0, 6.0, 6.5 |
| Code quality | 6.7 |

## Fix now (lanes)

- **Lane A, performance.** Sort only the kept rows when a filter is active (`sort-filter/build-tree-view.ts:52`). Keep detail rows and nested grids mounted a few rows past the window (`rows/detail-row.tsx`, `virtualization/use-row-window.ts`). Guard the `flushSync` re-entrancy (`virtualization/use-scroll-snapshot.ts:202`). Find the cause of the bimodal sorted tree build (`store/tree-view-dispatch.ts`) and fix the `tree-store-perf` 1.3x budget.
- **Lane B, types and warnings.** Server tree options as a union so `getParentId` and `hasChildren` come together. `detailExpanded` needs `renderDetail`. Typed or warned `treeColumn` and `detailToggleColumn` (a dev warning when the id is unknown or hidden). Export `RowTrack`, a named `DetailRenderCtx` and both server option types. `refreshRowHeights` on `DataGridApi`. A type test for these APIs with `@ts-expect-error` for the misuse cases. Fix hints in the console messages.
- **Lane C, code quality.** Move `treeColumnIndex` out of `interaction/event-ownership.ts`. Move the paging math out of `store/view-shape.ts` and `ExpandToggle` out of `rows/group-toggle.tsx`. Clear a stale `detailFocusRequests` entry. Options objects for `landTreeAnswer` and `carryRows`. Remove dead exports. Split the tree path out of `use-group-blocks.ts`. Remove the fixed sleeps in the tree tests and share `makeRows` and `settle`.
- **Lane D, docs.** The nested grid in a detail has its own store (say so, with a write-back sample). A detail form sample with `close()`. A lazy detail sample with loading and error. A one-detail-at-a-time sample and the id order rule. Fix the `ExpandedState` wording. Define `viewRowIndex` and `dataRowIndex`. Remove time words from the 3.0 page. Make clear that Enter and Space in the shortcuts table mean group rows. Define `OverlayRect` and `rowTracks` where the page uses them. Shorten the two frontmatter descriptions.

## User decisions (not done without the user)

- Own action and label names for the tree (`toggleGroup` and `labels.grouping` are reused today).
- `expandToDepth(n)` and a default depth for tree data.
- Subtree selection with a mixed state.
- `keepDetailsMounted` for nested-grid state, or only the docs advice.
- Enter or Space on the tree cell and on the detail toggle cell (Enter edits today).
- Detail expand-all and collapse-all.
- Paging by a full viewport for equal-height variable rows (11 rows against 7 for uniform rows).
- Where `aria-expanded` sits in the treegrid (cell or row): needs a screen reader check.

## Issues, not now

- Column `wrap` and content-based heights.
- A server tree with open-on-load answers, a server route sample, and a server demo.
- Scroll-anchor rules for smooth scroll and clamped `scrollTop`.
- Print and export rules for variable heights, tree levels and open details.
- Row offsets rebuilt from the first changed row, only if the streaming budget fails.
- A browser height cap policy (warning only today).
