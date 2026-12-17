# Spreadsheet editing: spare row, header end slot, column actions (2.3)

Issue #111 is the contract. This spec records the open details and the deviations. Paths are under
`registry/default/blocks/`.

## Props and labels

- `DataGridProvider`: `spareRow?: boolean | "inline"` (default `false`), `columnActions?: DataGridColumnActions`,
  `onBeforeDeleteColumns?: (columnIds, ctx) => boolean | void | Promise<boolean | void>`.
- `DataGridRoot`: `renderHeaderEnd?: (ctx: { addColumn?: () => void; label: string }) => ReactNode`, `headerEndWidth?: number` (36).
  `addColumn` is missing without `columnActions.insert` and while the grid is `readOnly`.
- `createRow` ctx `source` widens to `"insert" | "paste" | "spare" | "fill"`.
- `columnActions.insert(at)`: `at = { index, side, anchorColumnId, column? }`. `column` is set when undo
  restores a removed column or redo repeats an insert; the app inserts that definition with its id.
  `side: "left"` means toward the start, also in RTL.
- Each `columnActions` callback takes a last `ctx: { signal }`, like the other gates (gate name `columnAction`).
- `onError` code `column-action-failed`. Plugin event `onColumnAction(record)`.
- Labels: `spareRow` (`placeholder`, `rowName`), `headerEnd` (`addColumn`), `columnActions`
  (`insertBefore`, `insertAfter`, `rename`, `renameInput`, `delete(count)`, `select`, `failed`).

## Spare row

- Not in `data` and not in `viewIndex`. The body draws it as view row N (`viewIndex.length`) in its own layer.
- Shown when `spareRow`, `createRow`, not `readOnly`, not held by a server save, not `allMatching`, no group
  or tree shape, no pivot, not server grouping, the end of the result is loaded, and (client pages) the last
  page is shown.
- `true`: the row sticks to the bottom of the viewport while the end is out of view, and sits after the last
  row once the end scrolls in. A static CSS `min()` sets the position; there is no scroll
  write. `"inline"`: always after the last row.
- A grid that fetches its own pages passes `spareRow` only on the last page; the grid cannot tell which page is last.
- Server and scroll sources: the row shows only once the last row is loaded, and only inline (a stuck row
  that appears and disappears with block loads would flicker).
- The cursor is on the spare row when `activeCell.row === viewIndex.length`. View rebuilds keep it there
  while the row shows, else it moves to the last row.
- Typing, Enter, F2 or a checkbox toggle on it calls `createRow(data.length, { source: "spare" })` and
  edits that draft. The commit writes one change with one `insert` op: one undo step, one `onSave` insert.
  An empty or unchanged value, or Escape, drops the draft. `createRow` has no side effects.
- While an async `createRow` runs, typed text is kept and Enter does nothing.
- While stuck, a key or a click that edits scrolls to the end first.
- A paste on it creates all missing rows (`source: "paste"`), also without `enablePasteNewRows`. A fill drag
  reaches it once the last row is in view and creates one row (`source: "fill"`). Both are one change.
- A new row stays at the end of the view (`viewStale`) under sort, filter and search until the next sort,
  filter or page change. Client pages rebuild the view, so there a sort or a filter applies to the new row at once.
- Client pages without a sort or filter: a typed row or a paste into the spare row of a full last page opens the
  next page (`onPageChange` fires), and the cursor goes there with it. A fill keeps the page and the cursor on its source,
  and so does a typed row that a click on a data row commits. Server page mode stays on the page: the spare row moves to
  the next page and the cursor goes to the last row.
- Touch: a tap selects, a double tap edits, a pan scrolls.
- `aria-rowcount` counts it. It is left out of counts, select-all, checked rows, copy, cut, Delete, export, print, find and
  replace, status bar, presence and every row operation. `renderMarker` is not called; the marker shows "+".
- `aria-rowindex` follows the last data row; pinned bottom rows move one index down.

## Header end slot

- One extra grid track after the last column; it scrolls with the columns.
- Body rows leave the track empty. It is never a column: copy, export, filter, sort list, columns menu, find,
  autosize and presence do not see it.
- The control is a button with `labels.headerEnd.addColumn`. Header cells are not tab stops. The first
  Tab enters the cells, and Shift+Tab from the first cell reaches the button.

## Column actions

- Each callback adds its header menu items: `column-insert-left`, `column-insert-right`, `column-rename`,
  `column-delete`. `column-select` shows whenever column selection is on.
- Rename: the menu item or a double-click on the title opens an input in the header. Enter and blur commit,
  Escape cancels, an empty or unchanged title does not call `rename`. With `rename`, a click on the title
  sorts after the double-click window; keyboard sort never waits. The current title is `headerText`, else the
  header text, else the id. A renamed header shows the default content with the input, also with `renderHeaderCell`.
- Remove: `column-delete` takes all selected columns when the clicked one is selected. `onBeforeDeleteColumns` gates it (sync `false` or a promise of `false` declines).
- Move: with `move`, a header drag, the menu and the keyboard move call `move(columnId, toIndex)`, where
  `toIndex` is the final index in `columns`. With `move`, the order of `columns` wins over a local order.
- A pending callback holds the gesture. A second `insert` is refused while an async `insert` runs. A throw or a rejection reaches `onError` with `column-action-failed`.
- With `columnActions`, a column that leaves `columns` drops its sort, filter and hidden entry. Its width stays, for an undo. A
  new column appears after its predecessor in `columns`. Without `columnActions`, 2.2 behaviour stays.

## History records

| Action | Record | Undo calls | Redo calls |
| --- | --- | --- | --- |
| insert | `{ kind: "insert", columnId, at }`, `at.column` is the new definition | `remove([columnId])` | `insert(at)` |
| rename | `{ kind: "rename", columnId, title, prev }` | `rename(id, prev)` | `rename(id, title)` |
| remove | `{ kind: "remove", columns: [{ column, index, values }] }` | `insert({ ..., column })`, then the values | `remove(ids)` |
| move | `{ kind: "move", columnId, from, to }` | `move(id, from)` | `move(id, to)` |

- The new id of an insert is the first id that the next `columns` sync adds; no new id means no record.
- Undo and redo skip `onBeforeDeleteColumns`. A rejected undo keeps the entry on its stack.
- Undo without the inverse callback drops the entry. The values of a removed column cover the loaded rows only.
- Undo of a remove of several columns calls `insert` once per column and waits up to 5 seconds for each but the last to show.
  If one of these does not show, the entry stays and can run again.
- The move of a column group calls `move` once per column; each call is one record.
- A spare-row insert is a normal data change on the same stack.

## Modes

| Mode | Spare row | Header end, column actions |
| --- | --- | --- |
| Client data | sticky or inline | yes |
| Client pagination | last page only; a typed or pasted row on a full last page opens the next page | yes |
| Server pages, scroll, cursor | inline after the last row is loaded; insert through `onSave` | yes; no request change |
| `sortMode="server"` | outside the server order; a new row stays last until the next fetch | yes |
| Controlled `filterState` / `sortState` | unchanged | pruning a removed column emits the change once |
| Tree, grouping, pivot | none | yes (pivot columns get no action items) |

## Deviations from the issue

- `spareRow: true` sticks (asked for "always visible"); `"inline"` keeps it after the last row only.
- Server and scroll sources keep the inline rule.
- `insert` takes `at.column` for undo of remove and redo of insert.
- `column-select` is a visible change of the header menu.
- A paste on the spare row grows rows without `enablePasteNewRows`.
- `aria-rowcount` counts the spare row (asked for "left out"): an `aria-rowindex` above `aria-rowcount` is invalid.
- The "+" is the Tab stop before the cells, not the stop after the last header cell.
