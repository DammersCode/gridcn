# API, docs, and demo friction: tree, variable heights, detail rows (round 1)

Branch `feat/w6-tree-heights-detail`, head `b641817c`. Method: read only the three feature pages, the open-detail-panel recipe, the 3.0 page, the keyboard pages, and the three demos. Then build three things in `.crew/scratch/friction/` and compile them with a temp tsconfig (`npx tsc -p .crew/scratch/friction/tsconfig.json`).

Build results:
- `a-file-tree.tsx` (lazy server file tree), `b-chat-heights.tsx` (chat list), `c-orders-detail.tsx` (orders, form, nested grid) all compile.
- Every tsx block of the tree, detail, heights, and recipe pages (files `e-` to `h-`) compiles unchanged. No example contradicts the types.
- `i-keymap-accordion.tsx` (the 3.0 keymap override and the "one detail at a time" advice) compiles.
- A probe confirmed these do not exist: `expandAllDetail`, `collapseAllDetail`, column `wrap`, `autoRowHeight`, `detailHeight: "auto"`. The probe file was deleted.
- `getParentId` plus `groupBy` and an unknown `treeColumn` or `detailToggleColumn` compile without error.

Severity: 3 = misleads a user or blocks a common need, 2 = costs real time, 1 = polish.

## Friction log

### Features a user expects and does not find

| # | Where | What | Sev | Suggested fix |
|---|---|---|---|---|
| F1 | variable-row-heights.mdx | Chat list: no auto height and no content-based height. `getRowHeight(row, index)` gets no column width, so the user cannot compute wrapped lines. The page says "does not measure" and "No column option wraps text" but gives no path for a measured need. | 3 | Add a "Heights from content" recipe: measure with a `ResizeObserver` or `canvas.measureText`, keep heights in a ref, call `refreshRowHeights()`. Or ship a helper. |
| F2 | variable-row-heights.mdx, refresh sample | The sample keeps `openRows` in a module-level `Set`. A React user needs a ref or state. The sample teaches a pattern that breaks with two grids on a page. | 2 | Show a `useRef<Map>` read by `getRowHeight`, then one `refreshRowHeights()` call. |
| F3 | master-detail.mdx, `detailHeight` | Detail height from content is impossible. The page says taller content scrolls. The demo uses `24 + 28 + 3 + 36 * (n + 1)`, magic numbers a user cannot reuse. | 3 | Same recipe as F1 for detail rows. Name each constant in the demo. |
| F4 | master-detail.mdx | No expand-all for detail rows. Tree has `expandAll()` and `collapseAll()`. Detail needs `setDetailExpanded({ mode: "expanded", ids: [] })`, which the page only implies in prose. | 2 | Add `expandAllDetail()` and `collapseAllDetail()`, or show the one-liner in a sample. |
| F5 | master-detail.mdx, Server mode | "Fetch it inside your detail component" is the whole lazy-detail story. No sample with a loading or error state. A user cannot tell if the fetch runs again on every open. | 2 | Add a 15-line sample and one sentence: the content unmounts on close. |
| F6 | master-detail.mdx | The brief asks for a detail form that edits. The page has no form sample and no write-back sample. `close()` is listed and never used. | 2 | One sample: a form in `renderDetail` that saves through `commitCellValue` from `useDataGridActions()`, and say if it is one undo entry. |
| F7 | master-detail page and demo | A nested grid with `defaultData={row.lines}` has its own store. Its edits do not reach `order.lines`, and they vanish when the row closes. The page never says so. | 3 | State it. Show a nested grid with `data` and `onDataChange` that writes back to the order. |
| F8 | tree-data.mdx, server tree | Open a known folder on load (a restored path). The page says under `mode: "expanded"` every server parent stays closed and `reveal` does nothing. It does not say if `defaultExpanded={{ mode: "collapsed", ids: ["f1"] }}` works on a server tree. | 2 | Say yes or no, and show the sample. |
| F9 | tree-data.mdx | The server tree sample shows the client side only. The request shape `tree: { parentId }` is shown. The server answer for a leaf and for a parent is not. | 2 | Add a 20-line route sample. |
| F10 | tree page, keys | No key opens all siblings (the APG treegrid `*` key). | 1 | Say it is not supported, or add it. |

### Names and consistency

| # | Where | What | Sev | Suggested fix |
|---|---|---|---|---|
| N1 | tree API | A tree uses group names: `toggleGroup(rowId)`, keymap `toggleGroupRow`, `expandGroupRow`, `collapseGroupRow`, and `labels.grouping.*`. A user building a file tree searches "tree" or "folder" and finds "group". | 2 | One line at the top of the tree page: "A tree reuses the group actions, keys, and labels." Or add tree aliases. |
| N2 | `expanded` vs `detailExpanded` | `expanded` opens groups and trees. `detailExpanded` opens detail rows. Same `ExpandedState`. The bare name `expanded` hides what it opens. Pairs `defaultExpanded` / `defaultDetailExpanded` and `onExpandedChange` / `onDetailExpandedChange` follow the same pattern, so it is consistent but not self-explaining. | 2 | Add a table on both pages that pairs each tree prop with its detail prop. |
| N3 | `ExpandedState` | `{ mode, ids }` where `ids` "differ from mode" is a double negative. A new user reads `ids` as the open ids. | 2 | Add three rows: `collapsed` + `[]` = none open, `collapsed` + `[a]` = only a open, `expanded` + `[a]` = all but a open. |
| N4 | action sets | Tree: `toggleGroup`, `setExpanded`, `expandAll`, `collapseAll`, `reveal`. Detail: `toggleDetail`, `setDetailExpanded`. Detail has no `expandAll`, `collapseAll`, or `reveal`. | 2 | See F4. |
| N5 | callback arity | `getRowHeight(row, dataRowIndex)`, `detailHeight(row, dataRowIndex)`, `getParentId(row, dataRowIndex)`, but `hasDetail(row)` has no index. `renderDetail` takes a ctx object, `getRowHeight` takes positional args. | 1 | Give `hasDetail` the index. State the rule: data callbacks take positional args, render callbacks take a ctx. |
| N6 | `treeColumn` vs `detailToggleColumn` | Same job, different name shape. | 1 | Cross-link the two table rows. |
| N7 | `refreshRowHeights` | The name says rows. It also reads detail heights again. The detail page mentions it in prose only. | 1 | Add it to the `detailHeight` row of the props table. |
| N8 | `viewRowIndex` vs `dataRowIndex` | `renderDetail` gets `viewRowIndex`. Other callbacks get `dataRowIndex`. Neither term is defined on these pages. | 2 | Define both once ("index in `data`", "index in the sorted and filtered view") and link. |
| N9 | tree page | Terms drift: "parent row", "parent", "top-level row", "roots" (`pager.unit`, `rangeRoots`). `DataGridRoot` also means the grid root. The detail page says "group rows" where a tree user thinks "parent". | 1 | Use "top-level row" in prose. Explain "roots" once where `pager.unit` appears. |
| N10 | one detail at a time | The page says pass a controlled `detailExpanded` that keeps the last id. No sample. It needs `ids` to keep open order, which is not documented. `mode: "expanded"` breaks it. | 2 | Add the 4-line sample from `i-keymap-accordion.tsx` and state the id order. |

### Defaults and silent failures

| # | Where | What | Sev | Suggested fix |
|---|---|---|---|---|
| D1 | `treeColumn`, `detailToggleColumn` | The type is `string`. An unknown or hidden column id falls back to column 0 with no warning (`treeColumnIndex` uses `Math.max(0, findIndex)`). The toggle shows in the wrong column and nothing says why. | 2 | Type the prop as a column id, or warn once in dev: "treeColumn names no visible column". |
| D2 | `detailHeight` | Without it every detail row is 240 px. Only the props table says so. A 120 px form leaves a big gap. | 1 | One sentence after the first sample. |
| D3 | tree plus `groupBy` | Both compile. The message "getParentId and groupBy exclude each other: while groupBy is set the grid ignores getParentId" names the cause. The fix is only in the messages table. The tree page and the message agree. | 1 | Append the fix to the text: "Remove groupBy for a tree." |
| D4 | `reorderRows` in a tree | The message "is a no-op in a tree: getParentId orders the rows by parent" has no fix. The messages page has it. | 1 | Append: "Change the parent field of the row." |
| D5 | invalid `getRowHeight` or `detailHeight` result | The message says what the row takes. It gives no fix. | 1 | Append: "Return a number of at least 1." |
| D6 | server tree actions | `expandAll()` returns `{ ok: false, reason: "server-groups" }` on a server tree. `toggleGroup` and `reveal` return nothing. The reason says "groups" for a tree. | 2 | Use `"server-tree"` or a separate reason for trees. |

### Docs wording and structure

| # | Where | What | Sev | Suggested fix |
|---|---|---|---|---|
| W1 | tree and detail pages | A scan found no body sentence of 26 or more words. The two frontmatter descriptions have 28 words each. | 1 | Cut each to 25 words or fewer. |
| W2 | master-detail.mdx, Trees section | "A nested gridcn in a detail row": the product name where "grid" belongs. | 1 | "A nested grid". |
| W3 | variable-row-heights.mdx | Undefined terms: the "identity" of a function, "sampled rows", "cached height", "offsets of the view". | 2 | "If you pass a new function on each render, the grid checks 32 rows. If one height differs, it reads all rows again." Drop "offsets". |
| W4 | master-detail.mdx, Layout and overlays | `OverlayRect`, `rowTracks`, "pin-edge shadows", "presence" appear with no definition. They are plugin terms on an app page. | 2 | Move the section to the plugin docs and link. |
| W5 | breaking-changes-3-0.mdx | "These entries ship with 3.0" and "under `## Unreleased`" are time words (AGENTS.md: timeless). The page opens with plugin SDK geometry. An app developer must scroll to "Default keys" to find the one change that hits them (`mod+Enter`). | 2 | Put "Default keys" first. Cut the time words. |
| W6 | samples | The org chart sample has no `type` on the column and no `as const`. The heights and recipe samples use both. Both compile, so the rule is unclear. | 1 | One style across the pages. |
| W7 | tree-data.mdx, Limits | The performance bullet ("1.3 times a flat sorted build", "8 ms or a tenth") is test detail. The user cannot act on it. | 1 | Move to the performance page. |
| W8 | recipe | The sample uses `h-[400px]`. The pages use `h-150`. Step 5 repeats a sample comment. The recipe compiles and is accurate. | 1 | One height style. |
| W9 | keyboard-shortcuts.mdx line 40 | "Open or close group: Enter, Space" (`toggleGroupRow`). In a tree column Enter and Space edit the cell. A tree user can read the row as a tree key. | 2 | Add "group rows only". |

### Accessibility

| # | Where | What | Sev | Suggested fix |
|---|---|---|---|---|
| A1 | tree page | The page puts `aria-expanded` on the tree cell. The ARIA treegrid pattern puts it on the row. A screen reader may not announce the state when the row takes focus. | 2 | Test with NVDA and VoiceOver. If it fails, set it on the row, or document the choice and the readers tested. |
| A2 | detail rows | `Mod+Enter` is the only keyboard path to open a detail row. The toggle is outside Tab order. Browsers or shells that take `Ctrl+Enter` leave no path. | 2 | Add a second default key, for example `Alt+ArrowDown`, or put the toggle in Tab order as an option. |
| A3 | detail content | Focus moves into the detail on open and returns on Escape. Good. The page does not say what a screen reader hears on open (no live region text for detail). The tree has `expanded` and `collapsed` announcements. | 1 | Add `labels.detail.opened` and `closed`, or say none is announced. |

### Demos

| # | Where | What | Sev | Suggested fix |
|---|---|---|---|---|
| M1 | tree demo | A 10,110-row client tree. No lazy children, no `defaultExpanded`, no `treeColumn`. The page spends half its text on the server path and the demo does not show it. | 2 | Add a server tree demo with a fake `fetchRows`. |
| M2 | heights demo | The wrap toggle uses `group-data-[lines=first]/lines:not-first:hidden` and a `data-lines` attribute on a wrapper. A reader copies a Tailwind trick that hides the point. | 2 | A plain `line-clamp` demo first, then the toggle demo. |
| M3 | detail demo | Nested grid is read-only in effect (F7). Magic numbers in `detailHeight`. No form, no `close()`, no lazy load. | 2 | Add an "order form" demo: fields, save, `close()`. |
| M4 | all demos | Imports use `@/registry/default/blocks/data-grid/data-grid`. The pages use `@/components/data-grid/data-grid`. The install command rewrites the path, but a reader who copies the repo source hits the registry path. | 1 | Show the rewritten path in the demo source tab. |

## Scores (0 to 10)

Rule used: five criteria per axis, 0 to 2 points each, summed. A criterion gets 2 when no item in the log hits it, 1 when only sev 1 and 2 items hit it, 0 when a sev 3 item hits it.

API consistency, 5.0:
- Same name pattern across the three features: 1 (N1, N2, N4).
- Same callback shape: 1 (N5, N8).
- Same action set: 1 (N4, F4).
- Labels and keymap names parallel: 1.5 (labels.grouping vs labels.detail are parallel; N1 hits the tree names).
- Failures name the fix: 0.5 (D1, D3 to D6).

Docs, 6.0:
- Samples compile and match the types: 2 (all 11 blocks compile).
- Page answers the three build tasks: 0.5 (F1, F3, F7 are sev 3).
- Wording at STE level: 1.5 (W1 to W3).
- Keys and screen readers documented: 1.5 (A1, A2, W9).
- Messages documented with a fix: 0.5 (the messages page has fixes, the console text does not; D3 to D5). Rounded up from the table to 1.0 for the messages page. Final sum 6.0.

Demos, 6.5:
- Compile and typed: 2.
- One demo per feature: 2.
- Cover lazy, server, form, and write-back paths: 0.5 (M1, M3).
- Copyable without tricks: 1 (M2, M3).
- Labels and a11y in the demo: 1 (each grid has `aria-label`; the toggle buttons in the heights demo have visible text; no keyboard hint near the demo).

## Ranked fix list

1. F7: say that nested-grid edits do not reach the order, and show `data` plus `onDataChange` write-back. (Silent data loss. Docs only.)
2. F1 and F3: one "measure the content" recipe for row heights and detail heights. The top missing feature. A recipe is cheaper than an API.
3. F6 and M3: a form sample and demo in a detail row, with `close()` and `commitCellValue`.
4. N3: replace the "differ from mode" wording with a three-row table.
5. D1: warn once in dev when `treeColumn` or `detailToggleColumn` names no visible column.
6. A1 and A2: check `aria-expanded` placement with a screen reader. Add a second key to open a detail row.
7. F4 and N4: add `expandAllDetail()` and `collapseAllDetail()`, or document the one-liner.
8. F8, F9, M1: server tree: `defaultExpanded` behavior, a route sample, a server demo.
9. N1, N2, W9: note that a tree reuses group names, pair `expanded` with `detailExpanded` in a table, fix the keyboard-shortcuts row.
10. D3 to D6: put the fix into each console message. Rename the `server-groups` reason for trees.
11. W3, W4, W5, W2, W1: wording pass (jargon, plugin terms moved out, time words, description length).
12. N5 to N10 (except N10 which sits in the form sample), W6 to W8, M2, M4, F2, F5, F10, D2, A3: polish.

## Files

- `R:\repos\danny\gridcn\research\scoring\api-docs-friction.md`
- `R:\repos\danny\gridcn\.crew\scratch\friction\` (scratch tsx files and `tsconfig.json`; not repo source)
