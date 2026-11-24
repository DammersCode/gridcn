# Security scoring, round 1

Branch feat/w6-tree-heights-detail at 9d6d5ca9, diff `main...HEAD`. Read-only review of the new server entry points (server tree, `tree` request key, `parseQuery`), row ids from answers, size and depth limits, hostile answers, detail content, and nested-grid event isolation.

## Rule

Score = 10 minus 4 per exploitable finding (E), minus 2 per missing limit (L), minus 1 per leaky error (K).

Score = 10 - 4 x 1 (E1) - 2 x 2 (L1, L2) - 1 x 0 = **2 / 10**.

## Probes

Throwaway probes: `.crew/scratch/security/tree-probe.ts` and `tree-probe2.ts`, bundled with esbuild and run on Node. Each timing is the median of 3 runs. Each heavy case ran in a fresh process.

| Case | Result | Time |
|---|---|---|
| Cycle: `a` -> `b` -> `a` | Shows `a, b`. Warns `tree-cycle`. | 0.5 ms |
| Duplicate id under 2 parents, and twice in one answer | Shows `p, x, q`. The second and third copies are left out. Warns `tree-duplicate`. | 0.1 ms |
| Ids `__proto__` and `constructor` as parents | Both open. `Object.prototype` is not polluted. Every lookup uses a `Map`. | 0.1 ms |
| Parent id of 1,025 characters | Shows as a leaf. No child list is created, so no request goes out. | 0.1 ms |
| Chain 300 levels deep, `openAll` | Stops at 256 rows, max `aria-level` 256. Warns `tree-depth`. | 0.6 ms |
| `childHint(Infinity / 1e308 / -5 / "9" / NaN)` | 10,000,000 / 10,000,000 / 0 / 0 / 0 | - |
| `readAnswer` with `totalRowCount: 1e15` | Clamps to 10,000,000. | - |
| `detailCellId("r1", "\uD800")` | **Throws `URIError: URI malformed`** | - |
| Grouped `layoutView`, 1 open group with `childCount: 1e7` (baseline) | 10,000,000 view rows | 517 ms |
| Tree `layoutTreeView`, 1 open parent with hint `1e7` | 10,000,000 view rows (about 590 MB of heap on the first run) | 2,394 ms |
| Tree chain, each list `total: 1e7`, `openAll`, depth 10 / 50 / 255 | 10,000,000 view rows | 2,407 / 2,854 / **5,224 ms** |

## Findings

### E1 (exploitable, -4): a row id with a lone surrogate crashes the grid when its detail opens

- `registry/default/blocks/data-grid/rows/detail-toggle.tsx:35`: `detailCellId` calls bare `encodeURIComponent(rowId)`. Measured: it throws `URIError` for `"\uD800"` and for `"a\uDFFFb"`.
- It is called during render at `detail-toggle.tsx:50` (`aria-controls` while the detail is open) and at `detail-row.tsx:129` (the detail cell `id`). No error boundary exists under `registry/default/blocks` (grep for `getDerivedStateFromError|componentDidCatch|ErrorBoundary`: 0 hits). The render error therefore unmounts the whole grid.
- Trigger: a row id built from untrusted text, such as a server answer or user content. JSON carries `"\ud800"` legally. One open is enough: a click on that row's toggle, `defaultDetailExpanded`, or `detailExpanded` with `mode: "expanded"`. In expanded mode the crash happens as soon as the row scrolls into view, for every viewer.
- The repo already knows this trap. `registry/default/blocks/data-grid/store/group-state.ts:25-31` (`encodeIdText`) encodes lone surrogates safely, and `pivot-columns.ts:8-14` catches the throw. `detailCellId` is the sibling that missed it.
- Evidence level: the throw is measured on the function. The render path comes from a code read, with no browser run.

### L1 (missing limit, -2): the server half of the `tree` request has no validator, and the hardened query layer refuses it

- The `tree` key is a new request input. Its JSDoc at `registry/default/blocks/data-grid-server/read-answer.ts:29-33` and the docs at `content/docs/(build)/rows-pages-menus/tree-data.mdx:111` say "`parentId` is untrusted input of at most 1,024 characters". Only the client enforces the 1,024 bound (`tree-lists.ts:179-183`, which opens no list for a longer id). A hand-written server handler receives whatever a client posts: any length, any type, or an object.
- No server-side parser exists. `parseGroupPath` (`parse-server-spec.ts:99`, `maxGroupKeyLength: 1024` at `:59`) has no tree sibling. `MAX_PARENT_ID_LENGTH` is not exported: the barrel `data-grid-server.ts:14-15` adds only the types.
- `parseQuery` refuses the key (`data-grid-server-query/parse-query.ts:237-238`, `unsupported`). The docs then send the reader to write the children query by hand (`tree-data.mdx:174`). That query loses everything the query layer gives: spec validation, `ServerSpecLimits`, parameterized SQL (`render-sql.ts`), and `rowScope` (`row-scope.ts:6`, the tenant equalities). The docs do not tell the reader to bind `parentId` as a parameter, to bound it, or to apply the same tenant scope to the children query. A client can ask for the children of any parent id, including a parent in another tenant. Whether that leaks depends on the consumer's own query.
- No library adapter builds SQL or ORM queries from `tree.parentId`. A grep for `parentId|"tree"|.tree` over `data-grid-server-query`, `tests/server-query` and `tests/server-query-postgrest` finds only the refusal in `parse-query.ts` and an unrelated `tree` field in `tests/server-query/client-oracle.ts`. So this finding is a missing limit, not an injection.

### L2 (missing limit, -2): the child pre-scan of an open tree parent is not bounded by `cap` or by the loaded rows

- `registry/default/blocks/data-grid-server/tree-lists.ts:144-150` loops `count` times for every opened parent. `count` comes from `totalRowCount` or the `hasChildren` hint (`:129-131`) and can reach 10,000,000. The loop also runs once `cap` is near, so the total work is depth x count, up to 256 x 10,000,000.
- Measured: a hostile answer chain at depth 255 takes 5,224 ms per layout, against 2,394 ms at depth 1. Layout runs on every publish (land, scroll, toggle), so each publish freezes the tab for that long.
- Entries past `children.entries.length` are `undefined` and only `continue`. A bound of `Math.min(count, children.entries.length)` gives the same result at O(loaded rows).

## Checked and clean

- Cycles, duplicates and depth on the server tree: `tree-lists.ts:100-110` (ancestor set and placed set) and `:179-189` (length and depth). All probe rows are listed above.
- Cycles on the client tree: `store/tree-index.ts:37-61` walks iteratively, cuts every cycle to roots, and runs in linear time. `sort-filter/build-tree-view.ts:87` flattens iteratively.
- Prototype keys: every new store keys by `Map` or `Set` (`group-lists.ts`, `tree-lists.ts`, `detail-rows.ts:48,69,77-78`, `tree-label.ts:57`). The `__proto__` probe is clean.
- Open-id lists: `normalizeExpanded` (`store/group-state.ts:64-79`) caps `expanded` and `detailExpanded` at 10,000 string ids and is used at `detail-rows.ts:109,169,179`.
- Detail heights clamp to `MAX_ROW_HEIGHT_PX` (`detail-rows.ts:54`).
- DOM attributes from row ids: React escapes attribute values. Ids reach selectors only through `CSS.escape` (`column-step.ts:8`, `dispatch-grid-action.ts:150`). The only unsafe encoder is E1.
- Detail content and labels: names go through `toSafeText` (`tree-label.ts:14-30`). The added diff has one `innerHTML` line, a read in a test (`data-grid/test/tree-rows.browser.test.tsx`), and no `dangerouslySetInnerHTML`. Demos and docs render `renderDetail` content as JSX text (`examples/data-grid-master-detail-demo.tsx:77-88`, `master-detail.mdx:31`). The detail fetch recipe encodes the row id in the URL (`edit-load-detail-rows.mdx:81`).
- Nested-grid and detail event isolation, by code read: the clipboard (`use-grid-clipboard.ts:625-631`, `isOwnEvent`), keydown (`use-grid-keydown.ts:45`), pointer (`use-grid-interaction.ts:416,466,501,647`), the context menu (`context-menu.tsx:156`), search Mod+F (`search.tsx:52-58`), and global shortcuts (`global-shortcuts.ts:111`, skipped for any target in a grid) all skip detail and nested-grid events. The detail row leaves a nested grid's Escape and editor keys alone (`detail-row.tsx:81`). Existing tests cover this: `test/event-ownership.browser.test.tsx` (paste and copy inside a detail and a nested detail) and `test/detail-keyboard.browser.test.tsx` (33 cases). They were not run in this round.
- URL state: `git diff --name-only main...HEAD | grep -c url-state` gives 0.
- Error leaks (K = 0): the server warnings print in development only, once per kind (`use-group-blocks.ts:160-167`). The `hasChildren` error message goes to that console only (`tree-lists.ts:174`). `handleGridRequest` answers the `unsupported` refusal with `{ error, path }` only (`handle-grid-request.ts:67`).

## Not scored (observations)

- O1: The 10,000,000-row placeholder ceiling is shared with grouped mode (`group-lists.ts:197`, the same `MAX_ROW_COUNT`), so it is not a branch regression. The tree pays 4.6 times more per placeholder row: 2,394 ms against 517 ms, because it fills 12 arrays per view row. This belongs to the performance axis.
- O2: `newlyFailedLabel` (`store/tree-label.ts:63`) joins the names of every failed parent into one live-region string, with no cap on the count or the length.

## Fix list

| # | Finding | File:line | Change | Effort | Risk |
|---|---|---|---|---|---|
| 1 | E1 | `rows/detail-toggle.tsx:35`, `store/group-state.ts:25-31` | Encode with the lone-surrogate-safe `encodeIdText`: move it to a shared internal module and use it in `detailCellId`. It stays injective because `encodeURIComponent` never emits `%u`. Test: `detailCellId("r", "\uD800")` does not throw and differs from `detailCellId("r", "%uD800")`. Add a browser test that opens the detail of the row `"\uD800"` and checks that the grid stays mounted. Both tests fail before the change. | S | Low. Only ids with lone surrogates change, and both call sites share the function. |
| 2 | L1 | `data-grid-server/parse-server-spec.ts:99`, `read-answer.ts:29-33`, `tree-data.mdx:111,174` | Add `parseTreeParent(input, { limits })`, a sibling of `parseGroupPath`. It accepts `null` or a string up to `maxParentIdLength` (default 1,024), throws `ServerSpecError` otherwise, and is exported from the barrel. Reword the JSDoc and docs: "The grid sends at most 1,024 characters. Check the type and length on your server, bind `parentId` as a query parameter, and apply the same tenant scope as the top-level query." Show the server handler in the docs example. Test: the parser rejects a number, an object, and 1,025 characters. Larger option: a parent-column predicate in the column map, so `parseQuery` answers `tree` with `rowScope`. | S (parser and docs), L (query layer) | Low. The parser adds a new export. The query-layer option changes the public contract. |
| 3 | L2 | `data-grid-server/tree-lists.ts:144` | Bound the pre-scan with `for (let at = 0; at < Math.min(count, children.entries.length); at++)`. Test: count the `idOf` calls in a 255-deep chain with `total: 1e7`. The count is about 2.5e9 iterations before and 255 after. Or assert the layout time against a budget. | S | Low. The skipped entries are `undefined` and only `continue`. |
| 4 | O1 | `data-grid-server/tree-lists.ts:61-166` | Hand to the performance axis: preallocate the typed arrays, or cap the unloaded placeholder rows of a closed-count list. | M | Medium. Layout is on the scroll path. |
| 5 | O2 | `store/tree-label.ts:63` | Cap the announced names (for example the first 5, then "and N more"). | S | Low |

Expected score after fixes 1 to 3: 10 / 10 under the same rule.
