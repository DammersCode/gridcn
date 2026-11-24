# Docs drift: tree, row heights, detail rows

Branch `feat/w6-tree-heights-detail`, diff `main...HEAD`. Scope: the 46 docs pages changed on the branch, `GLOSSARY.md`, the `CHANGELOG.md` Unreleased section, `research/parity-matrix.json`, the generated feature matrix, `FEATURES`, `FEATURE_SINCE` and `TERM_PAGES` in `scripts/docs-generate-data.mjs`.

## Rule

score = 10 minus 1 per mismatch, minus 1 per undocumented public symbol (floor 0).

## Scripted checks (all in `.crew/scratch/drift/`)

| Check | Result |
|---|---|
| `pnpm docs:verify` (links, code, props, symbols, demos, prose, structure, coverage) | 0 failures; 46 props warnings and 88 coverage warnings, none from this branch |
| `docs-generate.mjs --check`, `docs-generate-messages.mjs --check`, `docs-generate-data.mjs --check` | all clean: generated pages are not stale |
| `verify-parity.mjs` | ok (435 supported, 0 gap, 0 unverified); 734 evidence paths, 0 missing; ids `tree-data`, `row-heights`, `detail` present |
| `verify-breaking-rows.mjs` | every 3.0 Breaking entry has a row |
| `verify-barrel-exports.mjs` | ok |
| `verify-docs-coverage.mjs`: 72 exports and 5 options in no page | 0 are new on this branch (each name exists on `main`) |
| `labelrefs.mjs`: every `labels.<group>.<key>` in docs, changelog, glossary vs `labels.ts` | 138 refs; 3 bad, all old 2.0 text (`io.noFileChosen`, `actions.openLink`), none on this branch |
| `msgs.mjs`: 200 message rows vs source strings | 23 unmatched, all from `${CONST}` interpolation (limits 1024/256/10000, etc.), none a real drift |
| `files.mjs`: file paths named in changed pages | 30 checked, 0 missing |
| `newexports.mjs`: barrel exports added on the branch vs docs | `DetailRenderCtx`, `RowTrack`, `UseDataGridServerRowsGroupOptions`, `UseDataGridServerRowsTreeOptions` all documented |
| Data attributes in `GRID_ATTR` vs docs | all but `data-grid-instance` and `data-grid-detail` appear |

## Claims checked by hand against code (all match)

- Tree: `getParentId` type; roots for `null`, `undefined`, `""` (`store/tree-index.ts:30`); self parent and cycle warn once (`:61`); indent cap 31 (`store/tree-shape.ts:6`); `--grid-group-indent` fallback `1rem` (`rows/tree-toggle.tsx:23`); 10,000 ids (`store/group-state.ts:7`); `tooManyOpen`; `toggle-tree-row` and `sep-tree` (`data-grid-context-menu/tree-menu-items.tsx`); keys ArrowLeft/ArrowRight (`dispatch-grid-action.ts:416-430`); `treeColumn` default; `expandAll` refused on a server tree (`store/group-actions.ts:154`); level 256 and 1,024-char ids (`data-grid-server/tree-lists.ts:7,9,179-188`, the level count is right: a level-256 row cannot open); both `getParentId` and `hasChildren` or neither (`tree-lists.ts:25`); pager unit `"roots"` and its two labels; perf test numbers 100,000 rows, 10,000 parents, 1.3x, 8 ms / 0.1, 12 ms / 0.15.
- Row heights: clamp 16 to 10,000 (`store/row-heights.ts:14,52`); non-finite or below 1 takes `rowHeight`; 32 samples (`store/row-samples.ts:1`); 15 million px warning (`virtualization/row-geometry.ts:34`); benchmark table 3/30, 15/60, 0.1/2 ms, 0.06 and 0.9 ratios, CI factor 2 (`store/row-heights.test.ts`, `test/variable-heights-perf.browser.test.tsx`, `test-helper`); row-limits numbers 17.8M, 33.5M, 200, 10,000,000; density 28/36/44.
- Detail rows: default 240, clamp, `DetailRenderCtx` fields, 10,000 ids, `aria-level`, `aria-expanded` on the cell, `aria-controls`, `aria-rowcount` (`root.tsx:475`), `toggleDetail` on `mod+Enter`, `scrollActiveIntoView` on `mod+Backspace` (`keyboard/default-keymap.ts:24,81`), keybindings dialog group, label default texts.
- Messages: 60, 33 and 39 rows match the index counts; all generator `find` strings exist in source.
- Demos: 10,110 tree rows, 10,000 tickets, 500 orders.

## Findings

Mismatches (2):

| # | Doc | Code | What differs |
|---|---|---|---|
| M1 | `content/docs/(build)/rows-pages-menus/tree-data.mdx` server list: "`parentId` ... is untrusted input of at most 1,024 characters" | `registry/default/blocks/data-grid-server/tree-lists.ts:7,179-182` | The 1,024 limit only stops the grid from opening a row whose id is longer. No parser in `data-grid-server` or `data-grid-server-query` (`parse-query.ts:237` only rejects the key) checks a received `tree.parentId` length. "Untrusted" and "at most 1,024" contradict: a server must check the length itself. |
| M2 | `content/docs/(reference)/cheatsheets-messages/messages/data.mdx` row for `detailToggleColumn ... names no visible column` (and `master-detail.mdx`) | `registry/default/blocks/data-grid/root-dev-warnings.ts` (commit c4c7e064: `s.pivot === null &&`) | The warning is skipped under a pivot. The row says the grid prints it for a column that does not show, with no pivot exception. |

Undocumented public symbols and behavior (8):

| # | Symbol | Code | Note |
|---|---|---|---|
| G1 | `viewShapeOf` | `data-grid/data-grid-sdk.ts:104` | added on the branch, no page |
| G2 | `useDataGridTreeCellMeta` | `data-grid-sdk.ts` | added, no page |
| G3 | `TreeCellMeta` | `data-grid-sdk.ts` | added, no page |
| G4 | `treeRowLabel` | `data-grid-sdk.ts` | added, no page; its text is what `labels.grouping.expand` receives |
| G5 | `ServerTreeLayout` | `data-grid/group-types.ts:94` (SDK type export) | added, no page (`ServerGroupLayout` is also undocumented, so this follows an old gap) |
| G6 | `data-grid-detail` attribute | `data-grid/data-attributes.ts:133` | changelog names `[data-grid-detail]` for the nested-event rule; `breaking-changes-3-0.mdx` says "detail element" without the selector |
| G7 | `RowGeometry` members `count`, `uniform`, `ariaIndexOf` | `virtualization/row-geometry.ts:2-16` | `breaking-changes-3-0.mdx` and the glossary list only `offsetOf`, `heightOf`, `detailOf`, `indexAt`, `total`; the type is a public SDK export a plugin author reads |
| G8 | Keyboard test table | `content/docs/(evaluate)/accessibility/keyboard-test-coverage.mdx:15-28` | the page says it lists what each test file checks; `test/detail-keyboard.browser.test.tsx` and the tree key tests (`test/tree-rows.browser.test.tsx`) have no row |

Notes (not scored): the tree perf sentence drops the caps (40 ms toggle, 60 ms expand all, `tree-store-perf.test.ts:36-45`); no page says how detail rows behave under a pivot; the SDK barrel is outside `verify-barrel-exports` and `verify-docs-coverage`, so G1 to G5 pass every script.

## Score

Mismatches 2, undocumented 8. Strict rule: 10 - 2 - 8 = 0 (floor).
If the four internal SDK helpers G1 to G4 and G5 are treated as plugin internals the docs never promised (the baseline already leaves `pageOfFullRow`, `pageUnitsOf`, `groupIndexAt`, `rowAtViewRow` unmentioned): 10 - 2 - 3 = 5.
Every number, key chord, label key, message text and file name that the branch documents matches the code; the loss comes from a small tail, not from wide drift.

## Fix list

| # | Fix | File | Effort | Risk |
|---|---|---|---|---|
| 1 | Reword the `parentId` bullet: the grid never sends a parent id over 1,024 characters because such a row never opens; the server still checks the id. Or add the check to the request parser. | `tree-data.mdx` (server mode list) | S | none (docs); M if the parser check is added |
| 2 | Add "Under a pivot the grid skips this warning" to the `detailToggleColumn` row; add a line to `master-detail.mdx` on pivot (state if detail rows work or not). Update the `dev(...)` entry in the generator, then `docs-generate-messages.mjs`. | `scripts/docs-generate-messages.mjs`, `master-detail.mdx` | S | low |
| 3 | List all members of `RowGeometry` (add `count`, `uniform`, `ariaIndexOf`) in the 3.0 page and the glossary row, or point to the type with an `AutoTypeTable`. | `breaking-changes-3-0.mdx`, `GLOSSARY.md`, `terms.mdx` | S | low |
| 4 | Name `[data-grid-detail]` in the nested-events section and in `master-detail.mdx` layout. | `breaking-changes-3-0.mdx` | S | none |
| 5 | Add rows for detail keys and tree keys to the key test table. | `keyboard-test-coverage.mdx` | S | none |
| 6 | Document `treeRowLabel`, `useDataGridTreeCellMeta`, `TreeCellMeta`, `viewShapeOf`, `ServerTreeLayout` in a plugin page (tree-aware menu items), or stop exporting them: AGENTS.md says export only what docs teach, and the SDK barrel is not guarded. Extend `verify-barrel-exports` to `data-grid-sdk.ts`. | `plugin-contract.mdx` or `write-plugin.mdx`; `scripts/verify-barrel-exports.mjs` | M | M (removal breaks the context-menu block import) |
