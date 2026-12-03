# Tree subtree selection (`checkSubtree`, T9)

Status: spec, 2026-12-02. Inspect it before any code is written. Release 2.2.0.

Code citations point to `feat/w6-tree-heights-detail` at 1c4d2e79. A path that starts with a block name (`data-grid-io/`, `data-grid-server/`, ...) is relative to `registry/default/blocks/`; every other code path is relative to `registry/default/blocks/data-grid/`. `research/`, `content/` and `scripts/` paths are relative to the repo root. Design input: `.crew/design-2-2-features.md` §13 T9 and its amendments. This spec replaces §13 where the two differ. Revised after the inspections in `.crew/rounds/t9-spec-inspect.md` and `.crew/rounds/t9-spec-inspect-2.md`.

User decision (2026-11-30, final): a checked parent cascades. Delete, duplicate and move take the descendants that are checked through the parent. `onBeforeDeleteRows` shows the full list.

Pilot decisions (recorded in `.crew/rounds/t9-spec-inspect.md`, and the server header box in `.crew/rounds/t9-spec-inspect-2.md` item 3; final; the move decision narrows the user decision above):
- **Move stays refused.** `reorderRows` is a no-op in a tree (`store/data-write.ts:667-670`), so move has no cascade (R12).
- **Filter rule.** A check covers what matched when it was made. A change to filters, join or search never widens it. Rows the grid holds keep their own state. Inheritance into rows the grid does not hold ends, the way `endAllMatching` ends "all matching" (`store/create-store.ts:1410`, `:1433`, `:1451`; `store/sync-props.ts:146-149`, `:644-646`). A sort change does not end it. §1 "Spec changes" applies this rule.
- **Paging rule.** K is per page. The header box on a paged tree checks each kept root on the page (§1 "Header box"). "Paged" means the store pages the view (`pageSize !== null`, `viewWindowOf` at `store/compute.ts:467-468`), which is a client tree. A server tree in pages mode pages in the hook (`data-grid-server/use-group-blocks.ts:81`, `:351`), so the store holds one page as its whole view. On a server tree, in pages and scroll mode alike, K is the rows the store holds (§1 "Terms").
- **Server header box.** On a server tree the header box applies the click rule to each held root. It sets `all` only while the view holds unloaded rows, as today: the box escalates to "all matching" only then (`store/create-store.ts:1190`, `viewHoldsUnloadedRows` at `:155-157`; `content/docs/(build)/selection-shortcuts/checked-rows.mdx:31`). A fully loaded server page checks only that page, today and under `checkSubtree`.

Rule for this spec: every reader of checked rows gets the same answer. No reader shows one set of rows while an action works on another. An action either cascades or refuses with a reason.

## 1. Model

### Terms
GLOSSARY.md does not have these terms yet. Adding them is a follow-up.

- **Check decision**: a row id stored with `checked`, `unchecked` or `exact`, plus one default `all` for rows with no decided ancestor. Decisions are stored by id, not by view row, so they work for closed parents and for server rows that are not loaded.
  - `checked` and `unchecked` cascade: rows below inherit them.
  - `exact` checks the row itself and acts as `unchecked` for every row below it. Only a spec change on a grid that does not hold every row writes it (§1 "Spec changes"). A client tree that filters itself never holds one.
- **Own state** of row R: the decision of R or of its nearest decided ancestor (an ancestor's `exact` counts as `unchecked`). If neither R nor any ancestor has a decision, R takes `all`.
- **Tree result (T)**: every row the tree view keeps for the current spec, on every page. On the client these are the rows the filter keeps plus their ancestors, including rows under closed parents: the computed view keeps the ancestors of each match (`store/tree-view-dispatch.ts:73-74`), and `treeLeavesOf` lists them all (`:102-106`). On the server T is what the server answers for the current spec.
- **Kept rows (K)**: the rows of T on the current page; K = T on an unpaged client view. On a server tree K is the rows of T the store holds: one page in pages mode, the loaded rows in scroll mode. So T is larger than K there when the server's count (`matchingRowTotal`) passes the held data rows, the test today's select-all banner makes (`dataRowsInView`, `data-grid-status-bar/status-bar.tsx:25`, `:109`). A page always holds whole root subtrees (`groupedPageSpan`, `store/view-paging.ts:12-18`), so a subtree never crosses a page boundary.
- **Shown state** of R ∈ K: it summarizes R and its kept descendants. It is `checked` when all of them are checked by own state, `unchecked` when none is, and `mixed` otherwise. The marker shows exactly this state.
- **Checked set (C)**: the rows of K whose shown state is `checked`. **Every reader and every action in §3 uses C.** A mixed parent is not in C, but its checked descendants are.
- **Rows a filter or page change hides**: rows whose own state is checked, decided or inherited, that the current filter or page hides. This is the existing hidden-checked-rows rule (`store/types.ts:174-177`), applied to every hidden row whose own state is checked:
  - Where the store remembers hidden rows, they are **remembered rows**. They stay out of every row action, are counted in `hiddenCount` and in the status bar, and are listed in `getSelectedRows`. The store remembers them only under `checkedRowsLifetime="across-filters"` with `totalRowCount`, or with neither `sortMode="server"` nor `filterMode="server"` (`hiddenCheckedRowsActive`, `store/hidden-checked-rows.ts:28-33`). A server tree passes `totalRowCount` (`data-grid-server/use-group-blocks.ts:721`), so it remembers.
  - Everywhere else they lose their check, as today: under `until-cleared` and `until-click`, and under `across-filters` on a client tree with `sortMode="server"` (SS) or `filterMode="server"` (FS). There the store ignores `across-filters` with a warning (`store/create-store.ts:510-511`, `store/sync-props.ts:264-265`) and drops hidden checks (`store/view-follow.ts:98`, `store/sync-props.ts:639`). A decided row loses its decision. An inherited row gets an `unchecked` decision, so after the filter clears, its parent shows mixed.
  - So every row is either in C, remembered, or unchecked. No row falls outside all three.
- **Where remembered rows live**: they are derived from the rule, and `hiddenCheckedRowIds` stays empty under `checkSubtree`. Every reader of that field instead reads the remembered rows through the seam (§2): `onlyHiddenRowsChecked` (`store/hidden-checked-rows.ts:45-47`), `hiddenAfterDelete` (`store/data-write.ts:479-483`), the `hiddenCount` of `requestDelete` (`:543`), the async delete gate (`:558-560`), the `replaceRowIds` rename (`:1322`, `:1340-1343`), the `commitChange` carry (`:931-934`), the view-rebuild carry `carryRows` (`store/view-follow.ts:96-122`, `:178-185`), the context-menu targets (`data-grid-context-menu/menu-items.tsx:180`), and `useDataGridHiddenCheckedCount` (`store/hooks.ts:750-752`).
- **Is C empty?** Every test that today asks "are rows checked?" by reading the view channel asks it of C instead. The view channel can be empty while C is not: a checked child under a closed mixed parent has no view row. Today's tests: `rowOperationTargets` (`store/row-operation-targets.ts:15-17`), `onlyHiddenRowsChecked` (`store/hidden-checked-rows.ts:46`), `resolveCopyScope` (`clipboard/use-grid-clipboard.ts:55`), the status bar's `pageChecked` (`data-grid-status-bar/status-bar.tsx:107`) and `allRowsSelectedState` (`store/hooks.ts:759-764`). Each reader keeps its own order of sources (R5, R10). Only the emptiness test of the checked source changes, so a fallback to ranges or to the active row runs only when C is empty.
  - Some guards ask a wider question: is the rule empty? A rule can hold only a decision under a closed parent while the view channel, `hiddenCheckedRowIds` and `allMatching` are all empty. Under `checkSubtree` these guards test the rule: the early returns of `_cancelSelection` (`store/create-store.ts:771`), `clearSelection` (`:1234`) and `setSelection(null)` (`:1245`), which today return before the reset, and the `selectAll` clear (`:1167`). The controlled `selection` paths forget the remembered rows when the resolved view channel is empty (`store/create-store.ts:1253`, `store/sync-props.ts:539`); a value that lists only a row under a closed parent resolves to an empty channel, so under `checkSubtree` they test the normalized rule instead (R3).
  - The guards that ask "are rows remembered?" read the remembered rows through the seam: `forgetsRemembered` (`store/sync-props.ts:268`) and the server-data forget (`:639`).

### Why a mixed parent is not in C
A mixed parent may hold a check of its own, but its box shows mixed. Deleting it while the box shows mixed would act on something the box does not show. On a server with foreign-key cascades, it would also delete the unchecked child with it. AG Grid and MUI also derive the parent's state from its children (from memory, not verified).

### Gestures turn into decisions
Every writer of the row channel today is a gesture below. Under `checkSubtree` it writes the rule, and the row channel is derived from the rule afterwards (§1 "State and bounds"). The sweep test of open risk 3 runs each row of this table.

Building blocks:
- **Click rule** on row R:
  - On an unchecked or mixed row: set R to `checked` and remove every decision below R. On the client, R's loaded descendants that the filter hides also get `unchecked` decisions: you check what you see (MUI's documented rule). A server tree has no such rows to write; the spec-change rule covers it.
  - On a checked row: set R to `unchecked` and remove every decision below R.
- **Range rule**: each view row in the range gets the target decision through the click rule. A closed parent in the range takes its subtree. An open parent whose shown descendants run past the end of the range gets opposite decisions for those descendants. That parent then shows mixed and is not in C. So the range checks its shown rows and the subtrees of its closed parents.
- **Reset**: the empty rule. No decisions, no `all`, and no remembered rows.
- **Drop shown checks**: every row of K becomes unchecked, and every row outside K keeps its own state. Today these writers empty the row channel and keep `hiddenCheckedRowIds` (`hiddenAfterDelete`, `store/data-write.ts:479-483`), which is the same effect.
  - Client: the rule becomes the minimal rule (the R3 normalization) for exactly the remembered rows that survive the write. Where the store remembers no hidden rows (`until-cleared`, `until-click`, SS, FS) there are none, so this is a reset.
  - Server tree (paste and fill only; delete is refused there): each kept root gets the click rule's uncheck. `all` stays, so the rows of other pages keep inheriting it. A row outside K that inherited from a kept root loses its check, because the grid cannot list it (fail closed).
- **Cap**: a gesture that would pass `MAX_HIDDEN_CHECKED_ROWS` changes nothing and gives the existing cap warning (§1 "State and bounds").

| Gesture | Code today | Under `checkSubtree` |
| --- | --- | --- |
| Marker click | `rows/marker-cell.tsx:138-143` (calls `setRowChecked`) | Click rule on the row. |
| `toggleRow` key (Ctrl+Shift+Space) | `interaction/dispatch-grid-action.ts:312` (`setRowCheckedAt`) | Click rule. The current check reads the shown state, so the key on a mixed row checks it. |
| `setRowChecked(id)`, `setRowCheckedAt(row)` | `store/create-store.ts:1171-1185`; `setRowChecked` is a no-op under a closed parent (`:1176`) | Click rule. `setRowChecked` also works for a row under a closed parent, and for a loaded server row. |
| Row number click and Shift+Space `selectRow` | `store/create-store.ts:1072-1098`; the key at `interaction/dispatch-grid-action.ts:292-297` | Plain click and the key: reset, then the click rule checks R (so a parent takes its subtree). Ctrl click (`additive`): the click rule toggles R. Shift click (`extendFromLast`): the range rule from the last highlighted row. |
| Shift click or drag on markers `checkRowRange` | `store/create-store.ts:1099-1122`, `interaction/dispatch-grid-action.ts:129` | Range rule. |
| Header box and the `toggleAllRows` key `setAllRowsChecked` | `rows/marker-header.tsx:58`, `:68`; `interaction/dispatch-grid-action.ts:315-318`; `store/create-store.ts:1186-1202` | See "Header box" below. The key reads `allRowsSelectedState`, so it follows R7's header state. |
| `selectAllMatching` | `store/create-store.ts:1203-1230` | See "Header box" below. |
| Escape `_cancelSelection` | `store/create-store.ts:767-778` | Reset. |
| `clearSelection` | `store/create-store.ts:1232-1236` | Reset. |
| `setSelection(null)` | `store/create-store.ts:1244-1248` | Reset. |
| `setSelection(value)`, controlled `selection` | `store/create-store.ts:1249-1256`, `store/sync-props.ts:530-541` | R3: an exact echo keeps the rule, any other value normalizes. An empty `rowIds` is a reset. |
| Ctrl+A `selectAll` | `store/create-store.ts:1140-1170` | Reset. Today it empties the row channel and the remembered rows. |
| Cell gesture or `selectColumn` under `until-click` | `store/create-store.ts:1123-1139` (`keepsCheckedRows` false) | Reset. Under the other lifetimes the rule stays. |
| Row delete (keyboard, menu, `deleteRows`, `deleteRowsAt`) | `store/data-write.ts:497-509`: the cursor becomes `emptySelection()` for every delete, also `deleteRows(ids)` of unchecked rows | Drop shown checks. The decisions of the deleted ids go first. |
| Paste and fill (`applyCellUpdates`) | `store/data-write.ts:1111`, `:1141`: the selection moves onto the written rect and the row channel empties. Callers: `clipboard/use-grid-clipboard.ts:614`, `:637` (source `paste`), `data-grid-fill/use-fill-handle.ts:369`, `:375` (source `fill`), and apps through the public action | Drop shown checks. |
| Clear contents, cut | `store/data-write.ts:457-477` (`commitClearWrites`, `writeClears`); cut through `_deleteCellsById` (`clipboard/use-grid-clipboard.ts:736-737`) | Rule unchanged; the selection is not written today either. |
| `commitChange` (streams, history undo and redo, save rollback) | `commitChangeCore` (`store/data-write.ts:883`, carry at `:920-935`), reached from `commitChange` (`:1378-1379`); callers in `data-grid-history/use-data-grid-history.ts` and `store/save-tracker.ts` | Rule unchanged. The decisions of deleted ids go. |
| Data-write follow and remaps | `store/follow-active-row.ts:18-40`, `selection/remap-selection-rows.ts`, `selection/offset-selection-for-rows.ts` | No rule write. They move view rows; the derived channel is rebuilt from the rule after the write. |
| Lifetime or `totalRowCount` prop change | `store/sync-props.ts:267-271` (`forgetsRemembered`, `endsAllMatching`) | Remembered rows lose their check at once (the branch of the hidden-rows rule where hidden rows lose their check). `all` ends by the spec-change rule. |
| Server data that ends remembering | `store/sync-props.ts:639` | As the row above. |
| Change of filters, join or search | `store/create-store.ts:1410`, `:1433`, `:1451`; `store/sync-props.ts:644-646` | Spec-change rule below. A sort change writes nothing. |
| Collapse and expand | `store/tree-view-dispatch.ts:81-85` (`reflattenTreeView`) | Nothing. C stays the same. This is the point of the feature. |
| Row insert, duplicate, data swap, server child load | `store/data-write.ts`, `store/sync-props.ts` | Nothing. New rows inherit (§1 "State and bounds"). Ids that are gone lose their decisions. |

### Header box and select all matching
- **Header box, check** (`setAllRowsChecked(true)`):
  - Unpaged client view, no filter active: set `all` and clear the decisions.
  - Unpaged client view with a filter: the click rule on every kept root. So filter-hidden descendants get `unchecked` decisions, and `all` is never set under a client filter.
  - Server tree (scroll and pages mode): the pilot's server header box. The click rule on each held root, so its unloaded descendants inherit the check. Only while the view holds unloaded rows (`viewHoldsUnloadedRows`, `store/create-store.ts:155-157`) does it set `all` and clear the decisions, as today's box escalates to "all matching" only then (`:1190-1193`). The spec-change rule ends `all`, so `all` always means "T of the current spec".
  - Paged client view: the click rule on each kept root on the page. It sets no `all` and writes no decision for a row on another page. So the box only writes the page's subtrees, cannot pass the cap through other pages' rows, and leaves the other pages' checks as they are. Today's client header box also checks the page only (`store/create-store.ts:1194`).
- **Header box, uncheck** (`setAllRowsChecked(false)`): reset, including the remembered rows on other pages. Today's uncheck also clears them (`store/create-store.ts:1198-1200`).
- **`selectAllMatching`**:
  - Keeps today's refusals, in today's order: `disabled` (`:1205-1209`), `server-held` (`:1211`), `needs-total-row-count` (`:1214`) and `needs-across-filters` (`:1218`).
  - Today the last two branch on `matchingRowTotal` (`:1212-1213`). It is defined whenever the view is not the whole result (`store/matching-total.ts:15-16`), and that includes an unpaged client tree with a closed parent, because the rows under closed parents count. Under `checkSubtree` those rows are in K, so the test becomes T vs K:
    - T = K: `needs-total-row-count` on a client tree with `sortMode="server"` or `filterMode="server"` (`:1214`; so SS and FS refuse, as today), else as the header box check. A server tree passes `totalRowCount` and a server `groupLayout`, so today it never reaches `:1214` (`store/matching-total.ts:9-10`); with T = K it takes the header box check too.
    - T larger than K (a paged client tree, or a server tree that holds fewer rows than match): `needs-across-filters` when the store does not remember hidden rows (`hiddenCheckedRowsActive` is false: `until-cleared`, `until-click`, or SS and FS). Today `:1218` reads the lifetime prop alone, so a paged SS or FS grid with `across-filters` enters "all matching". Under `checkSubtree` it refuses, because the rows of other pages would lose their check at the next page change (§1 hidden-rows rule). A server tree always remembers, so it never refuses here.
  - Otherwise (T larger than K, rows remembered): set `all` and clear the decisions when no client filter is active (client without a filter, or any server tree). With a client filter: the click rule on every kept root on every page.
  - Returns `{ ok: true }`. A client run that would pass the cap changes nothing, gives the cap warning, and returns `{ ok: false, reason: "too-many-checks" }`, a new reason (B3, open risk 5).
  - It never enters the `allMatching` mode.
- **`all` is not the `allMatching` mode.** The store's `allMatching` stays `false` under `checkSubtree`, so the readers that branch on it answer from the rule instead:
  - the hidden count (`store/hooks.ts:751`, 0 while `allMatching`) counts the remembered rows, which under `all` on a paged client tree are the rows of T on other pages;
  - row actions do not refuse with `all-matching` (`store/row-operation-targets.ts:14`). A client tree holds every row of T (on FS, `data` is the server's answer, which is T), so they act on C, and the rows of other pages stay out as remembered rows;
  - the `hiddenCount` of `onBeforeDeleteRows` (`store/data-write.ts:543`, 0 while `allMatching`) is the number of remembered rows.
  - A server tree refuses row actions with `server-groups` before any of this (`store/data-write.ts:527`).

### Spec changes (the filter rule)
The pilot's filter rule, applied per mode:
- **Client tree that filters itself** (`filterMode="client"`): nothing changes. The grid holds every row, and the click rule wrote `unchecked` decisions for the rows a filter hid at check time. `all` is set only while no filter is active, and T without a filter holds every row, so a later filter can only hide rows. Hidden rows follow the hidden-rows rule above. Client search does not filter (`store/create-store.ts:1445`), so it changes nothing either. A controlled `filterState` or `searchText` takes the same path through `store/sync-props.ts:644-646`.
- **Grids that do not hold every row**: a server tree, and a client tree with `filterMode="server"`. The second never filters `data` (`viewFilters` returns no filters, `store/compute.ts:415-417`); its `data` is the server's answer, so rows the server filter drops are not held. Both follow the rule below. (`sortMode="server"` alone filters on the client, so it follows the client rule above. The store still treats it as a grid that does not hold every row: it ignores `across-filters` there, so rows a later filter hides lose their check by the hidden-rows rule.)
- **Rule for those grids**, on a change of filters, join or search:
  - `all` ends.
  - Every `checked` decision, and every held row whose own state is checked, becomes `exact`. `unchecked` decisions stay.
  - So a held row keeps its own state, and an unloaded row below it stops inheriting. A child that loads later under a frozen row shows unchecked. This is how `endAllMatching` ends "all matching" for rows the grid does not hold.
  - The pass is O(held rows), once per spec change, in the slot. If the result would pass `MAX_HIDDEN_CHECKED_ROWS`, every check is cleared with the cap warning (fail closed, as for a view rebuild).
  - A sort change writes nothing.

### State and bounds
- **Store state**:
  - One opaque field, `treeChecks: TreeCheckRule | null`. It is `null` without `checkSubtree`.
  - `selection.rows` is derived from the rule after each rule write and each view rebuild. It holds the view rows of C.
  - A second derived channel marks the view rows that show mixed.
  - **Shown state costs an extra pass.** The flatten pass the grid pays for walks only open subtrees (`flattenTree` in `flattenAndRegister`, `store/tree-view-dispatch.ts:46-47`). The shown state of a closed parent needs every kept row below it, so the slot runs one post-order walk over T, the same walk `treeLeavesOf` does (`:102-106`). It is cached per tree build, as `build.leaves` is, so it runs once per view rebuild and once per rule write. It never runs while the rule is empty. This cost is new; measure it in the perf baseline before code review (open risk 4).
  - **Caches keyed on the row channel also key on `treeChecks`.** A decision under a closed parent changes C without changing `selection.rows`, so every cache or subscription that compares `selection.rows` also compares `treeChecks`:
    - `useDataGridSelectedRows` memo deps (`store/hooks.ts:716-720`);
    - the `rowIds` derivation cache (`store/create-store.ts:508`, compared at `:545`);
    - the async delete gate's stale check (`store/data-write.ts:558-560`);
    - the context menu's `useRowOperationTargets` subscriptions (`data-grid-context-menu/menu-items.tsx:177-183`, used at `data-grid-context-menu/context-menu.tsx:66` and `data-grid-context-menu/menu-items.tsx:222`);
    - the status-bar stats effect deps (`data-grid-status-bar/use-data-grid-selection-stats.ts:27-37`).
    `getSelectedRowIds` (`store/compute.ts:725`) has no cache; it reads through the seam (R2).
  - **Change detection**: the `onSelectionChange` listener returns early while `state.selection === prev.selection` (`store/create-store.ts:855`). A decision under a closed parent leaves `selection` as it is, so the listener also runs when `treeChecks` changes. It already compares the derived value with the last one it sent (`selectionStatesEqual`, `:860`), so a collapse that rebuilds the derived channel and leaves C equal fires nothing (R2).
- **Decision lifetime**:
  - Decisions stay under `MAX_HIDDEN_CHECKED_ROWS` (100,000, `store/hidden-checked-rows.ts:11`). Past the cap, the grid fails closed, never open: a dropped `unchecked` decision would widen a cascade.
    - A gesture that would pass the cap changes nothing.
    - A view rebuild that would pass the cap clears every check. This is what the "all matching" carry does when its exclusions outgrow the cap (`store/hidden-checked-rows.ts:108-109`).
    - Both use the existing cap warning.
  - Deleting a row drops its decision. `replaceRowIds` renames it (same place as `hiddenCheckedRowIds`, `store/data-write.ts:1322`, `:1340-1343`).
  - On the client, a data swap drops decisions for ids that are gone, `exact` decisions included. So on FS, a frozen row that the next server answer leaves out loses its check, as the hidden-rows rule says. On a server tree, ids outside `data` are kept (window mode).
- **New rows inherit**: a row inserted or loaded under a parent whose own state is checked shows checked. This includes a server child that loads later. A child below an `exact` row inherits nothing, because `exact` acts as `unchecked` below it (§1 "Spec changes").

### Tests for the §1 rules (written first; each fails on today's code, except one marked as a guard)
In `store/tree-checks.test.tsx` unless named otherwise:
- Click rule: "checking a parent under a client filter leaves its filter-hidden children unchecked after the filter clears".
- Filter rule, client: "a filter change after a check widens nothing: a child hidden at check time stays unchecked, and a child hidden later is remembered under across-filters".
- Filter rule, server (`data-grid-server/use-data-grid-server-rows.tree-checks.test.tsx`): "a filter change turns a checked parent into an exact decision, ends all, and a child that loads afterwards shows unchecked", "a sort change keeps the parent cascading", and "a freeze past the cap clears every check with the cap warning".
- Filter rule, `filterMode="server"` client tree: "a filter change freezes a checked parent, and a child that arrives with the next data shows unchecked".
- Hidden rows under SS: "with `sortMode="server"` and `across-filters`, a filter that hides a child of a checked parent gives the child an `unchecked` decision, so the parent shows mixed after the filter clears".
- Filter rule, controlled: "a controlled filterState change follows the client rule".
- Paging rule: "the header box on page 2 of a paged client tree checks page 2's roots with their collapsed subtrees and no row of page 1", a guard that passes on today's code (`store/create-store.ts:1198-1200`) "the header box uncheck also clears the remembered rows of page 1", "on a fully loaded server tree in pages mode the header box checks each held root and sets no all, and a child that loads afterwards shows checked", and "in scroll mode with unloaded rows the header box gives getSelectedRows `all: true`".
- `all` on a paged client tree: "after selectAllMatching, Delete acts on page 1's checked rows, and hiddenCount counts the rows of the other pages".
- B3: "selectAllMatching under a filter that would pass the cap returns too-many-checks and changes nothing".
- `selectAllMatching` T vs K: "on an unpaged client tree with a closed parent under until-cleared it checks every root instead of returning needs-across-filters", and "on a paged client tree with filterMode=server and across-filters it returns needs-across-filters".
- Header box, unpaged: "with no filter it sets all, so getSelectedRows lists the collapsed descendants, and a later filter only hides rows".
- `selectRow`: "a plain row number click on a closed parent checks its subtree and clears the other checks", and "Ctrl click on a checked parent unchecks its subtree".
- `setSelection(null)`, `clearSelection` and Escape: "reset the rule, including decisions under closed parents", and "with only a child checked by `setRowChecked` under a closed parent, each one clears it" (the early returns, §1 "Is C empty?"). Ctrl+A: "selectAll clears a rule that holds only a decision under a closed parent".
- Drop shown checks: "a paste over a checked tree keeps a remembered child that inherited its check from a checked parent, and drops the shown checks".
- Caches: "useDataGridSelectedRows, SelectionState.rowIds and the menu targets change after a decision under a closed parent".
- Cap: "a click that would pass MAX_HIDDEN_CHECKED_ROWS changes nothing and warns once".
- Shown state: "a parent shows mixed when one kept child is unchecked, and checked when only a filter-hidden child is unchecked".
- Sweep (open risk 3): one case per row of the gesture table: "the derived channel equals the view rows of C after <gesture>".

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
  - `checkSubtree?: boolean`, default `false`. It lives in `store/feature-props.ts`, which pre-step P0 added (8963ba96).
  - It is added to the tree props that `withoutMissingFeatures` strips when there is no tree feature (`store/feature-slots.ts:37-42`).
  - Without a tree view (no `tree`, or `getParentId` on a window with `totalRowCount`), the prop is ignored with a development warning.
- **File ceilings**: `store/types.ts`, `store/create-store.ts` and `store/data-write.ts` have no headroom.
  - The five check actions (`setRowChecked`, `setRowCheckedAt`, `setAllRowsChecked`, `selectAllMatching`, `checkRowRange`; `store/create-store.ts:1171`, `:1178`, `:1186`, `:1203`, `:1099`) move into a new core file, `store/check-actions.ts`. The seam lives there. The `checkSubtree` branches of `selectRow`, `setSelection(null)`, `_cancelSelection`, `clearSelection` and `selectAll` call into it with one member call each.
  - Duplicate ordering lives in the slot, and `store/data-write.ts` gets one member call.

## 3. Every reader of checked rows

Column guide: **Now** is current behavior with file:line. **New** is the behavior under `checkSubtree`; without the prop nothing changes. **Test** is the test written first. It fails on today's code, because today a checked closed parent covers only itself. A test that passes on today's code is a regression guard and is marked as one: R12, one in R7 and one in R10. **Core** is the core gzip estimate, not measured. **Breaking** lists a Breaking entry if one is needed.

### Reader table (one answer each)
The readers found by a sweep of every block, tests excluded, for `selection.rows`, `hiddenCheckedRowIds`, `getSelectedViewRows`, `selectionRects`, `keepsCheckedRows`, `rowOperationTargets`, `getSelectedRowIds`, `useDataGridSelectedRows`, `useDataGridIsRowSelected`, `useDataGridIsRowChannelSelected` and `allRowsSelectedState`. Writers in the store files are in the §1 gesture table. The `selection/` helpers (`getSelectedViewRows`, `selectionRects`, the remaps) are called by the readers below and read whatever channel they are given. The sweep found no reader in `data-grid-find-replace`, `data-grid-fill` (it writes through `applyCellUpdates`, §1), `data-grid-history`, `data-grid-comments`, `data-grid-views` or `data-grid-url-state`. "C" below always means the §2 seam's answer.

| Reader | Code today | Answer under `checkSubtree` | Section |
| --- | --- | --- | --- |
| `getSelectedRows`, `useDataGridSelectedRows`, plugin `api.getSelectedRows` | `store/api.ts:81`, `store/hooks.ts:701-722`, `plugin-types.ts:31-32` | C in tree order + remembered rows (client); the `tree` descriptor (server) | R1 |
| Status-bar `AllSelectedText` | `data-grid-status-bar/status-bar.tsx:158-162` | R1's `count` while `all` is set | R6 |
| `SelectionState.rowIds` | `store/selection-state.ts:87-96`, cache `store/create-store.ts:508`, `:544-550` | C, no remembered rows | R2 |
| `details.getRowIds()` | `store/compute.ts:725-741` (`getSelectedRowIds`), type `store/selection-change.ts:8-9` | C + range rows | R2 |
| Controlled `selection`, `setSelection` | `store/selection-state.ts:124-226` | resolves against K; echo keeps the rule | R3 |
| Export `checked-rows`, `selection` | `data-grid-io/export-grid.ts:161-165`, `:186`, `:190`, `:206`, `:210` | C (+ range rows for `selection`) | R4 |
| Copy, cut, clear contents | `clipboard/use-grid-clipboard.ts:53-60`, `:715`, `:727-738`; `store/data-write.ts:1061-1085` | range, else C, else columns | R5 |
| Paste anchor | `clipboard/use-grid-clipboard.ts:263-270` | unchanged: first view row of the derived channel, else the active cell | R5 |
| Hidden count | `store/hooks.ts:750-752`, `data-grid-status-bar/status-bar.tsx:76` | remembered rows | R6 |
| Escalate banner | `data-grid-status-bar/status-bar.tsx:103-109` | C = K and T > K: a paged client tree, or a server tree that holds fewer rows than match | R6 |
| Cell stats | `data-grid-status-bar/use-data-grid-selection-stats.ts:27-37` | C for the checked part | R6 |
| Header tri-state | `store/hooks.ts:759-768`, `rows/marker-header.tsx:58`, `:68` | C vs K | R7 |
| `checkedTotal`, `rowsChecked` announcement | `store/selected-rows.ts:73-82`, `store/create-store.ts:142-150` | \|C\| + remembered; server: approximate loaded count | R7 |
| `matchingRowTotal` | `store/matching-total.ts:6-17` | unchanged: \|T\| | R7 |
| Presence | `data-grid-presence/to-presence-entries.ts:21-32` | R2 `getRowIds` | R8 |
| `parseSelection`, adapters | `data-grid-server-query/parse-selection.ts:70`, `data-grid-server-query/create-grid-query.ts:248`, `:286` | refuse mode `tree` | R9 |
| Delete targets, `onBeforeDeleteRows` | `store/row-operation-targets.ts:13-18`, `interaction/dispatch-grid-action.ts:108-112`, `:395-403`, `store/data-write.ts:524-560` | C by id | R10 |
| Duplicate targets | `interaction/dispatch-grid-action.ts:375-378`, `store/data-write.ts:1237-1271` | C by id | R11 |
| Move targets, drag rows | `interaction/dispatch-grid-action.ts:380-394`, `body.tsx:304-308` | refused in a tree | R12 |
| Cell-menu row checks, overlays, marker cell | `data-grid-context-menu/selection-queries.ts:5`, `overlays.tsx:365`, `rows/marker-cell.tsx:136-143`, `interaction/dispatch-grid-action.ts:312` | derived view channel + mixed channel | R13 |
| Row and marker hooks | `useDataGridIsRowSelected` (`store/hooks.ts:483-485`, used at `rows/marker-cell.tsx:89`), `useDataGridIsRowChannelSelected` (`store/hooks.ts:488-490`, used at `row.tsx:104` and `rows/marker-cell.tsx:91`) | derived view channel: a view row is checked when its shown state is | R13 |
| `toggleAllRows` key | `interaction/dispatch-grid-action.ts:315-318` (reads `allRowsSelectedState`) | R7 header state, then the §1 header box | R7 |
| `rowOperationTargets` (public SDK), menu labels | `data-grid-sdk.ts:38`, `data-grid-context-menu/menu-items.tsx:177-183`, `:222-244`, `:296`, `:298`, `data-grid-context-menu/context-menu.tsx:66` | view rows of C + the ids of C; labels count C | R14 |

Files the inspection did not check, and where each lands: `store/selection-state.ts:146-147`, `:213-226` (R3); `data-grid-io/export-grid.ts:195` (R4: holes and group rows drop after C, unchanged); `clipboard/use-grid-clipboard.ts:727` (R5 cut); `data-grid-status-bar/use-data-grid-selection-stats.ts:37` (R6); `store/gate-signal.ts:7` (R11: `GateContext` is `{ signal }`, so `ctx.parentId` is a new field on the `duplicateRow` context only); `store/tree-ops.ts:6` and `tree-data.ts:6` (§2: `treeOps` and `treeData` gain `checks`); `research/tree-data-spec.md:279-281` (R10: "children become roots" stays true for rows outside C); `research/parity-matrix.json:640-702` (§4 parity row). None of them is a new reader.

### R1 `getSelectedRows` / `useDataGridSelectedRows`
- **Now**: `readSelectedRows` (`store/selected-rows.ts:85-98`) returns `ids` for the view rows of the channel plus the remembered ids. Rows under a closed parent are absent. Called from `store/api.ts:81`, which plugins reach as `getSelectedRows` (`plugin-types.ts:31-32`); the hook is at `store/hooks.ts:701-722`.
- **New**:
  - On a client tree: mode `ids` with C in tree order (collapsed rows included), then the remembered ids. `count` = length. The `allMatching` mode is never entered.
  - On a server tree: mode `tree` (§4).
- **Test**: `store/tree-checks.test.tsx` "getSelectedRows lists the descendants of a checked closed parent in tree order", "lists no mixed parent", and "useDataGridSelectedRows re-renders when a decision under a closed parent changes" (the memo deps, §1 caches).
- **Core**: ~25 B (branch to `checks.selectedRows`).
- **Breaking**: yes, B1 (§6).

### R2 `onSelectionChange`: `SelectionState.rowIds` and `details.getRowIds()`
- **Now**:
  - `deriveRowIds` (`store/selection-state.ts:87-96`) reads view rows only. The cache is at `store/create-store.ts:508` and compares `selection.rows` at `:545`.
  - The `rowIds` docs say "the checked rows in the view" (`types.ts:74`).
  - `getRowIds` is `getSelectedRowIds` (`store/compute.ts:725-741`, wired at `:752-754`): the view rows the channel or a range covers. The type is at `store/selection-change.ts:8-9`.
- **New**:
  - `rowIds` is C in tree order without remembered rows: collapsed rows on a client tree, loaded rows on a server tree.
  - `getRowIds` is C plus the rows of the ranges: C in tree order, then the range rows that are not in C, in view order.
  - Expand and collapse do not fire `onSelectionChange`, because C does not change. A decision under a closed parent fires it, although `selection` keeps its identity (§1 "Change detection").
  - The `rowIds` JSDoc gains the `checkSubtree` clause.
- **Test**: "after the header box check, collapsing a parent fires no onSelectionChange" (today the children leave the view channel, so it fires), "rowIds of a checked closed parent hold its descendants", and "unchecking a row under a closed parent fires onSelectionChange".
- **Core**: ~40 B.
- **Breaking**: no (opt-in).

### R3 Controlled `selection` and `setSelection`
- **Now**: `resolveSelectionState` (`store/selection-state.ts:124`) drops an id without a view row (`:146-147`) and builds the row channel from the rest (`:213-226`). A row under a closed parent is lost. Writers: `setSelection` (`store/create-store.ts:1249-1256`) and the controlled prop (`store/sync-props.ts:530-541`).
- **New**:
  - Under `checkSubtree`, `rowIds` resolves against K, not the view.
  - A value whose loaded ids equal C keeps the current rule. So an exact echo is a no-op and loses nothing, not even unloaded server subtrees or `exact` decisions.
  - Any other value becomes the minimal rule for exactly the listed loaded rows: one O(n) normalization in tree order, past the cap a no-op with the cap warning. Unloaded server rows inherit from their nearest listed or unlisted loaded ancestor; this is a check made under the current spec, so the spec-change rule allows it.
  - An empty `rowIds` is a reset (§1 gesture table). "Drop shown checks" (§1) uses the same normalization.
- **Test**: "an echoed rowIds keeps a closed checked parent and its mixed sub-parent", "a server tree echo keeps the unloaded subtree", and "a controlled rowIds that lists a row under a closed parent checks it".
- **Core**: ~30 B.
- **Breaking**: no.

### R4 Export, scope `checked-rows` (and the checked part of `selection`)
- **Now**: `checkedViewRows` (`data-grid-io/export-grid.ts:161-165`, used at `:186` and `:206`) walks the channel's view rows. Scope `selection` takes `getSelectedViewRows` with `keepsCheckedRows` (`:190`, `:210`). Lazy holes and group rows are dropped (`:195`).
- **New**:
  - Scope `checked-rows` uses `checkedDataRows(s)`: client C in tree order.
  - Scope `selection` uses C plus the rows of the ranges, in the R2 `getRowIds` order. The ranges stay view rows.
  - On a server tree, the §4 rule for value reads applies.
  - Pivot is unchanged (a tree has no pivot).
- **Test**: `data-grid-io/export-grid.test.ts` "checked-rows exports the descendants of a checked closed parent".
- **Core**: 0. The io add-on grows by ~40 B.
- **Breaking**: no.

### R5 Copy, cut, Delete key (clear contents)
- **Now**:
  - `resolveCopyScope` (`clipboard/use-grid-clipboard.ts:53-60`) takes the range first, then the view-row runs of the channel when the channel is not empty (`:55`), then the column channel.
  - Copy (`:715`) and cut (`:727`) use that scope. Cut clears through `copyScopeCellIds` and `_deleteCellsById` (`:736-737`), so its cells go by row id.
  - `deleteSelection` clears `selectionRects` over view rows (`store/data-write.ts:1061-1085`).
  - The paste anchor is the first checked view row (`clipboard/use-grid-clipboard.ts:267`).
- **New**:
  - The order of sources stays: range, then checks, then columns. The checks source is used when C is not empty (§1 "Is C empty?"), not when the view channel is.
  - When no range is set, copy, cut and clear take C in tree order, all visible columns. `maxWriteCells` caps cut and clear as today (`store/data-write.ts:1067-1071`), and undo restores them.
  - On a server tree with unloaded checked rows, the §4 rule applies: copy reads the loaded rows, while cut and clear refuse.
  - Paste and fill stay anchored on a cell: unchanged.
- **Test**:
  - `clipboard/copy-tree-checks.test.tsx` "copy and cut of a checked closed parent cover its subtree".
  - "clear contents of a checked closed parent clears the subtree and undo restores it".
  - "server tree cut refuses, and copy announces the left-out rows".
  - "copy with only a checked child under a closed mixed parent copies the child, not the active cell".
- **Core**: ~50 B.
- **Breaking**: no.
- **New label**: `grid.checkedRowsUnloaded`, plus a catalog row.

### R6 Status bar
- **Now**:
  - The hidden count is `useDataGridHiddenCheckedCount` = `hiddenCheckedRowIds.size` (`store/hooks.ts:750`, shown at `data-grid-status-bar/status-bar.tsx:76`).
  - The "select all matching" banner shows when every page row is checked and the result is larger (`data-grid-status-bar/status-bar.tsx:103-109`). `AllSelectedText` reads `useDataGridSelectedRows().count` while "all matching" is on (`:158-162`).
  - Cell stats walk `selectionRects` over view rows (`data-grid-status-bar/use-data-grid-selection-stats.ts:37`). The effect's deps are the selection, the view and the data (`:27-33`).
- **New**:
  - The hidden count is the number of remembered rows, decided or inherited: exactly the `hiddenCount` that `onBeforeDeleteRows` gets. Rows under closed parents are not "hidden" in this sense, because actions take them and the parent box shows them.
  - The escalate banner reads C = K for "page checked" and `all` for "all matching is on". So it shows when the header box checked K and T is larger than K: on a paged client tree (the paging rule), and on a server tree that holds fewer rows than match (the server header box). Its button calls `selectAllMatching`. On an unpaged client tree it never shows, because the header box sets `all` or checks every kept root. `AllSelectedText` shows while `all` is set, with the R1 or §4 `count`.
  - Stats over the checked part walk C. On a server tree, the §4 rule for value reads applies. The stats effect also depends on `treeChecks` (§1 caches).
- **Test**: `data-grid-status-bar/status-bar-tree-checks.test.tsx` "under `across-filters`, with every root a checked closed parent, the status bar shows no hidden count and no select-all banner" (today the banner shows, because `matchingRowTotal` counts the collapsed rows), "Sum includes the collapsed checked rows", and "on page 1 of a paged tree the header box shows the select-all banner, and after its button getSelectedRows lists page 2's collapsed descendants in mode ids" (today the button enters the `allMatching` mode).
- **Core**: ~15 B (hook). The status-bar add-on grows by ~60 B.
- **Breaking**: no.

### R7 Select all, header tri-state, counts, announcements
- **Now**:
  - `allRowsSelectedState` compares the channel with the view length (`store/hooks.ts:759-764`).
  - `setAllRowsChecked` checks the view rows, which are the page on a paged view (`store/create-store.ts:1194`). On a server grid it escalates to `selectAllMatching` only while the view holds unloaded rows (`:1190`). `selectAllMatching` refuses with `server-held` while the held rows belong to the previous spec (`:1211`).
  - `checkedTotal` counts channel rows plus hidden ids (`store/selected-rows.ts:73-82`). It feeds the `rowsChecked` announcement through `checkedChange` (`store/create-store.ts:142-150`), which sends nothing when the total is `null` (`:148`).
  - `matchingRowTotal` counts tree leaves (`store/matching-total.ts:14-16`).
- **New**:
  - The header is `checked` when C = K, `indeterminate` when C or any `checked` or `exact` decision is non-empty, and `unchecked` otherwise.
  - `setAllRowsChecked` and `selectAllMatching` follow §1 "Header box and select all matching". The `server-held` refusal stays.
  - `checkedTotal` is |C| + remembered on the client. On a server tree it is `null` while an unloaded row inherits a check.
  - **Code change**: `checkedChange` today drops the announcement on a `null` total (`:148`). Under `checkSubtree` on a server tree it announces the loaded count of C with the existing approximate form (`nextAnnouncement(..., true)`, as `selectAllMatching` does at `:1223-1225`), and stays silent only when that count is unchanged.
- **Test**: "with every root checked, a parent closed over one unchecked child makes the header indeterminate" (today every view row is checked, so it reads checked), "the announcement counts the collapsed descendants", "a server tree check with unloaded children announces the approximate loaded count", and "the header box on page 2 of a paged client tree checks page 2's roots with their collapsed subtrees and, under `across-filters`, keeps page 1's checks". Guard, passes on today's code: "selectAllMatching while server-held returns server-held".
- **Core**: ~40 B.
- **Breaking**: no.

### R8 Presence entries
- **Now**: `toPresenceEntries` sends `details.getRowIds()` (`data-grid-presence/to-presence-entries.ts:21-32`). The store caps ids at 10,000 (`data-grid-presence/presence-store.ts:124`).
- **New**: R2's `getRowIds`. Client: C including collapsed rows. Server: loaded rows only. The existing 10,000 cap truncates, and that is acceptable because a highlight is a display hint and never an action target.
- **Test**: `data-grid-presence/to-presence-entries.test.ts` "a checked closed parent sends its descendants".
- **Core**: 0.
- **Breaking**: no.

### R9 Server selection descriptor, `parseSelection`, every adapter
- **Now**:
  - `DataGridSelectedRows` has two modes, `ids` and `allMatching` (`store/selected-rows.ts:9-26`).
  - `parseSelection` rejects any other mode with `invalid-request` (`data-grid-server-query/parse-selection.ts:70`). An old server therefore fails loudly on the new shape.
  - All four adapters go through one entry, `createGridQuery` (`data-grid-server-query/create-grid-query.ts:248`), whose selection reads all pass `parseSelected` (`:286`): drizzle `data-grid-server-query-drizzle/create-drizzle-grid-query.ts:79`, kysely `data-grid-server-query-kysely/create-kysely-grid-query.ts:64`, prisma `data-grid-server-query-prisma/create-prisma-grid-query.ts:309`, supabase `data-grid-server-query-supabase/create-supabase-grid-query.ts:193`.
  - The query layer already refuses tree requests, because its column map has no parent predicate (`data-grid-server-query/parse-query.ts:239-240`).
- **New**:
  - A server tree with `checkSubtree` emits mode `tree` (§4).
  - `parseSelection` throws `unsupported` at `["selection","mode"]` with the hint "answer a tree selection in your own handler; read it with parseTreeSelection". So all four adapters refuse the same way.
  - The new `parseTreeSelection(input, options)` sits next to `parseTreeParent` (`data-grid-server/parse-server-spec.ts:129`).
- **Test**:
  - `data-grid-server-query/parse-selection.test.ts` "mode tree is unsupported with the parseTreeSelection hint".
  - One case per adapter test file: "selection() rejects mode tree with `unsupported`". Each asserts the code: today the mode is rejected with `invalid-request` (`data-grid-server-query/parse-selection.ts:70`), so a case that asserts only a throw passes on today's code.
  - `data-grid-server/parse-tree-selection.test.ts`: bounds and the evaluation recipe against the fake tree server (`tree-fake-server.test-helper.ts` in `data-grid-server/`).
- **Core**: 0 runtime (type only). server-query +~50 B. data-grid-server +~400 B.
- **Breaking**: B1.

### R10 Delete (keyboard, context menu, `deleteRowsAt`)
- **Now**:
  - `rowOperationTargets` returns view rows (`store/row-operation-targets.ts:13-18`): the checked rows when the view channel is not empty (`:15-17`), else the ranges, else the active row. The keyboard (`interaction/dispatch-grid-action.ts:108-112`) and the menu (`data-grid-context-menu/menu-items.tsx:177-183`) call it, then `actions.deleteRowsAt(viewIndexes(rows))` (`interaction/dispatch-grid-action.ts:401`, `data-grid-context-menu/menu-items.tsx:298`).
  - `requestDelete` (`store/data-write.ts:524`) passes `rowIds` and `hiddenCount` (`:543-547`).
  - A checked closed parent deletes only itself, and its children become roots (`research/tree-data-spec.md:279-281`).
  - An async gate drops a stale verdict when `selection.rows` or `hiddenCheckedRowIds` changed (`store/data-write.ts:558-560`).
  - On a server tree, delete is refused with `server-groups` (`store/data-write.ts:527`).
- **New**:
  - Targets come from `rowOperationTargets` (R14): the ids of C in tree order, including collapsed rows, without remembered rows, when C is not empty; else the ranges, else the active row. The keyboard and the menu call `actions.deleteRows(targets.rowIds)`, which already resolves rows under closed parents by id (`store/data-write.ts:1214-1235`).
  - `onBeforeDeleteRows({ rowIds, hiddenCount })`: `rowIds` is the full cascaded list. `hiddenCount` is the number of remembered rows.
  - A deleted parent in C can leave descendants behind in two cases. Both become roots, as today's tree delete does:
    - filter-hidden rows that hold an `unchecked` decision (§1);
    - remembered rows, which `hiddenCount` reports.

    A row the user unchecked inside a mixed parent never loses its parent, because a mixed parent is not deleted.

    `onBeforeDeleteRows` does not report the first case: a filter-hidden child with an `unchecked` decision becomes a root without a count. This is a known risk (open risk 6). Today's tree delete does the same to every child of a deleted parent (`research/tree-data-spec.md:279-281`). The payload keeps its shape.
  - The async gate also drops a stale verdict when `treeChecks` changed (`store/data-write.ts:558-560`). A decision change under a closed parent changes C without changing the view channel.
  - After the delete, the rule drops the shown checks (§1 gesture table), as the cursor reset at `store/data-write.ts:497-509` does today.
  - Ranges and the active-row fallback act on exactly their rows and never cascade: the cascade belongs to checks.
  - Direct `deleteRows(ids)` and `deleteRowsAt(rows)` act on exactly the given rows.
  - On a server tree: still refused with `server-groups`. The app deletes through R9.
- **Test**:
  - `store/tree-checks.test.tsx` "Mod+Shift+Backspace on a checked closed parent deletes its subtree and onBeforeDeleteRows lists every id".
  - "a mixed parent survives the delete of its checked children".
  - "deleting a checked parent whose child a later filter hid deletes the shown subtree, keeps the remembered child, and counts it in hiddenCount" (today the child was never checked).
  - "an async onBeforeDeleteRows verdict is dropped after a decision under a closed parent changed".
  - "with only a checked child under a closed mixed parent, Mod+Shift+Backspace deletes that child and not the active row" (§1 "Is C empty?").
  - "deleteRows of an unchecked row keeps a remembered child that inherited its check from a checked parent, and drops the shown checks".
  - Guard for open risk 6, passes on today's code: "a filter-hidden unchecked child of a deleted checked parent becomes a root".
- **Core**: ~40 B.
- **Breaking**: no (opt-in).

### R11 Duplicate (keyboard, menu, `duplicateRows`)
- **Now**:
  - Duplicate works on view rows in four places, so a row under a closed parent is lost at each:
    - `duplicateRows(ids)` maps ids to view rows and silently skips a row without one (`store/data-write.ts:1244-1247`). This differs from `deleteRows(ids)`.
    - `duplicateRowsAt` turns view rows into data rows (`:1258`).
    - The async settle maps the source ids back to view rows and drops those without one (`:647-653`).
    - `finishDuplicate` turns view rows into data rows again (`:584-585`). In a tree it then takes the `followActiveRow` path (`:593-600`; `viewReordersRows` is true for a tree, `store/follow-active-row.ts:10`), so the view-row offset loop (`:601-610`) does not run there.
  - The keyboard and the menu call `duplicateRowsAt(viewIndexes(rows))` (`interaction/dispatch-grid-action.ts:377`, `data-grid-context-menu/menu-items.tsx:296`).
  - `duplicateRow(row, index, ctx)` gets `{ signal }` only (`store/types.ts:286`; `GateContext` at `store/gate-signal.ts:7`), so a copied child keeps naming the original parent.
  - On a server tree, duplicate is refused with `server-groups` (`store/data-write.ts:1252`).
- **New**:
  - Targets come from `rowOperationTargets` (R14), through `actions.duplicateRows(targets.rowIds)`. B2 makes all four places above work on data rows resolved by id, so a row under a closed parent is copied. `duplicateRowsAt(rows)` keeps taking view rows and converts them once at its entry.
  - Copies are built top-down by depth. In a tree, `ctx.parentId` is the id of the parent's copy when the same action copies that parent, else the source's own parent id. This mirrors `createRow`'s `ctx.parentId` (`store/types.ts:276`).
  - If `duplicateRow` returns promises, each depth level waits for the level above it inside the same gate run. The existing abort rules apply (`holdDuplicateCopies`, `store/data-write.ts:625-662`).
  - A copy whose `getParentId` differs from `ctx.parentId` gets a development warning once per grid, with a catalog row.
  - On a server tree: still refused.
- **Test**:
  - "duplicating a checked closed parent copies its subtree under the parent's copy".
  - "async duplicateRow gets the parent copy's id for each level".
  - "duplicateRows(ids) copies a row under a closed parent" (B2, sync factory; also without `checkSubtree`).
  - "an async duplicateRow settles for a source under a closed parent" (B2, the settle at `:647-653`).
- **Core**: ~60 B.
- **Breaking**: B2.

### R12 Move (keyboard Shift+Alt+PageUp/PageDown, drag reorder, `reorderRows`, `moveRowsBy`)
- **Now**:
  - The keys are `moveRowsUp` and `moveRowsDown` (`keyboard/default-keymap.ts:73-74`). Without a reorder `rowMarkers` mode the key reports `disabled` before it reads any target (`interaction/dispatch-grid-action.ts:383-385`; `isReorderMarkerMode` at `rows/marker-width.ts:4-6`).
  - `moveBlockedReason` refuses every move in a tree with `view-ordered` and a development warning (`store/data-write.ts:663-670`). `reorderRows` is a no-op in a tree (`:667-670`).
  - On a server tree, move is refused with `server-groups` (`:665`).
  - Drag reorder takes the checked view rows (`body.tsx:304-308`) and ends in the same refusal.
- **New**: unchanged, decided by the pilot (2026-12-02). Moves refuse in every tree with those reasons. A cascading move has no code path, and this spec does not create reorder or reparent semantics.
- **Test**: a regression guard, not a failing-first test. It passes on today's code, because nothing changes here. It sets `rowMarkers="reorder"`, or the key reports `disabled` and proves nothing: "Shift+Alt+PageDown on a checked closed parent with rowMarkers=reorder reports moveRows skipped with view-ordered and changes no data".
- **Core**: 0.
- **Breaking**: no.

### R13 Context menu checks (`data-grid-context-menu/selection-queries.ts`), overlays, `body.tsx`, row and marker hooks
- **Now**: these read `selection.rows` for view rows (`data-grid-context-menu/selection-queries.ts:5`, `overlays.tsx:365`, `body.tsx:306`). The marker cell shows the channel and calls `setRowChecked` (`rows/marker-cell.tsx:136-143`). The `toggleRow` key (Ctrl+Shift+Space) reads the channel for the current check (`interaction/dispatch-grid-action.ts:312`).
- **New**: unchanged. They read the derived view channel, which holds the view rows of C. A mixed row is not in the channel, so the `toggleRow` key (Ctrl+Shift+Space) checks it (§1 click rule). The marker cell additionally reads the mixed channel: Base UI `indeterminate`, which gives `aria-checked="mixed"`.
- **Test**: a browser test, `rows/marker-cell-tree-checks.browser.test.tsx`: "a parent with one unchecked child shows aria-checked=mixed; a click on it checks the subtree", with axe, and "Ctrl+Shift+Space on a mixed row checks its subtree".
- **Core**: ~50 B (marker).
- **Breaking**: no.

### R14 `rowOperationTargets` (public SDK) and the context-menu row items
- **Now**:
  - `rowOperationTargets` is public: plugins import it from `data-grid-sdk.ts:38`. It returns `{ rows: number[] }` view rows, or `{ rows: [], reason }` (`store/row-operation-targets.ts:7`, `:13-18`). Its source type picks four store fields (`:5`).
  - The menu reads it through `useRowOperationTargets` (`data-grid-context-menu/menu-items.tsx:177-183`), subscribed to `selection`, the lifetime, `hiddenCheckedRowIds` and `allMatching`. `data-grid-context-menu/context-menu.tsx:66` and `data-grid-context-menu/menu-items.tsx:222` call it.
  - The labels count view rows: `duplicateRows(rows.length)` and `deleteRows(rows.length)` (`data-grid-context-menu/menu-items.tsx:296`, `:298`; texts at `label-defaults.ts:123`, `:125`). Under a cascade, "Delete row" would delete a subtree.
- **New**:
  - The result gains `rowIds: readonly string[]`, the ids the action takes. Under `checkSubtree` with C not empty, these are the ids of C in tree order. Otherwise they are the ids of `rows`. `rows` stays view rows (under `checkSubtree`, the view rows of C), so the shape only grows.
  - The source type gains optional `treeChecks`, `viewIndex`, `data` and `getRowId`. A caller that passes today's four fields still compiles, and without `treeChecks` the answer is today's.
  - The emptiness test reads C (§1 "Is C empty?"), so the fallback to the ranges and the active row runs only when C is empty.
  - The labels count `rowIds.length`, and the items call `duplicateRows(rowIds)` and `deleteRows(rowIds)`. The keyboard does the same (R10, R11).
  - `useRowOperationTargets` also subscribes to `treeChecks` (§1 caches).
  - A third-party plugin that keeps calling `deleteRowsAt(rows)` under `checkSubtree` acts on the shown part of C only. The JSDoc of `rows` says so and points to `rowIds`. This is open risk 7, not a Breaking row: the type and every call without `checkSubtree` stay as they are.
- **Test**:
  - `data-grid-context-menu/menu-tree-checks.test.tsx` "the Delete item of a checked closed parent with 3 children reads 'Delete rows' and deletes 4 rows".
  - `store/row-operation-targets.test.ts` "rowIds of a checked closed parent hold its subtree; rows hold its view row".
  - "with only a checked child under a closed mixed parent, rowOperationTargets returns the child and not the fallback row".
  - "the menu re-renders when a decision under a closed parent changes".
- **Core**: ~45 B (`rowIds`, the C test). The context-menu add-on grows by ~30 B.
- **Breaking**: no. The result and the source type only grow.

## 4. Server contract

- **Mode**: a server tree (`useDataGridServerRows` with `getParentId` and `hasChildren`, `treeEnabled` at `data-grid-server/tree-lists.ts:27`) always uses `checkedRowsLifetime="across-filters"`. A tree is a grouped source (`data-grid-server/use-data-grid-server-rows.ts:266-267`), so its props come from `useGroupBlocks`, which sets the lifetime at `data-grid-server/use-group-blocks.ts:722`. (`data-grid-server/use-data-grid-server-rows.ts:691` is the flat path.) Under `checkSubtree`, `getSelectedRows()` returns:

```ts
{ mode: "tree"; all: boolean; checkedIds: readonly string[]; uncheckedIds: readonly string[]; exactIds: readonly string[]; mixedIds: readonly string[]; count: number | null; spec: ServerSpec }
```

  The tree mode has no `ids` and no `excludedIds` field (B1).
- **Shown state on a server tree**: the client sees only the rows it holds. The shown state of R summarizes R and its held kept descendants. R also shows mixed when an `unchecked` decision sits on an unloaded row below it: the client knew that row's ancestors when it was decided. So a `checked` or `exact` row with no held descendants shows checked.
- **Who evaluates**: the app's handler. Let D be R's nearest ancestor-or-self in `checkedIds ∪ uncheckedIds ∪ exactIds`. Row R is selected when all three hold:
  1. D = R and R is in `checkedIds ∪ exactIds`; or D is a proper ancestor of R and D is in `checkedIds`; or there is no D and `all` is true.
  2. R is not in `mixedIds`. These are rows whose own state is checked but that show mixed (above).
  3. R is in `checkedIds ∪ exactIds`, or R is in the tree result for `spec`: the matches of its filters and search plus their ancestors, as the server's own tree answer keeps them.

  Clause 3 keeps a row the user checked directly while the spec hides it. Inherited rows follow `spec`, and `spec` is always the spec every inheriting decision was made under: the spec-change rule (§1) turns every older `checked` decision into `exact` and ends `all`. So a spec change never widens a check, and the handler never meets an inheriting decision from an older spec. The docs give a recursive CTE recipe. `count` is `null` unless every inheriting subtree is loaded.
- **Value readers and writers on a server tree** (one rule for R4, R5 and R6): C can hold rows that are not loaded.
  - **Reads** (copy, export `checked-rows`, status stats) take the loaded rows of C. Copy and export announce the label `grid.checkedRowsUnloaded`, and stats show the existing `≈` approximate flag.
  - **Writes** (cut, clear contents) refuse. They write nothing, announce the same label, and give a development warning once.
  - Delete, duplicate and move are refused with `server-groups`, as today.
  - Presence sends the loaded rows, as R8 says.
- **Request bounds**: `parseTreeSelection` reads `{ selection }` and checks:
  - `mode` is `"tree"` and `all` is a boolean;
  - each id is a non-empty string of at most 1,024 characters (`MAX_PARENT_ID_LENGTH`, `data-grid-server/parent-id-limit.ts:2`);
  - the four lists together hold at most 100,000 ids, the client's cap on decisions;
  - `spec` passes `parseServerSpec` (`data-grid-server/parse-server-spec.ts:79`) with the caller's column rules.

  Every failure is a `ServerSpecError`. It returns the lists and the parsed spec. The handler passes ids as parameters.
- **Response**: the app decides. The grid sends the value and reads nothing back.
- **Client mode**: everything is evaluated on the client. No request shape changes.
- **Window sources**: a client `getParentId` grid with `totalRowCount` (lazy or scroll without a server tree) shows its rows flat (`store/tree-view-dispatch.ts:34-36`), so `checkSubtree` is ignored there with the §2 warning. A server tree in scroll mode is a server tree: the contract above applies. Its header box follows the pilot's server header box (§1): `all` while the view holds unloaded rows, else the click rule on each held root.
- **Parity matrix**: add a `checkSubtree` row to `research/parity-matrix.json` with the eight mode cells the `tree-data` row has (`research/parity-matrix.json:640-702`). Allowed statuses are `supported`, `gap`, `n/a` and `unverified` (`scripts/verify-parity.mjs:23`).
  - `L`, `PC` (paging rule), `C` (a controlled `filterState` or `searchText` takes the spec-change path at `store/sync-props.ts:644-646`), `SS` (the grid filters on the client, so the client spec-change rule applies; a sort change writes nothing; the store ignores `across-filters`, so hidden checked rows lose their check) and `API`: `supported`, evidence `tests/parity/tree-checks.parity.test.tsx` and `store/tree-checks.test.tsx`.
  - `FS` (`filterMode="server"` on a client tree: the freeze rule for grids that do not hold every row; hidden checked rows lose their check, and the decisions of ids that leave `data` drop): `supported`, evidence the parity test and `store/tree-checks.test.tsx`.
  - `PS` and `Z` (server tree, pages and scroll mode): `supported`, evidence the parity test and `data-grid-server/use-data-grid-server-rows.tree-checks.test.tsx`.

  Then run `node scripts/verify-parity.mjs --write`.

## 5. Bounds per reader
- Delete, duplicate, export and copy: a cascade never covers more rows than "select all matching" does today, so there is no new cap.
- `maxWriteCells` caps cut and clear.
- Export: `maxRows` caps.
- Stats: `MAX_STATUS_CELLS` caps with `≈`.
- Presence: truncates at 10,000.
- Decisions and the server lists: 100,000. Past it, the grid fails closed (§1): a gesture changes nothing, and a rebuild clears the checks. `parseTreeSelection` refuses more ids.
- `maxSelectionIds` and `maxBoundIds` do not apply, because `parseSelection` refuses mode `tree`.

## 6. Breaking entries (rows on `breaking-changes-2-2*.mdx`, CHANGELOG `**Breaking:**`)
- **B1 `selected-rows-tree-mode`**: `DataGridSelectedRows` (`store/selected-rows.ts:9-26`) gains mode `"tree"`, which has no `ids` and no `excludedIds`. Two kinds of consumer code stop compiling, also without `checkSubtree`:
  - an exhaustive `switch` on `mode`;
  - a two-way narrowing such as `mode === "ids" ? ids : excludedIds`. Today both modes carry both fields, so it compiles; with `"tree"` in the else branch, `excludedIds` does not exist there.

  In-repo consumers to migrate in the same change:
  - `registry/default/examples/data-grid-server-selection-demo.tsx:30-31`, `:36` (the two-way narrowing, which fails);
  - `content/docs/(server)/rows-live-data/select-server-rows.mdx:48-50` (the same pattern in a code block) and its mode prose at `:81`;
  - `content/docs/(reference)/contracts/server-rows-contract.mdx:239-241` (the same pattern);
  - the mode lists in `content/docs/(build)/selection-shortcuts/checked-rows.mdx:128`, `content/docs/(reference)/types-hooks/store-hooks.mdx:105` and `content/docs/(server)/rows-live-data/query-selected-rows.mdx:64`.

  `data-grid-server-query/parse-selection.ts:70` reads `unknown` input, so it compiles as is, and R9 changes its answer for `"tree"` to `unsupported`. Migration: handle `"tree"` with `parseTreeSelection`, or throw.
- **B2 `duplicate-rows-closed-parent`**: `duplicateRows(ids)` now duplicates every row it names by id, as `deleteRows(ids)` deletes one: a row under a closed tree parent, a row a filter hides, and a row on another page. Before, it skipped a row without a view row silently. This holds without `checkSubtree` and on a plain grid; a copy of a row outside the view moves no view row. The change covers the four places in R11: `store/data-write.ts:1244-1247`, `:1258`, the async settle at `:647-653`, and `finishDuplicate` at `:584-585`. An async `duplicateRow` that settles after its source's parent closed now still lands. No in-repo caller passes such ids today: the keyboard and the menu pass view rows (`interaction/dispatch-grid-action.ts:377`, `data-grid-context-menu/menu-items.tsx:296`).
- **B3 `select-all-matching-check-cap`**: `SelectAllMatchingResult` (`store/action-types.ts:8`) gains the reason `"too-many-checks"`. Only a `checkSubtree` client tree under a filter returns it, when the decisions would pass `MAX_HIDDEN_CHECKED_ROWS`. An exhaustive `switch` on `reason` fails to compile until it handles the new case. No in-repo code outside the store and its tests reads these reasons.
- Additive, no entry needed: `checkSubtree`; `ctx.parentId` on `duplicateRow` in a tree; `parseTreeSelection`; the label `grid.checkedRowsUnloaded`; `rowIds` and the optional source fields on `rowOperationTargets` (R14).

## 7. Size (gzip estimates, not measured; measure on the post-fix-lane baseline)
- **Core**, in bytes:

  | Part | Before the inspection | Now |
  | --- | --- | --- |
  | R1 | 25 | 25 |
  | R2 (+ listener runs on `treeChecks`) | 40 | 50 |
  | R3 | 30 | 30 |
  | R5 | 50 | 50 |
  | R6 hook | 15 | 15 |
  | R7 (+ `null`-total announcement) | 40 | 60 |
  | R10 | 40 | 40 |
  | R11 (+ B2 by id in four places) | 60 | 90 |
  | R13 marker | 50 | 50 |
  | R14 `rowIds`, C emptiness test | 0 | 45 |
  | Gestures in `store/check-actions.ts` (+ `selectRow`, `setSelection(null)`, drop shown checks, paging header) | 90 | 140 |
  | Cache keys and emptiness tests (`store/hooks.ts`, the rowIds cache, the delete gate, `store/hidden-checked-rows.ts`, `clipboard/use-grid-clipboard.ts`, the reset and remembered-row guards) | 0 | 35 |
  | Carry, rename and forget | 40 | 40 |
  | Prop strip | 15 | 15 |
  | **Total** | **≈ 0.5 KB** | **≈ 0.65 KB (645 B)** |

  Design §0 assumed 0.25 KB, so this needs a place in the budget table (open risk 4).
- **Measured** (2026-12-03, first load, gzip): feat `e3326bdc2` 147,899 B, `lane-t9` 149,907 B, so the core seam costs 2,008 B, about 3x the estimate. `BUDGET_GZIP_BYTES` takes 149,907 B. Standalone minified gzip per file, tip minus base: `store/check-actions.ts` +1,778 (moved from `store/create-store.ts` −559), `store/checked-rows.ts` +532, `store/commit.ts` +246 (parent chain and its warning), `store/sync-props.ts` +186, `store/data-write.ts` +151, `store/row-operation-targets.ts` +150 (`rowIds`), `store/hooks.ts` +123, `store/view-follow.ts` +94, the clipboard hooks +153, labels and live region +70. These standalone numbers do not add up to the bundle delta, because each file pays its own gzip header and dictionary.
- **Tree slot** `store/tree-checks.ts`: ≈ 2.1 KB. It was 1.8 KB before the `exact` freeze (+0.15), the full post-order walk (+0.1) and the server shown state (+0.05).
- **Add-ons**: io 40 B, status bar 70 B (banner reads C), context menu 30 B, server-query 50 B, data-grid-server 420 B (`exactIds`).

## 8. Standing rules ("Every feature brief carries", AGENTS.md)
- **Isolated callbacks**: `onBeforeDeleteRows`, `duplicateRow` and `getParentId` are already isolated and reported once per grid (`store/data-write.ts:547-550`, `parentIdOf` in `store/feature-slots.ts`). The cascade adds no new callback.
- **Sync values**: no new callback expects a sync value. `duplicateRow` already accepts a promise.
- **View rebuilds**: no new inline function prop. `checkSubtree` is a boolean, and toggling it remounts the rule (a development warning when it changes after mount, like `tree`).
- **Messages and labels**: catalog rows for four messages: prop without tree, decision cap (reused), duplicate parent mismatch, server copy/cut/clear refused. Label `grid.checkedRowsUnloaded`.
- **Opt-out, manual equivalent, policy hook**:
  - Opt-out: `checkSubtree={false}`, the default.
  - Manual equivalent: `actions.setRowChecked(rowId, checked)` works on a row under a closed parent under `checkSubtree`. Today it does nothing there (`store/create-store.ts:1176`). `getSelectedRows()` returns the cascaded set.
  - Policy hook: `onBeforeDeleteRows` (refuse or narrow the cascade), and `ctx.parentId` for copies.
- **Release work**: docs page through the simple-english skill, CHANGELOG, the gates, and `pnpm test:compiler`.

## 9. Design text this spec replaces
- §13 "Row actions … keep acting on visible checked rows only. No silent cascade." Replaced by R10 and R11: they cascade, with the full list in `onBeforeDeleteRows`.
- §13 "The status bar and select-all also keep counting view rows." Replaced by R6 and R7.
- §13 tests "delete targets equal visible checked rows" and "select-all and counts unchanged". Replaced by the tests in R6, R7 and R10.
- §13 "Breaking: no". Replaced by B1, B2 and B3.
- This spec's first draft (a17002b3): "Lazy and scroll sources: not applicable" and the `n/a` parity cells. Replaced by §4 "Window sources" and the eight-cell parity row. Its open risk 2 (server spec changes) is replaced by the pilot's filter rule (§1 "Spec changes"). Its client header box without paging is kept; the paged header box follows the pilot's paging rule, and the server header box follows the pilot's server header box (`.crew/rounds/t9-spec-inspect-2.md` item 3).
- `.crew/rounds/decision-review.md` §6 (no cascade). Superseded by the user decision of 2026-11-30.

## 10. Open risks
1. **Move: decided.** The user decision named move, but every move in a tree is refused (`store/data-write.ts:663-670`; the tree branch at `:667-670`). The pilot decided on 2026-12-02 that move stays refused (R12). Tree move (reparenting) would be its own item.
2. **Server spec changes: decided.** The filter rule (§1 "Spec changes") replaces the two mitigation options. A server spec change ends `all` and freezes checks into `exact` decisions, so it never widens a check. Cost: after a spec change, a frozen parent's children that load later show unchecked, and a frozen parent shows mixed once a loaded child shows unchecked. On a server tree, held rows that a later filter hides stay checked: the store remembers them (window mode), and the server keeps them through `exactIds`. On a client tree with `filterMode="server"` they lose their check: the store ignores `across-filters` there, and the decisions of ids that leave `data` drop (§1).
3. **Desync between the rule and `selection.rows`.** Every writer of the row channel must go through the rule, or the derived channel drifts from C. The writers are the rows of the §1 gesture table. Mitigation: a sweep test that runs each row of that table under `checkSubtree` and asserts that the derived channel equals the view rows of C.
4. **Budget.** The core seam is ≈ 0.65 KB (§7), against the 1,000 B headroom that other items also claim. Cutting R6 stats and the R5 server refusal saves only ≈ 70 B. The standing budget rule decides. The extra post-order walk (§1 "State and bounds") is a perf cost, not a byte cost: measure it on a 100,000-row tree.
5. **`selectAllMatching` past the cap needs a new reason.** Under a client filter it writes decisions, and past the cap it changes nothing. Chosen: the honest reason `"too-many-checks"` (B3), because "Breaking is fine if it is better". The alternative is to reuse `"disabled"`, which avoids B3 but names the wrong cause. The pilot confirms B3 or picks the alternative.
6. **Orphans that `onBeforeDeleteRows` does not count.** Deleting a checked parent turns its filter-hidden children with `unchecked` decisions into roots (R10), and the payload does not report them. Chosen: a known risk, documented on the docs page, with a guard test. The alternative is an additive payload field (for example `orphanCount`, ~20 B core) with its own failing-first test.
7. **Third-party `rowOperationTargets` callers.** A plugin that passes `rows` to `deleteRowsAt` acts on the shown part of C only under `checkSubtree` (R14). The opt-in prop and the `rows` JSDoc are the only guards.

Further risks:

- **Mixed-parent semantics (§1).** A parent with its own check and one unchecked child is not deleted. A user who checked the parent and then unchecked one child may expect the parent to be deleted. Prior art (AG Grid, MUI) supports this choice, but it is from memory and not verified.
- **Clear contents and cut have no confirmation gate.** They can rewrite many rows the user cannot see. Undo and `maxWriteCells` are the only guards.
- **`store/check-actions.ts` must land first.** Pre-step P0 landed (8963ba96), but the file ceilings still leave no room in `store/types.ts`, `store/create-store.ts` or `store/data-write.ts` until `store/check-actions.ts` exists.
- **Opaque slot type.** Wait for TYPES' opaque `DataGridTreeFeature` (T1), so that the `checks` member is no public surface.
