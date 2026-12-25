# Spec: tree data (W6-12, FEAT-9)

## Revision after 2.1 (supersedes the lines it contradicts)

- **Names.** Tree rows reuse the group names: `expanded`, `defaultExpanded`, `onExpandedChange`, `setExpanded`, `expandAll`, `collapseAll`, `toggleGroup`, and the `ExpandedState` type (`group-types.ts`). `getParentId` and `groupBy` exclude each other, with one development warning. `GLOSSARY.md` defines `expanded state` for both.
- **Already built for groups.** The root is `role="treegrid"` while grouped (`root.tsx`), rows render `aria-level`, `aria-posinset`, and `aria-setsize` (`row.tsx`, `body.tsx`), ArrowRight and ArrowLeft expand and collapse a group row (`default-keymap.ts`, `dispatch-grid-action.ts`), and `GRID_ROLE_SELECTOR` replaces the `role="grid"` lookups. The selector switch in this spec is not needed. `viewIndex` entries below 0 are group rows; tree rows are data rows and stay at 0 or above.
- **Moved code.** `computeViewIndex` sits in `store/compute.ts`; the incremental path is `sort-filter/incremental-view-index.ts` and groups skip it at `store/data-write.ts`; the reorder no-op and `remapEditing` moved too. Client pagination pages by top-level groups (`store/view-shape.ts`, `pageStarts`); a tree pages by root subtrees. The W6-15 prerequisite is reversed: grouping already landed.
- **Seam.** Tree runs through a small internal "view shape" registered on the view array, as `registerGroupLayout` does (`store/view-rows.ts`): level, position, set size, expandable, expanded, parent view row, page starts. The public `plugins` prop cannot carry it: a plugin cannot write the store, take ArrowLeft or ArrowRight, or change the view build. Issue 108 keeps the public plugin system.
- **Focus model.** Cells only (the APG cell-focus variant). `aria-expanded` sits on the tree cell. A `getParentId` result of `null`, `undefined`, or `""` is a root. A parent id that matches no row is a root without a warning: it is normal after a delete or a streamed child. A self-parent and a cycle make their rows roots and warn once per grid. An unloaded row is a root and `getParentId` never reads it. `buildTreeIndex` takes the row index cache (`idToIndex`) and returns flat `Int32Array`s (`parentIndex`, `depth`, `roots`, `childStart`, `childList`).
- **Server children are in scope.** The out-of-scope lines for server pagination and scroll mode are replaced by a server section (step 3b of the plan). The server group store (`data-grid-server/group-lists.ts`) lacks five things for it: a list that holds group rows or data rows but not both, a parent that is a placeholder and not an editable data row, a path of column and key segments capped at depth 4, no `childCount` or `hasChildren` on row answers, and no parent-id predicate in the query layer. The ORM adapters answer tree children since issue 109 (item 10 of step 3b).
- **Breaking changes** land in 2.2, with their own breaking changes page.
- **Built in step 3 (client).** While a filter is active, ArrowLeft and ArrowRight move the cursor: the filter holds every kept parent open, so a toggle would change `expanded` and nothing on screen. Export, aggregates, "all matching", and the results announcement count the rows under closed parents, as they count the rows of closed groups. A parent that closes over the cursor, or loses its last shown child, takes the cursor; a row that only left keeps the clamp. `reveal(rowId)` opens every parent of a row and emits once. The view shape (`store/tree-shape.ts`) carries the tree; `store/tree-view-dispatch.ts` builds it through `groupingOf`. Under `totalRowCount` the rows show flat with a development warning until step 3c.

## Goal

Rows form a hierarchy through `getParentId(row)`. The grid shows parents with an indent and an
expand toggle in one column, sorts siblings among themselves, keeps the ancestors of filter
matches, and exposes the structure as an ARIA treegrid. Every view row stays a data row, so
editing, selection, clipboard, and fill keep their meaning.

Written against the API after Wave 5: `CellRef`, controlled-state echo rules (W5-11), the two-phase
sync (W5-12), commands and plugins.

## Current state (verified)

- `viewIndex` is a flat `number[]` of data indices built by `computeViewIndex`
  (`store/compute.ts:532-547`) → `buildViewIndex` (`sort-filter/build-view-index.ts:81-168`):
  filter, then a stable multi-column sort over all rows.
- Streaming patches use `incrementalViewIndex` (`store/compute.ts:569-596`), which re-inserts
  touched rows by binary search into one flat order.
- Every view rebuild remaps the cursor, the edit session, and the row channel
  (`store/create-store.ts:136-190`: `remapEditing`, `clampCursor`, `remapRowChannel`).
- `reorderRows` no-ops while a sort or filter owns the order (`store/data-write.ts:627-636`).
- The root is `role="grid"` (`root.tsx:491`); two places find the grid by that role:
  `keyboard/use-data-grid-global-shortcuts.ts:73` and `data-grid-context-menu/context-menu.tsx:102`.
- Rows render `aria-rowindex` only (`row.tsx:94`); no `aria-level`, `aria-expanded`,
  `aria-setsize`, or `aria-posinset` anywhere.

## Decisions

1. **Tree is a view transform in core.** With `getParentId` set, the view build becomes: filter →
   add ancestors of matches → sort each sibling list → depth-first flatten that skips collapsed
   subtrees. `viewIndex` stays data indices. Rejected: an add-on that flattens `data` before the
   grid sees it — every expand would replace `data`, re-running the whole sync and losing the
   streaming fast path.
2. **Expanded state is "mode plus exceptions".** `ExpandedState = { mode: "collapsed" | "expanded";
   ids: readonly string[] }` lists the parents that differ from `mode`. Expand all and collapse all
   are O(1) and the emitted value stays small. Rejected: a plain list of expanded ids — expand-all on
   a 100k-parent tree emits 100k ids.
3. **Controlled expanded state is gesture-first** (the W5 rule for `selection`): a toggle applies at
   once and emits; a changed `expanded` prop that differs structurally overrides; the in-flight echo
   queue drops echoes. Rejected: strict control — a toggle would wait a render for the consumer.
4. **Filters keep ancestors and auto-reveal.** A match keeps its whole ancestor path, and while any
   filter is active those ancestors render expanded without changing `expanded`. When the filters
   clear, the user's expanded state applies again. Rejected: respect collapse under a filter — matches
   inside collapsed parents would be invisible and the filter would look empty.
5. **Malformed hierarchies degrade to roots.** A parent id that resolves to no row, a self-parent, or
   a cycle makes the affected row a root, with one dev warning per grid. The walk is iterative.
   Rejected: throw — server data shapes the hierarchy, and one bad row must not take the grid down.
6. **Expand and collapse keys live on the tree column.** In the tree column cell, ArrowRight on a
   collapsed parent expands it; ArrowLeft on an expanded parent collapses it; ArrowLeft on any other
   row moves to its parent row (same column). Everywhere else the arrows move the cursor. The rule
   runs on the logical `moveRight`/`moveLeft` actions, so RTL mirrors it. Rejected: new bindings
   such as `alt+Arrow` — those are the retain-move defaults. Enter (`toggleGroupRow`) opens or
   closes a parent whose tree cell cannot be edited, as the APG treegrid asks; an editable tree cell
   keeps Enter for the edit, and Space never toggles a tree row.

## API

```ts
// types.ts
export type ExpandedState = { mode: "collapsed" | "expanded"; ids: readonly string[] };

// DataGridSyncProps
getParentId?: (row: TData, dataRowIndex: number) => string | null | undefined; // recompute phase; null/undefined/"" = root
treeToggleColumn?: string;                    // column id with indent + toggle; default: first visible column (config phase)
expanded?: ExpandedState;               // recompute phase
defaultExpanded?: ExpandedState;        // seed; default { mode: "collapsed", ids: [] }
onExpandedChange?: (next: ExpandedState) => void;

// DataGridActions
setExpanded(next: ExpandedState): void;
toggleGroup(rowId: string): void;
expandAll(): void;                      // { mode: "expanded", ids: [] }
collapseAll(): void;
reveal(rowId: string): void;            // expands every ancestor so the row enters the view

// hooks (consumer barrel)
useDataGridRowTreeMeta(viewRowIndex): { level: number; expanded: boolean | null; posInSet: number; setSize: number } | null;
```

Store state: `treeIndex` (data space: `parentOf`, `depth`, `childCount` as `Int32Array`, rebuilt
when `data`, `getRowId`, or `getParentId` change) and `viewTree` (view space: `level`, `posInSet`,
`setSize` as `Int32Array`, built with `viewIndex`). Both are `null` without `getParentId`.

## Behavior

- **Rendering.** `DataGridRow` reads `useDataGridRowTreeMeta` (one subscription per row, like
  `useDataGridRowCellState`) and passes `treeLevel`/`expanded` only to the tree column's cell. That
  cell renders an indent of `min(level − 1, 31) × 1rem` and a toggle button (parents only). Other
  cells get no new props.
- **Selection and CellRef.** Collapsing removes descendants from the view; per W5-11 they leave the
  row channel and ranges collapse when their records change. Collapsing a parent whose descendant
  holds the cursor moves the cursor to that parent (same column), so focus never lands on an
  unrelated row. `api.scrollTo(ref)` on a hidden row no-ops with the existing dev warning; `reveal`
  is the documented way in.
- **Sort.** Sorts order siblings; the hierarchy holds. Header sort and `setSorts` work unchanged.
- **Filter and search.** Decision 4. Quick search never filters. On a client tree it scans every kept
  row in the order of the fully open tree; a hit under a closed parent has `row: -1` and its `rowId`,
  and Next or Previous in the toolbar search and the find panel `reveal` it, which keeps the index of
  every hit. A server tree searches the loaded rows in the view.
- **Editing.** An edit whose row collapses away cancels (W4-01 rule). A write to the column that
  feeds `getParentId` moves the row to its new parent on the next view rebuild, exactly when a write
  to a sort column re-sorts today.
- **Streaming.** `updateCells` `"defer"` writes in place. `"immediate"` falls back to the full
  rebuild in tree mode (`incrementalViewIndex` returns `null` with bail reason `"tree"`). A touched
  row whose parent id changed rebuilds `treeIndex`; otherwise it stays.
- **Row ops.** `insertRow`/`duplicateRows` place the new row by its parent id (`createRow` and
  `duplicateRow` set it). `reorderRows` no-ops in tree mode with a dev warning, like an active sort.
  `deleteRows` deletes exactly the selected records; their children become roots (decision 5).
- **Clipboard, fill, readOnly.** Unchanged: they work on view rows in view order. Collapsed rows are
  not copied or filled.
- **Commands and plugins.** `toggleGroup`, `expandAll`, `collapseAll`, `reveal` are plain actions;
  a consumer binds them through `commands`. Plugins read `viewTree` through `DataGridReadState`.
- **Lazy loading.** Tree mode with lazy holes is not supported: holes render as roots with a dev
  error. Server-side child loading is out of scope.

## Security

- No recursion: depth, cycle detection (visited marks), and flattening are iterative, so a
  100k-deep chain from server data cannot overflow the stack.
- Indent is capped at 31 levels; deeper rows keep their true `aria-level`.
- A controlled `ExpandedState` from a URL or storage is normalized: unknown ids drop, `ids` is
  deduplicated and capped at the parent count.

## Performance

- `treeIndex` build: `n` `getParentId` calls plus id lookups through the row-index cache, O(n).
- View build: sort per sibling list, O(n log n) total; flatten O(n). The sibling lists are cached on the
  view, so a toggle and a controlled `expanded` change only re-flatten. The tree index is cached per `data`
  array and carries over a write that keeps every parent id, so a sort, a filter, and an `"immediate"`
  stream patch that changes no parent id skip the `n` `getParentId` calls.
- Budgets at 100k rows, 10k parents (new `sort-filter/tree-view-perf.test.ts`, measured baseline +
  20 %): full build with one sort ≤ flat `buildViewIndex` × 1.3; expand or collapse ≤ 8 ms;
  `expandAll` ≤ 12 ms.
- Memory: six `Int32Array`s of length n (≈ 2.4 MB at 100k).
- No per-cell work: only the tree column cell receives tree props.

## Accessibility

- The root becomes `role="treegrid"`. `use-data-grid-global-shortcuts.ts:73` and
  `context-menu.tsx:102` switch from `[role="grid"]` to the grid's instance attribute
  (`gridAttrSelector("instance")`), so both roles match.
- Each row: `aria-level`, `aria-setsize`, `aria-posinset` (required because only the window is in
  the DOM), and `aria-expanded` on parents.
- The toggle is a `button` with `tabIndex={-1}` and a label from `labels.grouping.expand` /
  `labels.grouping.collapse`, so a screen reader's virtual cursor can activate it.
- Keys per decision 6 are listed in the keybindings dialog under navigation.

## Files to add or change

- Add `data-grid/store/tree-index.ts` (build, cycle and orphan handling) and
  `data-grid/sort-filter/build-tree-view.ts` (filter with ancestors, sibling sort, flatten).
- `types.ts`, `store/types.ts`, `store/create-store.ts` (state, actions, `_syncProps`, echo queue,
  cursor rule on collapse), `store/compute.ts` (`computeViewIndex` dispatch,
  `incrementalViewIndex` bail), `store/hooks.ts` (`useDataGridRowTreeMeta`).
- `row.tsx`, `cell.tsx` (tree column only), new `rows/tree-toggle.tsx`, `root.tsx` (role),
  `interaction/use-grid-interaction.ts` (decision 6), `labels.ts` (`tree` group).
- `keyboard/use-data-grid-global-shortcuts.ts`, `data-grid-context-menu/context-menu.tsx`: selector.
- `data-grid-keybindings`: list the tree keys.

## Docs, registry, CHANGELOG

- New page `content/docs/tree-data.mdx` and example `data-grid-tree-data-demo`;
  `accessibility.mdx` (treegrid), `selection-keyboard.mdx` (keys), `row-operations.mdx` (reorder
  off, delete leaves roots).
- CHANGELOG `### Added`. No breaking change for grids without `getParentId`.
- Payloads: `data-grid`, `data-grid-context-menu`, `data-grid-keybindings`; `test:e2e-install`.

## Test plan

- Unit `tree-index.test.ts`: roots, nesting, orphans, self-parent, 2- and 3-cycles, 100k-deep chain
  without stack overflow, parent change on a stream tick.
- Unit `build-tree-view.test.ts`: sibling sort with multi-sort and empty-last; filter keeps ancestors
  and auto-reveals; collapsed subtrees skipped; `ExpandedState` modes; posinset/setsize.
- Unit `tree-data.test.tsx`: controlled echo (no apply, no emit); inline literal equal to current
  state applies nothing; toggle emits once; collapse moves the cursor to the parent; row channel
  drops hidden rows; `reorderRows` no-op; delete leaves children as roots; `reveal`; read-only grid
  still toggles (view state, not data).
- Browser: arrow keys on the tree column (LTR and RTL); toggle click; axe clean on the treegrid;
  global shortcuts and context menu still find the grid.
- Perf: the budgets above.

## Dependencies

- W5-07 (store split), W5-08 (`CellRef`), W4-01 (editor bound to its row), W5-11 (echo queue and
  identity remap), W5-12 (sync phases).
- W6-14 reuses the expanded-state plumbing; W6-15 reuses `viewTree`, the treegrid ARIA, the keys,
  and the toggle.

## Tree children from a server (3b)

Question 3 below is answered: server children are in scope. The prior art agrees on the shape:
AG Grid sends the group keys of the path with each request and the app marks groups through
`isServerSideGroup` and `getServerSideGroupKey` ([SSRM tree data](https://www.ag-grid.com/vue-data-grid/server-side-model-tree-data/));
MUI X has the data source return the rows of one nested level for the `groupKeys` it was sent and
asks for a child count, `-1` when it is unknown ([server-side tree data](https://mui.com/x/react-data-grid/server-side-data/tree-data/));
Kendo and Ignite UI render the toggle from a `hasChildren` field that the server computes. None of
the pages read says how a filter keeps ancestors or how paging counts children; this section decides both.

Decisions:

1. **The hook lays the view out; the core builds no client tree under server children.** As for server
   groups (`buildServerGroupView`, `layoutView`), the hook hands the core a flat `data` array in view
   order plus a `ServerTreeLayout`: per view row its parent view row, level, position in set, set size,
   and child count. The core turns it into the same view shape that the client tree uses and runs no
   tree build, so an unloaded row inside a child list keeps its place in that list and never becomes a
   root. A request asks for the children of one parent, and the grid files every row of the answer under
   that parent. A row whose `getParentId` names another parent gets one development warning; the list wins.
2. **Request.** `useDataGridServerRows` adds `tree: { parentId: string | null }` to the request that
   it already sends (`null` asks for the roots). The spec fields (`sort`, `filter`, `search`) apply
   to every level. `parentId` is bounded to 1,024 characters and is untrusted input on the server.
   There is no depth limit in the request. The set of open parents is capped by `normalizeExpanded`
   (10,000), as for groups.
3. **Answer.** The answer to a tree request is a rows answer, as today: `rows`, the row count of
   that list, and no new field. Whether a row can open comes from the consumer's `hasChildren(row)`
   option of the hook: `false` or `undefined` is a leaf, `true` opens with one placeholder row until the
   list lands, and a number is the child count that sizes the placeholder rows (as `childCount` sizes
   an unloaded group list today). The flag must reflect the current spec; a list that a filter empties
   turns its parent into a leaf (decision 5).
4. **Lists.** The group store (`data-grid-server/group-lists.ts`, `GroupStore.lists`) keys each list by
   a string id, but its lists carry a `path` of column and key segments, and `listFor` derives the
   list kind from the path length against `groupBy` and the child id from `groupBy[path.length]`. A
   tree list uses the id `tree:<parentId>` (roots: `""`, the id of the top group list) and a parent id in place of the path, so
   step 3c generalizes those three places (`listFor`, the child id in `layoutView`, the kind) rather
   than reusing them untouched; the blocks, held blocks, and block budget do not depend on the path.
   Tree and `groupBy` exclude each other, so no list holds both. A parent is a data row (editable),
   never a placeholder.
5. **Filter and search.** The server returns, at every level, the rows that match or have a matching
   descendant. The grid keeps every row that it holds and opens the path: the rule of the client
   tree under `filterMode="server"`. A list that the filter empties collapses its parent to a leaf.
   A parent that the server returns because of a matching descendant opens, and its list loads only
   under decision 12.
6. **Sorting.** The server orders each list. `sortMode="server"` keeps the answer order; the client
   never re-sorts a server list.
7. **Paging.** Scroll mode: the roots load in blocks as the roots of a groups answer do, and each open
   parent loads its children as blocks of its own list. Server pagination: a page is N roots; the
   open children of those roots load beside them and do not count toward the page size, and a child
   list loads in blocks of `pageSize` rows, bounded by the held-block budget of the groups store. The
   row count and `aria-setsize` come from each list's count.
8. **Writes.** A row inserted, edited, or deleted in a child list refreshes that list. Moving a row to
   another parent is a write of the consumer's parent field and refreshes both lists. A parent that is
   deleted drops its list and refreshes the list above it; the server decides where the children go,
   because a server grid cannot turn children into roots on its own.
9. **Errors.** A failed child request keeps the parent collapsed with a retry in its row, and keeps the
   held rows on screen. It never blanks the grid (AGENTS.md, "Visual stability").
10. **Query layer.** The ORM adapters do not answer `tree` requests in this series: the column map has
    no parent-id predicate. A follow-up issue adds `tree` to the query layer and its four adapters.
    Step 3c adds the refusal with its test: a request with a `tree` key to `parseQuery` answers
    `unsupported`, so that no child request silently answers the roots.
    **Built in issue 109.** The column map takes `parentKey: true` on the parent column, next to `primaryKey`. It is typed by the
    map, and every adapter gets it without an option of its own. A tree answer adds `childCount` to each row; `hasChildren`
    returns it. A filter climbs from the matches to their parents by primary key (`WITH RECURSIVE`, `UNION`). The climb has no
    depth limit: `UNION` drops an id already found, so a cycle ends and no row is walked twice. A limit would count from the
    match, not from the root, and would drop the top-level row of a deep match. `rowScope` tests the match and every row of
    the climb, so another tenant's row neither keeps a parent nor carries the climb. Prisma refuses a filter on a tree. A row
    whose parent does not exist, and a cycle without a root, are in no list; the client tree shows such rows as roots.
11. **Cycles on a server.** A row whose id is already on the ancestor path of its list is refused with
    one development warning and a test; `tree-index.ts` breaks cycles only for client rows. Lists keyed
    by parent id and `expanded` by id would otherwise let two lists hold each other and the layout never end.
12. **Request bound.** `expandAll`, `mode: "expanded"`, a restored view, and decision 5 all open many
    parents. A child list loads only while its parent is open and its placeholder rows fall inside the
    rendered rows plus the overscan; every other open parent shows its placeholder rows sized by the
    count. This is how an open group list loads today (to verify in step 3c before building: read how
    `expandAll` behaves in the server group hook).

Parity: the `tree-data` matrix row is `supported` in client and in server modes, with the server
evidence paths named in the matrix. Tests: hook unit tests for the request and the list keys,
`tests/parity/tree.parity.test.tsx` with a fake server, and a browser frame-timeline test for an
expand that loads children (no empty body, no header without rows).

## Open product questions

1. Does a filter match on a parent also show its non-matching children? Recommendation: no; a filter
   shows matches and their paths only. An `includeDescendants` filter option can follow if users ask.
2. Does deleting a parent delete its descendants? Recommendation: no; delete removes exactly the
   selected records, and children become roots. Silent cascading deletes lose data the user did not
   select.
3. Should tree mode support lazy (server-side) children? Recommendation: a separate item after this
   one, with a `hasChildren` hint and a per-parent fetch.
