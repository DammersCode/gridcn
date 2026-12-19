# Spec: a click on the spare row adds a row (#137)

## Goal

The spare row acts like a full-row button. A click on its "+" or anywhere on the row adds one
empty row at the end. Before, a click selected one spare cell behind the placeholder, which runs
over several cells, so the ring looked wrong. The repo owner decided this is the default, with no
option (2026-12-19).

## Decisions

1. **Add on `click`.** A press stops at the row, so it never arms a range drag or selects a spare
   cell. `click` (not `pointerdown`) keeps a touch scroll that starts on the row from adding rows.
2. **One path.** `_addSpareRow` calls `createRow(data.length, ctx)` with `ctx.source: "spare"`
   and appends through the spare-row commit (`insertSpareRow`): one change, one undo step, the page
   turns on a full last page, and the row stays last under a sort or filter. The cursor goes to the
   first editable, selectable cell of the new row. Each click starts its own gate run, so fast
   clicks with an async `createRow` add one row each. A throw or a rejection adds nothing.
3. **Keyboard stays.** Arrow Down from the last row, typing, paste and fill into the spare row work
   as before. Enter, Space and F2 on the spare row add a row, as a click does. The active spare row
   draws one ring around the whole row.
4. **Double click.** Each click that hits the spare row adds a row. On an inline spare row the
   second click lands on the new row, so its `dblclick` edits that row.
5. **Label.** The default placeholder becomes "Add row" and names the "+" button. A changed
   default text is a breaking change (row `spare-row-placeholder`).

## Modes

Client and client pages append to `data`. With `useDataGridServerRows`, each click sends one
`insert` to `onSave`, as a typed spare row does; the server keeps or refuses the empty row.
