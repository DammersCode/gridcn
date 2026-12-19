# Spec: non-selectable columns (`selectable: false`, #138)

## Goal

A column that holds only buttons (open, export, delete) never takes the cursor. A press on a
button runs the button, and the grid's selection features leave the column out.

## Decisions

1. **Column option, no per-cell variant.** `ColumnDef.selectable?: boolean`, default `true`, like
   `sortable` and `searchable`. A per-cell `isCellSelectable` would make navigation, select all and
   copy read row data (unloaded rows in lazy and server modes, O(rows × cols) for select all), and
   it would break the rectangle model of ranges. AG Grid (`suppressNavigable`) and MUI also decide
   this per column. A function form can come later without a breaking change, as `readOnly` has.
2. **The cursor never lands on it.** The store actions `selectCellAt`, `setActiveCellAt`,
   `extendToAt`, `pushRangeAt` and `selectColumnAt` do nothing for the column. A press on it keeps
   the active cell and the selection, so a button such as "export selected" can act on them.
3. **Keys skip it.** `stepColumn` and `stepRangeEdge` step over it (arrows, Shift+Arrow, the commit
   move). Home, End, Ctrl+Home, Ctrl+End and Ctrl+Arrow land on the nearest selectable column,
   searched away from the start column first (`selectableColumnNear`). The Tab seed takes the
   first selectable column.
4. **Ranges stay rectangles.** A range that spans a middle action column paints over it; its cells
   get no `aria-selected`. Select all stops before an action column at an edge.
5. **One copy and paste model.** Copy, cut and the copy headers leave the column out. Paste writes
   the copied columns onto the selectable columns from the target on, so a copy pastes back
   unchanged. Delete, fill, quick search, find and replace, and the status bar skip the column.
   API writes (`updateCells`, `commitChange`) still reach it: `readOnly` is the write switch.
6. **Keyboard access.** Tab is not bound in the grid. Tab from the active cell reaches the buttons
   in DOM order. Escape in a button of an action cell focuses the active cell, not the action cell.
   A right-click on the column opens the browser menu.

## Modes

The option changes only the client cursor and the client gestures. Client, client pages, lazy and
server sources behave the same: no request shape changes, and the server never sees the option.
