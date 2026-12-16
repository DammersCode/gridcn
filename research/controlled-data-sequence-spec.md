# Controlled data: late echoes of own arrays

## Problem

With controlled `data`, the grid syncs the `data` prop after React renders it. A write can land between that render and the sync: in a microtask after the commit, in a child layout effect, or while a transition renders an older array. The sync then saw the older own array as foreign, took it back, and the next write built on it, so the change between them was lost. 2.1 and 2.2 lost changes this way at any row count.

## Rule

- `writeThenEmit` numbers every array it hands to `onDataChange` (a `WeakMap` from array to sequence number).
- A sync keeps the store's array when the prop is an own array that no sync has seen yet and the store holds a newer own array. That prop is a late echo.
- The same prop in the next sync stays out too. An urgent render between two transition commits syncs the kept-out array again.
- An own array at or below the newest synced one (an undo in the app's state) and every array the grid did not hand out replace the rows, as before.

## Contract change

An `onDataChange` that skips its setter for a write right after an accepted write, before a render, leaves that write in the grid, also after later renders, and the next write that the app takes carries it into the app's array. 2.1 dropped it at the next render. A single skipped write still drops at the next render. To refuse a write, set a new array.

## Limits

- A consumer that stores a copy (`[...next]`, a mapped array, React Query structural sharing) hands the grid new arrays, so the rule cannot see an echo. Store the received array.
- An urgent render before a transition commits syncs the adopted array again and drops the pending write, as in 2.1. The grid cannot tell it from a refusal.

## Tests

`store/controlled-data-sequence.test.ts`, `store/controlled-data-sequence-react.test.tsx`, `store/controlled-data-sequence-grid.test.tsx`, `tests/fetch-cache-recipe.test.tsx`.
