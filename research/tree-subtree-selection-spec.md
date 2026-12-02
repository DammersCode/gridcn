# Tree subtree selection (`checkSubtree`, T9)

Status: spec, 2026-12-02. Inspect it before any code is written. Release 2.2.0.

Code citations point to `feat/w6-tree-heights-detail` at 079ac155. Paths are relative to `registry/default/blocks/`. Design input: `.crew/design-2-2-features.md` §13 T9 and its amendments. This spec replaces §13 where the two differ.

User decision (2026-11-30, final): a checked parent cascades. Delete, duplicate and move take the descendants that are checked through the parent. `onBeforeDeleteRows` shows the full list.

Rule for this spec: every reader of checked rows gets the same answer. No reader shows one set of rows while an action works on another. An action either cascades or refuses with a reason.

## 1. Model

### Terms
GLOSSARY.md does not have these terms yet. Adding them is a follow-up.

- **Check decision**: a row id stored with `checked` or `unchecked`, plus one default `all` for rows with no decided ancestor. Decisions are stored by id, not by view row, so they work for closed parents and for server rows that are not loaded.
- **Own state** of row R: the decision of R or of its nearest decided ancestor. If neither R nor any ancestor has a decision, R takes `all`.
- **Kept rows (K)**: the rows the tree view keeps on the current page. On the client these are the rows the filter keeps plus their ancestors, including rows under closed parents (`treeLeavesOf`, `store/tree-view-dispatch.ts:102`). On the server these are the rows the server returns for the current spec. A page always holds whole root subtrees (`store/view-paging.ts:13`), so a subtree never crosses a page boundary.
- **Shown state** of R ∈ K: it summarizes R and its kept descendants. It is `checked` when all of them are checked by own state, `unchecked` when none is, and `mixed` otherwise. The marker shows exactly this state.
- **Checked set (C)**: the rows of K whose shown state is `checked`. **Every reader and every action in §3 uses C.** A mixed parent is not in C, but its checked descendants are.
- **Rows a filter or page change hides**: rows whose own state is checked, decided or inherited, that the current filter or page hides. This is the existing hidden-checked-rows rule (`store/types.ts:183-186`), applied to every hidden row whose own state is checked:
  - Under `checkedRowsLifetime="across-filters"`, they are **remembered rows**. They stay out of every row action, are counted in `hiddenCount` and in the status bar, and are listed in `getSelectedRows`.
  - Under `until-cleared` and `until-click`, they lose their check, as today. A decided row loses its decision. An inherited row gets an `unchecked` decision, so after the filter clears, its parent shows mixed.
  - So every row is either in C, remembered, or unchecked. No row falls outside all three.
- **Where remembered rows live**: they are derived from the rule, and `hiddenCheckedRowIds` stays empty under `checkSubtree`. Every reader of that field instead reads the remembered rows through the seam (§2): `onlyHiddenRowsChecked` (`store/hidden-checked-rows.ts:45`), `hiddenAfterDelete` (`store/data-write.ts:479`), the `hiddenCount` of `requestDelete` (`:543`), and `useDataGridHiddenCheckedCount` (`store/hooks.ts:750`).

### Why a mixed parent is not in C
A mixed parent may hold a check of its own, but its box shows mixed. Deleting it while the box shows mixed would act on something the box does not show. On a server with foreign-key cascades, it would also delete the unchecked child with it. AG Grid and MUI also derive the parent's state from its children (from memory, not verified).

### Gestures turn into decisions
- **Click or Space on a marker** (`rows/marker-cell.tsx:138-143`, `interaction/dispatch-grid-action.ts:312`):
  - On an unchecked or mixed row: set R to `checked` and remove every decision below R.
  - On a checked row: set R to `unchecked` and remove every decision below R.
- **Range (Shift click, `checkRowRange`, `store/create-store.ts:1099`)**:
  - Each view row in the range gets the target decision.
  - A closed parent in the range takes its subtree.
  - An open parent whose shown descendants run past the end of the range gets opposite decisions for those descendants. That parent then shows mixed and is not in C.
  - Result: the range checks its shown rows and the subtrees of its closed parents. An open parent that the range edge cuts ends up mixed.
- **Header box** (`rows/marker-header.tsx:58-68`):
  - Without a filter: set `all` and clear the decisions.
  - With a filter on the client: behave as if every kept root were clicked (see "check under a filter" below).
  - On a server tree: set `all`. The spec is read when the selection is read, as `allMatching` does today (`store/selected-rows.ts:17-25`).
- **Check under a filter (client)**: checking R also adds `unchecked` decisions for the loaded descendants of R that the filter hides. You check what you see (MUI's documented rule). A server tree cannot do this for rows it has not loaded (open risk 2).
- **Reset of the rule**: Escape, `clearSelection`, Ctrl+A `selectAll`, and a `until-click` cell or column gesture reset the rule. These are the writers that empty the row channel today (`store/create-store.ts:1140`, `:1232`).
- **Collapse and expand**: they never change the rule, so C stays the same. This is the point of the feature.

### State and bounds
- **Store state**:
  - One opaque field, `treeChecks: TreeCheckRule | null`. It is `null` without `checkSubtree`.
  - `selection.rows` is derived from the rule after each rule write and each view rebuild. It holds the view rows of C.
  - A second derived channel marks the view rows that show mixed.
  - The O(n) post-order pass runs in the tree flatten pass the grid already pays for (`store/tree-view-dispatch.ts:46`).
- **Decision lifetime**:
  - Decisions stay under `MAX_HIDDEN_CHECKED_ROWS` (100,000, `store/hidden-checked-rows.ts:11`). Past the cap, the grid fails closed, never open: a dropped `unchecked` decision would widen a cascade.
    - A gesture that would pass the cap changes nothing.
    - A view rebuild that would pass the cap clears every check. This is what the "all matching" carry does when its exclusions outgrow the cap (`store/hidden-checked-rows.ts:108-109`).
    - Both use the existing cap warning.
  - Deleting a row drops its decision. `replaceRowIds` renames it (same place as `hiddenCheckedRowIds`, `store/data-write.ts:1359`).
  - On the client, a data swap drops decisions for ids that are gone. On a server tree, ids outside `data` are kept (window mode).
- **New rows inherit**: a row inserted or loaded under a checked parent shows checked. This includes a server child that loads later.

## 2. Seam (core) and slot (tree feature)

- **Tree slot** (`tree-data.ts:6`, `store/tree-ops.ts:6`): `treeOps` gains one member, `checks`. It holds:
  - evaluation of the rule (shown state, C, the mixed channel);
  - the gesture-to-decision mapping and the carry on view rebuilds;
  - renames and forgets;
  - `selectedRows` (the `ids` value, or the server `tree` value);
  - the duplicate order and the parent ids.

  New file: `store/tree-checks.ts`. The grid reaches it through `featureByView` (`store/feature-slots.ts:74`), as every tree reader does today. A grid without `tree={treeData}` bundles none of it.
- **Core seam**:
  - One helper, `checkedRowIds(s)` / `checkedDataRows(s)`, in a new `store/checked-rows.ts`. It returns C in tree order (each parent before its descendants), without remembered rows. Without a rule, it maps `selection.rows` exactly as today.
  - Every reader in §3 calls this helper. That makes the "one answer" rule true by construction.
- **Prop**:
  - `checkSubtree?: boolean`, default `false`. It lives in the new `store/feature-props.ts` (pre-step P0).
  - It is added to the tree props that `withoutMissingFeatures` strips when there is no tree feature (`store/feature-slots.ts:37-42`).
  - Without a tree view (no `tree`, or `getParentId` on a window with `totalRowCount`), the prop is ignored with a development warning.
- **File ceilings**: `store/types.ts`, `store/create-store.ts` and `store/data-write.ts` have no headroom.
  - The five check actions (`setRowChecked`, `setRowCheckedAt`, `setAllRowsChecked`, `selectAllMatching`, `checkRowRange`; `store/create-store.ts:1171`, `:1178`, `:1186`, `:1203`, `:1099`) move into a new core file, `store/check-actions.ts`. The seam lives there.
  - Duplicate ordering lives in the slot, and `data-write.ts` gets one member call.

## 3. Every reader of checked rows

Column guide: **Now** is current behavior with file:line. **New** is the behavior under `checkSubtree`; without the prop nothing changes. **Test** is the test written first, which fails on today's code. **Core** is the core gzip estimate, not measured. **Breaking** lists a Breaking entry if one is needed.

### R1 `getSelectedRows` / `useDataGridSelectedRows`
- **Now**: `readSelectedRows` (`store/selected-rows.ts:85-98`) returns `ids` for the view rows of the channel plus the remembered ids. Rows under a closed parent are absent. Called from `store/api.ts:81`; the hook is at `store/hooks.ts:701`.
- **New**:
  - On a client tree: mode `ids` with C in tree order (collapsed rows included), then the remembered ids. `count` = length. The `allMatching` mode is never entered.
  - On a server tree: mode `tree` (§4).
- **Test**: `store/tree-checks.test.tsx` "getSelectedRows lists the descendants of a checked closed parent in tree order", plus "lists no mixed parent".
- **Core**: ~25 B (branch to `checks.selectedRows`).
- **Breaking**: yes, B1 (§6).

### R2 `onSelectionChange`: `SelectionState.rowIds` and `details.getRowIds()`
- **Now**:
  - `deriveRowIds` (`store/selection-state.ts:87-96`) reads view rows only. The cache is at `store/create-store.ts:508`.
  - The `rowIds` docs say "the checked rows in the view" (`types.ts:74`).
  - `getRowIds` is the union of the channel and the ranges (`store/selection-change.ts:9`).
- **New**:
  - `rowIds` is C in tree order without remembered rows: collapsed rows on a client tree, loaded rows on a server tree.
  - `getRowIds` is C plus the rows of the ranges.
  - Expand and collapse do not fire `onSelectionChange`, because C does not change.
  - The `rowIds` JSDoc gains the `checkSubtree` clause.
- **Test**: "collapsing a checked parent fires no onSelectionChange", and "rowIds of a checked closed parent hold its descendants".
- **Core**: ~40 B.
- **Breaking**: no (opt-in).

### R3 Controlled `selection` and `setSelection`
- **Now**: `resolveSelectionState` drops ids outside the view and warns (`store/selection-state.ts:147`, `:213-226`). A row under a closed parent is lost.
- **New**:
  - Under `checkSubtree`, `rowIds` resolves against K, not the view.
  - A value whose loaded ids equal C keeps the current rule. So an exact echo is a no-op and loses nothing, not even unloaded server subtrees.
  - Any other value becomes the minimal rule for exactly the listed loaded rows: one O(n) normalization in tree order. Unloaded server rows inherit from their nearest listed or unlisted loaded ancestor.
- **Test**: "an echoed rowIds keeps a closed checked parent and its mixed sub-parent", and "a server tree echo keeps the unloaded subtree".
- **Core**: ~30 B.
- **Breaking**: no.

### R4 Export, scope `checked-rows` (and the checked part of `selection`)
- **Now**: `checkedViewRows` (`data-grid-io/export-grid.ts:161`, used at `:185` and `:205`) walks the channel's view rows. Lazy holes are dropped (`:195`).
- **New**:
  - Uses `checkedDataRows(s)`: client C in tree order.
  - On a server tree, the §4 rule for value reads applies.
  - Pivot is unchanged (a tree has no pivot).
- **Test**: `data-grid-io/export-grid.test.ts` "checked-rows exports the descendants of a checked closed parent".
- **Core**: 0. The io add-on grows by ~40 B.
- **Breaking**: no.

### R5 Copy, cut, Delete key (clear contents)
- **Now**:
  - `resolveCopyScope` takes the view-row runs of the channel (`clipboard/use-grid-clipboard.ts:53-56`).
  - Cut uses the same scope (`:727`).
  - `deleteSelection` clears `selectionRects` over view rows (`store/data-write.ts:1133-1157`).
  - The paste anchor is the first checked view row (`clipboard/use-grid-clipboard.ts:267`).
- **New**:
  - When no range is set, copy, cut and clear take C in tree order, all visible columns. `maxWriteCells` caps cut and clear as today (`data-write.ts:1139-1143`), and undo restores them.
  - On a server tree with unloaded checked rows, the §4 rule applies: copy reads the loaded rows, while cut and clear refuse.
  - Paste and fill stay anchored on a cell: unchanged.
- **Test**:
  - `clipboard/copy-tree-checks.test.tsx` "copy and cut of a checked closed parent cover its subtree".
  - "clear contents of a checked closed parent clears the subtree and undo restores it".
  - "server tree cut refuses, and copy announces the left-out rows".
- **Core**: ~50 B.
- **Breaking**: no.
- **New label**: `tree.checkedRowsUnloaded`, plus a catalog row.

### R6 Status bar
- **Now**:
  - The hidden count is `useDataGridHiddenCheckedCount` = `hiddenCheckedRowIds.size` (`store/hooks.ts:750`, shown at `data-grid-status-bar/status-bar.tsx:76`).
  - The "select all matching" banner shows when the page rows are checked (`:107-109`).
  - Cell stats walk `selectionRects` over view rows (`use-data-grid-selection-stats.ts:37`).
- **New**:
  - The hidden count is the number of remembered rows, decided or inherited: exactly the `hiddenCount` that `onBeforeDeleteRows` gets. Rows under closed parents are not "hidden" in this sense, because actions take them and the parent box shows them.
  - The escalate banner never shows: the header box already covers the whole tree, including server rows that are not loaded.
  - Stats over the checked part walk C. On a server tree, the §4 rule for value reads applies.
- **Test**: `data-grid-status-bar/status-bar-tree-checks.test.tsx` "a checked closed parent shows no hidden count and no select-all banner", and "Sum includes the collapsed checked rows".
- **Core**: ~15 B (hook). The status-bar add-on grows by ~60 B.
- **Breaking**: no.

### R7 Select all, header tri-state, counts, announcements
- **Now**:
  - `allRowsSelectedState` compares the channel with the view length (`store/hooks.ts:759-764`).
  - `setAllRowsChecked` and `selectAllMatching` work on view rows (`store/create-store.ts:1186`, `:1203`).
  - `checkedTotal` counts channel rows plus hidden ids (`store/selected-rows.ts:73-82`). It feeds the `rowsChecked` announcement (`store/create-store.ts:142-149`).
  - `matchingRowTotal` counts tree leaves (`store/matching-total.ts:14-16`).
- **New**:
  - The header is `checked` when C = K, `indeterminate` when C or any `checked` decision is non-empty, and `unchecked` otherwise.
  - `setAllRowsChecked` and `selectAllMatching` follow the header box rule (§1) and return `{ ok: true }`.
  - `checkedTotal` is |C| + remembered on the client. On a server tree it is `null` while an unloaded row inherits a check; the announcement then reads the loaded count with the existing approximate form.
- **Test**: "header shows checked after checking every root with closed parents", and "the announcement counts the collapsed descendants".
- **Core**: ~40 B.
- **Breaking**: no.

### R8 Presence entries
- **Now**: `toPresenceEntries` sends `details.getRowIds()` (`data-grid-presence/to-presence-entries.ts:21-32`). The store caps ids at 10,000 (`data-grid-presence/presence-store.ts:124`).
- **New**: R2's `getRowIds`. Client: C including collapsed rows. Server: loaded rows only. The existing 10,000 cap truncates, and that is acceptable because a highlight is a display hint and never an action target.
- **Test**: `to-presence-entries.test.ts` "a checked closed parent sends its descendants".
- **Core**: 0.
- **Breaking**: no.

### R9 Server selection descriptor, `parseSelection`, every adapter
- **Now**:
  - `DataGridSelectedRows` has two modes, `ids` and `allMatching` (`store/selected-rows.ts:9-26`).
  - `parseSelection` rejects any other mode with `invalid-request` (`data-grid-server-query/parse-selection.ts:70`). An old server therefore fails loudly on the new shape.
  - All four adapters go through one entry, `createGridQuery` (`create-grid-query.ts:287`): drizzle `create-drizzle-grid-query.ts:79`, kysely `create-kysely-grid-query.ts:64`, prisma `create-prisma-grid-query.ts:309`, supabase `create-supabase-grid-query.ts:193`.
  - The query layer already refuses tree requests, because its column map has no parent predicate (`parse-query.ts:239-240`).
- **New**:
  - A server tree with `checkSubtree` emits mode `tree` (§4).
  - `parseSelection` throws `unsupported` at `["selection","mode"]` with the hint "answer a tree selection in your own handler; read it with parseTreeSelection". So all four adapters refuse the same way.
  - The new `parseTreeSelection(input, options)` sits next to `parseTreeParent` (`data-grid-server/parse-server-spec.ts:129`).
- **Test**:
  - `parse-selection.test.ts` "mode tree is unsupported with the parseTreeSelection hint".
  - One case per adapter test file: "selection() rejects mode tree".
  - `data-grid-server/parse-tree-selection.test.ts`: bounds and the evaluation recipe against `tree-fake-server.test-helper.ts`.
- **Core**: 0 runtime (type only). server-query +~50 B. data-grid-server +~400 B.
- **Breaking**: B1.

### R10 Delete (keyboard, context menu, `deleteRowsAt`)
- **Now**:
  - `rowOperationTargets` returns view rows (`store/row-operation-targets.ts:13-18`), used by the keyboard (`interaction/dispatch-grid-action.ts:108-112`, `:395`) and the menu (`data-grid-context-menu/menu-items.tsx:182`).
  - `requestDelete` (`store/data-write.ts:524`) passes `rowIds` and `hiddenCount` (`:543-547`).
  - A checked closed parent deletes only itself, and its children become roots (`research/tree-data-spec.md:279-281`).
  - An async gate drops a stale verdict when `selection.rows` or `hiddenCheckedRowIds` changed (`data-write.ts:559-560`).
  - On a server tree, delete is refused with `server-groups` (`data-write.ts:527`).
- **New**:
  - Targets are `checkedRowIds(s)`: C in tree order, including collapsed rows, without remembered rows. The keyboard and the menu call `actions.deleteRows(ids)`, which already resolves rows under closed parents by id (`data-write.ts:1286-1307`).
  - `onBeforeDeleteRows({ rowIds, hiddenCount })`: `rowIds` is the full cascaded list. `hiddenCount` is the number of remembered rows.
  - A deleted parent in C can leave descendants behind in two cases. Both become roots, as today's tree delete does:
    - filter-hidden rows that hold an `unchecked` decision (§1);
    - remembered rows, which `hiddenCount` reports.

    A row the user unchecked inside a mixed parent never loses its parent, because a mixed parent is not deleted.
  - The async gate also drops a stale verdict when `treeChecks` changed. A decision change under a closed parent changes C without changing the view channel.
  - Ranges and the active-row fallback act on exactly their rows and never cascade: the cascade belongs to checks.
  - Direct `deleteRows(ids)` and `deleteRowsAt(rows)` act on exactly the given rows.
  - On a server tree: still refused with `server-groups`. The app deletes through R9.
- **Test**:
  - `store/tree-checks.test.tsx` "Mod+Shift+Backspace on a checked closed parent deletes its subtree and onBeforeDeleteRows lists every id".
  - "a mixed parent survives the delete of its checked children".
  - "a remembered row stays and counts in hiddenCount".
  - "an async onBeforeDeleteRows verdict is dropped after a decision under a closed parent changed".
- **Core**: ~40 B.
- **Breaking**: no (opt-in).

### R11 Duplicate (keyboard, menu, `duplicateRows`)
- **Now**:
  - `duplicateRows(ids)` maps ids to view rows and silently skips rows under a closed parent (`store/data-write.ts:1309-1319`). This differs from `deleteRows(ids)`.
  - `duplicateRow(row, index, ctx)` gets `{ signal }` only (`store/types.ts:295`, `store/gate-signal.ts:7`), so a copied child keeps naming the original parent.
  - On a server tree, duplicate is refused with `server-groups` (`:1324`).
- **New**:
  - Targets are C, through `actions.duplicateRows(ids)`. That call now resolves ids under closed parents (B2).
  - Copies are built top-down by depth. In a tree, `ctx.parentId` is the id of the parent's copy when the same action copies that parent, else the source's own parent id. This mirrors `createRow`'s `ctx.parentId` (`store/types.ts:285`).
  - If `duplicateRow` returns promises, each depth level waits for the level above it inside the same gate run. The existing abort rules apply (`data-write.ts:697`).
  - A copy whose `getParentId` differs from `ctx.parentId` gets a development warning once per grid, with a catalog row.
  - On a server tree: still refused.
- **Test**:
  - "duplicating a checked closed parent copies its subtree under the parent's copy".
  - "async duplicateRow gets the parent copy's id for each level".
  - "duplicateRows(ids) copies a row under a closed parent".
- **Core**: ~60 B.
- **Breaking**: B2.

### R12 Move (keyboard Mod+Shift+Arrow, drag reorder, `reorderRows`, `moveRowsBy`)
- **Now**:
  - `moveBlockedReason` refuses every move in a tree with `view-ordered` and a development warning (`store/data-write.ts:735-742`).
  - On a server tree, move is refused with `server-groups` (`:737`).
- **New**: unchanged. Moves refuse in every tree with those reasons. A cascading move has no code path, and this spec does not create reorder or reparent semantics (open risk 1).
- **Test**: a regression guard. It passes on today's code, because nothing changes here: "Mod+Shift+ArrowDown on a checked closed parent reports moveRows skipped with view-ordered and changes no data".
- **Core**: 0.
- **Breaking**: no.

### R13 Context menu checks (`selection-queries.ts`), overlays, `body.tsx`
- **Now**: these read `selection.rows` for view rows (`data-grid-context-menu/selection-queries.ts:5`, `overlays.tsx:365`, `body.tsx:306`).
- **New**: unchanged. They read the derived view channel, which holds the view rows of C. The marker cell additionally reads the mixed channel: Base UI `indeterminate`, which gives `aria-checked="mixed"`.
- **Test**: a browser test, `rows/marker-cell-tree-checks.browser.test.tsx`: "a parent with one unchecked child shows aria-checked=mixed; Space on it checks the subtree", with axe.
- **Core**: ~50 B (marker).
- **Breaking**: no.

## 4. Server contract

- **Mode**: a server tree (`useDataGridServerRows` with `getParentId` and `hasChildren`, `data-grid-server/tree-lists.ts:27`) always uses `checkedRowsLifetime="across-filters"` (`use-data-grid-server-rows.ts:691`). Under `checkSubtree`, `getSelectedRows()` returns:

```ts
{ mode: "tree"; all: boolean; checkedIds: readonly string[]; uncheckedIds: readonly string[]; mixedIds: readonly string[]; count: number | null; spec: ServerSpec }
```

- **Who evaluates**: the app's handler. Row R is selected when all three hold:
  1. Its nearest ancestor-or-self in `checkedIds ∪ uncheckedIds` is in `checkedIds`, or there is none and `all` is true.
  2. R is not in `mixedIds`. These are rows whose own state is checked but that sit above an `uncheckedIds` entry. The client knows them, because a decided row was loaded when it was decided.
  3. R is in `checkedIds`, or R matches `spec` (filters and search, read at read time as `allMatching` does).

  Clause 3 keeps a row the user checked directly selected while the spec hides it. Inherited rows follow the spec. A server cannot tell an inherited row that was hidden when it was checked from one hidden later, so it leaves out both. The client remembers the second kind (open risk 2). The docs give a recursive CTE recipe. `count` is `null` unless every inheriting subtree is loaded.
- **Value readers and writers on a server tree** (one rule for R4, R5 and R6): C can hold rows that are not loaded.
  - **Reads** (copy, export `checked-rows`, status stats) take the loaded rows of C. Copy and export announce the label `tree.checkedRowsUnloaded`, and stats show the existing `≈` approximate flag.
  - **Writes** (cut, clear contents) refuse. They write nothing, announce the same label, and give a development warning once.
  - Delete, duplicate and move are refused with `server-groups`, as today.
  - Presence sends the loaded rows, as R8 says.
- **Request bounds**: `parseTreeSelection` reads `{ selection }` and checks:
  - `mode` is `"tree"` and `all` is a boolean;
  - each id is a non-empty string of at most 1,024 characters (`MAX_PARENT_ID_LENGTH`, `data-grid-server/parent-id-limit.ts:2`);
  - all three lists together hold at most 100,000 ids, the client's cap on decisions;
  - `spec` passes `parseServerSpec` (`parse-server-spec.ts:79`) with the caller's column rules.

  Every failure is a `ServerSpecError`. It returns the lists and the parsed spec. The handler passes ids as parameters.
- **Response**: the app decides. The grid sends the value and reads nothing back.
- **Client mode**: everything is evaluated on the client. No request shape changes.
- **Lazy and scroll sources**: not applicable. A client tree needs every row (`store/tree-view-dispatch.ts:34-36`).
- **Parity matrix**: add a `checkSubtree` row to `research/parity-matrix.json`:
  - client: `supported`;
  - server tree: `supported` (descriptor plus handler);
  - lazy and scroll: `n/a`, with the reason above.

  Then run `node scripts/verify-parity.mjs --write`.

## 5. Bounds per reader
- Delete, duplicate, export and copy: a cascade never covers more rows than a header select-all does today, so there is no new cap.
- `maxWriteCells` caps cut and clear.
- Export: `maxRows` caps.
- Stats: `MAX_STATUS_CELLS` caps with `≈`.
- Presence: truncates at 10,000.
- Decisions and the server lists: 100,000. Past it, the grid fails closed (§1): a gesture changes nothing, and a rebuild clears the checks. `parseTreeSelection` refuses more ids.
- `maxSelectionIds` and `maxBoundIds` do not apply, because `parseSelection` refuses mode `tree`.

## 6. Breaking entries (rows on `breaking-changes-2-2*.mdx`, CHANGELOG `**Breaking:**`)
- **B1 `selected-rows-tree-mode`**: `DataGridSelectedRows` gains mode `"tree"`. An exhaustive `switch` on `mode` fails to compile for every consumer, also without `checkSubtree`. Migration: handle `"tree"` with `parseTreeSelection`, or throw. `parseSelection` answers it with `unsupported`.
- **B2 `duplicate-rows-closed-parent`**: `duplicateRows(ids)` now duplicates a row under a closed tree parent. Before, it skipped the row silently, unlike `deleteRows(ids)`.
- Additive, no entry needed: `checkSubtree`; `ctx.parentId` on `duplicateRow` in a tree; `parseTreeSelection`; the label `tree.checkedRowsUnloaded`.

## 7. Size (gzip estimates, not measured; measure on the post-fix-lane baseline)
- **Core**: R1 25 + R2 40 + R3 30 + R5 50 + R6 15 + R7 40 + R10 40 + R11 60 + R13 50 + gestures (`check-actions.ts`) 90 + carry, rename and forget 40 + prop strip 15 ≈ **0.5 KB**. Design §0 assumed 0.25 KB, so this needs a place in the budget table (open risk 4).
- **Tree slot** `store/tree-checks.ts`: ≈ 1.8 KB.
- **Add-ons**: io 40 B, status bar 60 B, server-query 50 B, data-grid-server 400 B.

## 8. Standing rules ("Every feature brief carries", AGENTS.md)
- **Isolated callbacks**: `onBeforeDeleteRows`, `duplicateRow` and `getParentId` are already isolated and reported once per grid (`store/data-write.ts:547-550`, `parentIdOf` in `store/feature-slots.ts`). The cascade adds no new callback.
- **Sync values**: no new callback expects a sync value. `duplicateRow` already accepts a promise.
- **View rebuilds**: no new inline function prop. `checkSubtree` is a boolean, and toggling it remounts the rule (a development warning when it changes after mount, like `tree`).
- **Messages and labels**: catalog rows for four messages: prop without tree, decision cap (reused), duplicate parent mismatch, server copy/cut/clear refused. Label `tree.checkedRowsUnloaded`.
- **Opt-out, manual equivalent, policy hook**:
  - Opt-out: `checkSubtree={false}`, the default.
  - Manual equivalent: `actions.setRowChecked(rowId, checked)` works on a row under a closed parent under `checkSubtree`. Today it does nothing there (`store/create-store.ts:1176`). `getSelectedRows()` returns the cascaded set.
  - Policy hook: `onBeforeDeleteRows` (refuse or narrow the cascade), and `ctx.parentId` for copies.
- **Release work**: docs page through the simple-english skill, CHANGELOG, the gates, and `pnpm test:compiler`.

## 9. Design text this spec replaces
- §13 "Row actions … keep acting on visible checked rows only. No silent cascade." Replaced by R10 and R11: they cascade, with the full list in `onBeforeDeleteRows`.
- §13 "The status bar and select-all also keep counting view rows." Replaced by R6 and R7.
- §13 tests "delete targets equal visible checked rows" and "select-all and counts unchanged". Replaced by the tests in R6, R7 and R10.
- §13 "Breaking: no". Replaced by B1 and B2.
- `.crew/rounds/decision-review.md` §6 (no cascade). Superseded by the user decision of 2026-11-30.

## 10. Open risks
1. **Move cannot cascade.** The user decision names move, but every move in a tree is refused today (`store/data-write.ts:735-742`). This spec keeps the refusal (R12). Ask the user to accept the refusal, or open tree move (reparenting) as its own item.
2. **Server trees cannot apply "check what you see" to rows they have not loaded.** Inherited server rows follow the spec at read time (the `allMatching` precedent), so a filter change after a check can widen a checked subtree. The client prevents this with check-time `unchecked` decisions. In the other direction, the server leaves out inherited rows that a later filter hides, while the client remembers them. So the two modes differ only in these two cases. Mitigation options:
   - drop inheritance on a server spec change;
   - accept it and document it.

   Needs a decision before code.
3. **Desync between the rule and `selection.rows`.** Every writer of the row channel must go through the rule, or the derived channel drifts from C. Writers include `remapSelectionRows`, `offsetSelectionForRows`, `removeRowFromSelection`, the row-range gesture, `selectAll`, the until-click paths, and the data-write carry. Mitigation: a sweep test that runs each writer under `checkSubtree` and asserts that the derived channel equals the view rows of C.
4. **Budget.** The core seam is ≈ 0.5 KB, against the 1,000 B headroom that other items also claim. Cutting R6 stats and the R5 server refusal saves only ≈ 70 B. The standing budget rule decides.

Further risks:

- **Mixed-parent semantics (§1).** A parent with its own check and one unchecked child is not deleted. A user who checked the parent and then unchecked one child may expect the parent to be deleted. Prior art (AG Grid, MUI) supports this choice, but it is from memory and not verified.
- **Clear contents and cut have no confirmation gate.** They can rewrite many rows the user cannot see. Undo and `maxWriteCells` are the only guards.
- **P0 must land first.** The file ceilings leave no room in `store/types.ts`, `store/create-store.ts` or `store/data-write.ts` until pre-step P0 and `store/check-actions.ts` exist.
- **Opaque slot type.** Wait for TYPES' opaque `DataGridTreeFeature` (T1), so that the `checks` member is no public surface.
