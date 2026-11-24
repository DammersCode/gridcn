# Observability: warnings and error messages (feat/w6-tree-heights-detail)

Rule: score = 10 x good messages / new messages. A message is good when its text names the cause and the fix, it is deduplicated, it is dev-only (where the repo style is dev-only), it is in the catalog (`scripts/docs-generate-messages.mjs`) and the messages docs page, and a test asserts its text.

## Measured
- New messages: 22 (12 client warnings, 9 server warnings, 1 server-query throw). The branch adds no console.error, no production reporting, and no error boundary.
- Good: 16 of 22. **Score: 7.3 / 10.**
- Infrastructure is consistent. Client warnings go through `warnDev` / `createWarnOnce` (`data-grid/is-dev.ts:14-26`): dev-only, once per key. Server warnings go through `warn(kind, ...)` (`data-grid-server/use-group-blocks.ts:160-165`): dev-only, once per kind per engine. Keys are stable string literals.
- Catalog: all 22 are in `scripts/docs-generate-messages.mjs` (lines 76-83, 92, 169-171, 281-289) with a fix text and a docs page. The generator fails when a `find` fragment disappears.
- Tests assert message text for every warning. No test asserts a key, which is fine because the text is what the user sees.
- Data leak: none. Row warnings give the row index. Tree warnings print a row id cut to 64 characters (`tree-lists.ts:102,107`), which is an id, not row data.

## Per message
| # | Key / site | Cause and fix in text | Result |
|---|---|---|---|
| 1 | tree parent ids, `store/tree-index.ts:61` | yes | good |
| 2 | tree with groups, `store/group-view.ts:59` | yes | good |
| 3 | tree window, `store/tree-view-dispatch.ts:32` | yes | good |
| 4 | server tree invalid, `store/server-tree-view.ts:40` | yes | good |
| 5, 6 | treeColumn / detailToggleColumn, `root-dev-warnings.ts:11-13` | yes | good |
| 7 | detail without renderDetail, `store/row-heights.ts:39` | yes | good |
| 8 | detail expanded cut, `store/detail-rows.ts:12,49` | yes | good |
| 9 | reorder tree, `store/data-write.ts:775` | yes | good |
| 10 | row height invalid, `store/row-heights.ts:53` | yes (type and index) | good |
| 11 | row height cap, `store/row-heights.ts:117` | yes | good |
| 12 | detail height invalid, `store/detail-rows.ts:55` | yes | good |
| 13 | tree-count, `tree-lists.ts:265` | yes | good |
| 14 | shifted twice, `tree-blocks.ts:13` | yes; a TypeError that reaches `onError` | good, the only one that reaches the user in production |
| 15 | tree-half, `use-group-blocks.ts:619` | yes | good |
| 16 | tree-parent, `tree-blocks.ts:24` | cause only; the fix is only in the catalog | not good |
| 17 | tree-cycle, `tree-lists.ts:102` | yes | good |
| 18 | tree-duplicate, `tree-lists.ts:107` | yes | good |
| 19 | has-children, `tree-lists.ts:174` | cause only; fix only in the catalog; prints the user's `error.message` | not good |
| 20 | tree-id-length, `tree-lists.ts:181` | no fix in text (catalog has one) | not good |
| 21 | tree-depth, `tree-lists.ts:185` | no fix in text (catalog has one) | not good |
| 22 | `parse-query.ts:238` `QueryError("unsupported", ["tree"])` | message is only `unsupported at tree`; matches other QueryError sites but names no fix | not good |

## Silent failures and uncaught throws
| Event | What happens | Can the user find the cause? |
|---|---|---|
| Orphan parent id (names a row not in data) | Renders as a root, no warning; `tree-index.test.ts` asserts no warning | No. A typo looks like a flat tree. Needed silent for paged data; a gated dev warning fits the all-loaded client case. |
| Duplicate row ids in a tree | First row wins (`tree-index.ts:13`). The repo has a duplicate column id warning (`store/commit.ts:75`) but no duplicate row id warning. | No. The second row vanishes. |
| Cycle or self parent (client) | Warned once, rows render as roots (message 1) | Yes in dev; silent in production |
| `getRowHeight`, `detailHeight` or `hasDetail` throws | No try/catch in `row-heights.ts` (line 51 `fn!(row, index)`) or `detail-rows.ts:51`. The error runs up through store compute and render and unmounts the grid unless the app has a boundary. | Partly. The stack names the user's callback, but there is no `[data-grid]` message. `fromText`, `aggregate`, `processPaste` and server `hasChildren` are caught and warned, so this is inconsistent. |
| Client `getParentId` throws | Same; `buildTreeIndex` has no guard (`tree-index.ts:30`) | Same |
| `getRowHeight` returns NaN, negative, 0 or a non-number | Warned once, row takes `rowHeight` (message 10) | Yes in dev |
| `renderDetail` throws | No error boundary in the package. `DetailContent` (`rows/detail-row.tsx:46`) calls it during render, so the whole grid unmounts. | Weak. The user sees a blank grid, not a failed detail row. It is the only consumer render slot with no isolation. |
| Server `hasChildren` throws | Warned once (19), row shows as a leaf | Yes in dev, no fix in text |
| Server `hasChildren` returns a Promise or other non-number | `childHint` returns 0 (`tree-lists.ts:38-42`), the row shows as a leaf, no warning | No. `async hasChildren` is a likely mistake. |
| Server answer: no `totalRowCount`, wrong parent, cycle, second parent | Warned once each (13, 16, 17, 18) | Yes in dev |
| Server order shifted twice | `onError` receives it (14) | Yes, also in production |
| Parent id over 1024 characters, depth over 256 | Warned, rows show as leaves (20, 21) | Yes in dev, fix missing from text |

No warning reaches the live region or `onError` in production. That fits the repo's dev-only style for contract errors. The callback and renderer throws above are the real gap.

## Fix list
| # | File:line | Change | Effort | Risk |
|---|---|---|---|---|
| 1 | `tree-lists.ts:181,185` | Add the fix sentence from the catalog to both texts; update catalog and tests | S | low |
| 2 | `tree-lists.ts:174` | Append "Catch the error inside hasChildren and return false or a count." | S | low |
| 3 | `tree-blocks.ts:24` | Append "Answer with the children of tree.parentId only, or fix getParentId."; update the catalog text | S | low |
| 4 | `parse-query.ts:238` | Optional: name the fix for `tree`, or keep the QueryError house style | S | low |
| 5 | `tree-lists.ts:38` `childHint` | Dev warn once when the answer is thenable ("hasChildren must answer synchronously"); add catalog row and test | S | low |
| 6 | `store/tree-index.ts` (idToIndex build) | Dev warn once for a duplicate row id in a tree; add catalog row and test | S | low |
| 7 | `store/row-heights.ts:51`, `store/detail-rows.ts:51`, `store/tree-index.ts:30` | Wrap user callbacks in try/catch; `warnOnce` the error text; fall back to `rowHeight`, the default detail height, or a root. Same pattern as `fromText`. Add catalog rows and tests. | M | medium: a swallowed throw can hide bugs in production |
| 8 | `rows/detail-row.tsx:46` | Error boundary around `DetailContent`: fixed-height fallback row, `onError` if wired, one dev line naming `renderDetail` and the row id; needs a new label | M | medium: public label and new behavior |
| 9 | `store/tree-index.ts:35` | Optional: once-per-grid dev warning for orphan parent ids, only when all rows are loaded | S | medium: noisy for paged or filtered data unless gated |

Fixes 1 to 3 lift the score to 9.1 (20 of 22). Fixes 4 to 6 add messages, so re-score after them.

Not checked: the `view-follow.ts` `warnDev` text, messages older than this branch, and the generated messages docs page text against the catalog (the generator run exceeded the time limit). The docs page directory exists at `content/docs/(reference)/cheatsheets-messages/messages/`.
