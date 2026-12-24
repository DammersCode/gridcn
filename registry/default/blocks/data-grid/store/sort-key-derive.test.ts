import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SortSpec } from "../types";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { sortKeyColumnCount } from "./sort-key-cache";
import type { InternalSyncProps } from "./types";

type Row = { id: string; n: number | null; t: string | null; u: unknown; s: string };

const columns = [
  { id: "n", header: "N", accessorKey: "n", type: "number" },
  { id: "t", header: "T", accessorKey: "t", type: "text" },
  { id: "u", header: "U", accessorKey: "u" },
  { id: "s", header: "S", accessorKey: "s", type: "select", options: { choices: ["low", "mid", "high"] } },
];
const TEXTS = ["Anna", "anna", "Äpfel", "apfel", "item 10", "item 9", "", null, "ß", "ss"];
/** Above the keyed sort's minimum row count, also after every delete of a run. */
const COUNT = 400;

const rowOf = (id: string, seed: number): Row => ({
  id,
  n: seed % 9 === 0 ? null : seed % 11 === 0 ? Number.NaN : ((seed * 37) % 60) - 30.5,
  t: seed % 3 === 0 ? `w${seed % 97}` : (TEXTS[seed % TEXTS.length] ?? null),
  u: seed % 5 === 0 ? null : `u ${seed % 40}`,
  s: ["low", "mid", "high", "other", ""][seed % 5] ?? "",
});

function mount(data: readonly Row[]) {
  let created = 0;
  const init = {
    defaultData: data,
    columns,
    getRowId: (row: Row) => row.id,
    createRow: (index: number) => rowOf(`new-${++created}`, index * 13 + created),
    duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy-${++created}` }),
  } as unknown as InternalSyncProps; // the test rows are erased at the store boundary
  const store = createDataGridStore(init);
  getInternalActions(store)._syncConfig(init);
  getInternalActions(store)._syncProps(init);
  getInternalActions(store)._armWrites();
  return store;
}

const write = fc.record({ kind: fc.constantFrom("edit", "insert", "delete", "duplicate", "undo"), at: fc.nat(COUNT - 1), seed: fc.nat(500), count: fc.integer({ min: 1, max: 5 }) });

afterEach(() => vi.restoreAllMocks());

describe("sort keys after a write through the grid", () => {
  it("order the rows like a grid that mounts with the written rows", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fc.assert(
      fc.property(fc.array(write, { minLength: 1, maxLength: 8 }), fc.constantFrom("n", "t", "u", "s"), fc.constantFrom<SortSpec["direction"]>("asc", "desc"), (writes, columnId, direction) => {
        const store = mount(Array.from({ length: COUNT }, (_, i) => rowOf(`r${i}`, i)));
        const act = () => store.getState().actions;
        for (const column of columns) act().setSortState([{ columnId: column.id, direction: "asc" }]);
        for (const { kind, at, seed, count } of writes) {
          const { data } = store.getState();
          const rows = Array.from({ length: count }, (_, i) => (at + i * seed) % data.length);
          if (kind === "edit") act().commitCellValueAt({ row: at, col: seed % 3 }, seed % 3 === 0 ? seed : `e${seed}`);
          else if (kind === "insert") act().insertRowsAt(at, count);
          else if (kind === "delete") act().deleteRowsAt(rows);
          else if (kind === "duplicate") act().duplicateRowsAt(rows);
          else act().commitChange({ source: "history", ops: [{ type: "insert", rowId: `back-${at}`, row: rowOf(`back-${at}`, seed), index: at }] });
        }
        const sorts: SortSpec[] = [{ columnId, direction }, { columnId: "s", direction: "desc" }];
        act().setSortState([]);
        act().setSortState(sorts);
        const fresh = mount(store.getState().data as Row[]);
        fresh.getState().actions.setSortState(sorts);
        expect(store.getState().viewIndex).toEqual(fresh.getState().viewIndex);
      }),
      { numRuns: 60 },
    );
    // Development rebuilds every kept key and warns on the first one that differs.
    expect(warn.mock.calls.filter(([text]) => String(text).includes("changed without a new"))).toEqual([]);
  });

  it("are made again for the new rows, and not after a write of more rows than the grid follows", () => {
    const store = mount(Array.from({ length: COUNT }, (_, i) => rowOf(`r${i}`, i)));
    const keptNow = () => sortKeyColumnCount(store.getState().dataWrite, store.getState().data);
    store.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]);
    store.getState().actions.commitCellValueAt({ row: 0, col: 1 }, "zz");
    expect(keptNow()).toBe(0);
    // A filter that leaves few rows never builds keys for every row; only keys that follow the edit can show here.
    store.getState().actions.setFilterState([{ columnId: "n", operator: "lt", value: "20" }]);
    expect(keptNow()).toBe(1);

    const patches = Array.from({ length: 300 }, (_, i) => ({ rowId: `r${i}`, columnId: "t", value: `p${i}` }));
    store.getState().actions.updateCells(patches, { source: "stream" });
    store.getState().actions.setFilterState([{ columnId: "n", operator: "lt", value: "10" }]);
    expect(keptNow()).toBe(0);
  });
});
