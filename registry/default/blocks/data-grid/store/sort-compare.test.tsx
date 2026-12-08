import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { CellType, ColumnDef } from "../types";
import { DataGridProvider, useDataGridActions, useDataGridViewIndex } from "../store";
import { cellTypes as builtinCellTypes } from "../cell-types/cell-types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

/**
 * A cell type's `compare` is resolved into the sort path: the collator over `String(value)`
 * segments digit runs — 1.5 would sort before 1.25 and negatives would sort backwards — so
 * `compare` must win over the collator for typed columns.
 */

type Row = { id: string; price: number | null; when: string | null; untyped: number };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "price", header: "Price", accessorKey: "price", type: "number" },
  { id: "when", header: "When", accessorKey: "when", type: "date" },
  { id: "untyped", header: "Untyped", accessorKey: "untyped" },
];

function harness(data: Row[], overrides: { cellTypes?: Record<string, CellType> } = {}) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        onDataChange={() => {}}
        {...(overrides.cellTypes ? { cellTypes: overrides.cellTypes } : {})}
      >
        {children}
      </DataGridProvider>
    );
  }
  return renderHook(() => ({ actions: useDataGridActions(), viewIndex: useDataGridViewIndex() }), { wrapper: Wrapper });
}

const decimals: Row[] = [
  { id: "a", price: 1.5, when: null, untyped: 0 },
  { id: "b", price: 1.25, when: null, untyped: 0 },
  { id: "c", price: 1.9, when: null, untyped: 0 },
  { id: "d", price: 10.1, when: null, untyped: 0 },
  { id: "e", price: 2, when: null, untyped: 0 },
];

describe("cell-type compare wired into sorting (#85)", () => {
  it("sorts a number column by true numeric order, not by collated digit runs", () => {
    const { result } = harness(decimals);
    act(() => result.current.actions.setSortState([{ columnId: "price", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => decimals[row]!.price)).toEqual([1.25, 1.5, 1.9, 2, 10.1]);
  });

  it("sorts negatives ascending, not by magnitude", () => {
    const negatives: Row[] = [
      { id: "a", price: -5, when: null, untyped: 0 },
      { id: "b", price: 3, when: null, untyped: 0 },
      { id: "c", price: -10, when: null, untyped: 0 },
      { id: "d", price: 0, when: null, untyped: 0 },
    ];
    const { result } = harness(negatives);
    act(() => result.current.actions.setSortState([{ columnId: "price", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => negatives[row]!.price)).toEqual([-10, -5, 0, 3]);
  });

  it("reverses on desc and keeps null cells last in BOTH directions", () => {
    const withNulls: Row[] = [
      { id: "a", price: 2, when: null, untyped: 0 },
      { id: "b", price: null, when: null, untyped: 0 },
      { id: "c", price: 1, when: null, untyped: 0 },
    ];
    const { result } = harness(withNulls);
    act(() => result.current.actions.setSortState([{ columnId: "price", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => withNulls[row]!.price)).toEqual([1, 2, null]);
    act(() => result.current.actions.setSortState([{ columnId: "price", direction: "desc" }]));
    expect(result.current.viewIndex.map((row) => withNulls[row]!.price)).toEqual([2, 1, null]);
  });

  it("sorts a date column chronologically with nulls last", () => {
    const dates: Row[] = [
      { id: "a", price: 0, when: "2026-12-31", untyped: 0 },
      { id: "b", price: 0, when: null, untyped: 0 },
      { id: "c", price: 0, when: "2026-01-02", untyped: 0 },
    ];
    const { result } = harness(dates);
    act(() => result.current.actions.setSortState([{ columnId: "when", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => dates[row]!.when)).toEqual(["2026-01-02", "2026-12-31", null]);
  });

  it("leaves a column with no declared type on the default text comparator", () => {
    // `textCellType.compare` is localeCompare, which throws on a number and is strictly worse than
    // the numeric-aware default — an undeclared column must not opt into it.
    const untyped: Row[] = [
      { id: "a", price: 0, when: null, untyped: 10 },
      { id: "b", price: 0, when: null, untyped: 2 },
    ];
    const { result } = harness(untyped);
    act(() => result.current.actions.setSortState([{ columnId: "untyped", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => untyped[row]!.untyped)).toEqual([2, 10]);
  });

  it("honours a consumer's own compare over the built-in one", () => {
    const reversed: Record<string, CellType> = {
      ...(builtinCellTypes as unknown as Record<string, CellType>),
      number: { ...(builtinCellTypes.number as unknown as CellType), compare: (a, b) => (b as number) - (a as number) },
    };
    const { result } = harness(decimals, { cellTypes: reversed });
    act(() => result.current.actions.setSortState([{ columnId: "price", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => decimals[row]!.price)).toEqual([10.1, 2, 1.9, 1.5, 1.25]);
  });

  // A comparator that meets a value of the wrong shape either returns NaN (`number`: `a - b`) or
  // throws outright (`text`: `a.localeCompare`). Neither may take the grid down or make the order
  // non-transitive — both degrade to the text ordering for that pair.
  it("survives a NaN-producing comparator on a mistyped value", () => {
    const mixed = [
      { id: "a", price: "oops" as unknown as number, when: null, untyped: 0 },
      { id: "b", price: 2, when: null, untyped: 0 },
      { id: "c", price: 1, when: null, untyped: 0 },
    ] as Row[];
    const { result } = harness(mixed);
    act(() => result.current.actions.setSortState([{ columnId: "price", direction: "asc" }]));
    expect([...result.current.viewIndex].sort()).toEqual([0, 1, 2]);
  });

  it("survives a throwing comparator on a mistyped value", () => {
    type TextRow = { id: string; label: number };
    const textColumns: readonly ColumnDef<TextRow, unknown>[] = [
      { id: "label", header: "Label", accessorKey: "label", type: "text" },
    ];
    // numbers in a `type: "text"` column — `textCellType.compare` calls localeCompare and throws.
    const numbersInText: TextRow[] = [
      { id: "a", label: 10 },
      { id: "b", label: 2 },
    ];
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <DataGridProvider data={numbersInText} columns={textColumns} getRowId={(r) => r.id} onDataChange={() => {}}>
          {children}
        </DataGridProvider>
      );
    }
    const { result } = renderHook(
      () => ({ actions: useDataGridActions(), viewIndex: useDataGridViewIndex() }),
      { wrapper: Wrapper },
    );
    act(() => result.current.actions.setSortState([{ columnId: "label", direction: "asc" }]));
    // the text fallback is numeric-aware, so 2 still precedes 10 instead of the grid crashing
    expect(result.current.viewIndex.map((row) => numbersInText[row]!.label)).toEqual([2, 10]);
  });
});

type DerivedRow = { id: string; label: string; rank: number };

function derivedHarness(data: DerivedRow[], columns: readonly ColumnDef<DerivedRow, unknown>[]) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} onDataChange={() => {}}>
        {children}
      </DataGridProvider>
    );
  }
  return renderHook(() => ({ actions: useDataGridActions(), viewIndex: useDataGridViewIndex() }), { wrapper: Wrapper });
}

describe("column-level sortCompare", () => {
  const rows: DerivedRow[] = [
    { id: "a", label: "mid", rank: 2 },
    { id: "b", label: "zeta", rank: 1 },
    { id: "c", label: "alpha", rank: 3 },
  ];

  const rankColumns: readonly ColumnDef<DerivedRow, unknown>[] = [
    { id: "label", header: "Label", accessorKey: "label", sortCompare: (a, b) => a.rank - b.rank },
  ];

  it("sorts by the derived row field, not the column's cell value", () => {
    const { result } = derivedHarness(rows, rankColumns);
    act(() => result.current.actions.setSortState([{ columnId: "label", direction: "asc" }]));
    // rank order 1, 2, 3 -> zeta, mid, alpha (the cell text would order them alpha, mid, zeta)
    expect(result.current.viewIndex.map((row) => rows[row]!.label)).toEqual(["zeta", "mid", "alpha"]);
  });

  it("applies the SortSpec direction to the comparator", () => {
    const { result } = derivedHarness(rows, rankColumns);
    act(() => result.current.actions.setSortState([{ columnId: "label", direction: "desc" }]));
    expect(result.current.viewIndex.map((row) => rows[row]!.label)).toEqual(["alpha", "mid", "zeta"]);
  });

  it("defers a zero-returning pair to the default text compare", () => {
    const tieRows: DerivedRow[] = [
      { id: "a", label: "b", rank: 1 },
      { id: "b", label: "a", rank: 1 },
      { id: "c", label: "c", rank: 0 },
    ];
    const tieColumns: readonly ColumnDef<DerivedRow, unknown>[] = [
      {
        id: "label",
        header: "Label",
        accessorKey: "label",
        sortCompare: (x, y) => (x.rank === y.rank ? 0 : x.rank - y.rank),
      },
    ];
    const { result } = derivedHarness(tieRows, tieColumns);
    act(() => result.current.actions.setSortState([{ columnId: "label", direction: "asc" }]));
    // rank 0 goes first; the rank-1 tie falls back to the default compare over the cell text.
    expect(result.current.viewIndex.map((row) => tieRows[row]!.label)).toEqual(["c", "a", "b"]);
  });

  it("wins over the column's cell-type compare when both are present", () => {
    // without sortCompare these string labels in a `type: "number"` column NaN out to the text
    // fallback (alpha, mid, zeta); the column-level comparator must win and order by rank.
    const typedColumns: readonly ColumnDef<DerivedRow, unknown>[] = [
      {
        id: "label",
        header: "Label",
        accessorKey: "label",
        type: "number",
        sortCompare: (a, b) => a.rank - b.rank,
      },
    ];
    const { result } = derivedHarness(rows, typedColumns);
    act(() => result.current.actions.setSortState([{ columnId: "label", direction: "asc" }]));
    expect(result.current.viewIndex.map((row) => rows[row]!.label)).toEqual(["zeta", "mid", "alpha"]);
  });
});

describe("select sort order", () => {
  type Pick = { id: string; fruit: string };
  const choices = [
    { value: "z", label: "apple" },
    { value: "a", label: "Cherry" },
    { value: "m", label: "banana" },
  ];

  it("sorts by the choice label, case-insensitively, not by the stored value", () => {
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <DataGridProvider
          data={[{ id: "1", fruit: "a" }, { id: "2", fruit: "m" }, { id: "3", fruit: "z" }]}
          columns={[{ id: "fruit", header: "Fruit", accessorKey: "fruit", type: "select", options: { choices } }] as readonly ColumnDef<Pick, unknown>[]}
          getRowId={(r) => r.id}
        >
          {children}
        </DataGridProvider>
      );
    }
    const { result } = renderHook(() => ({ actions: useDataGridActions(), viewIndex: useDataGridViewIndex() }), { wrapper: Wrapper });

    act(() => result.current.actions.setSortState([{ columnId: "fruit", direction: "asc" }]));

    expect(result.current.viewIndex).toEqual([2, 1, 0]);
  });

  it("passes the column's options to a type's compare", () => {
    const compare = vi.fn((a: unknown, b: unknown) => String(a).localeCompare(String(b)));
    const withOptions: CellType = { ...(builtinCellTypes.text as unknown as CellType), compare };
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <DataGridProvider
          data={[{ id: "1", fruit: "b" }, { id: "2", fruit: "a" }]}
          columns={[{ id: "fruit", header: "Fruit", accessorKey: "fruit", type: "ordered", options: { rank: 1 } }] as readonly ColumnDef<Pick, unknown>[]}
          getRowId={(r) => r.id}
          cellTypes={{ ordered: withOptions }}
        >
          {children}
        </DataGridProvider>
      );
    }
    const { result } = renderHook(() => useDataGridActions(), { wrapper: Wrapper });

    act(() => result.current.setSortState([{ columnId: "fruit", direction: "asc" }]));

    expect(compare).toHaveBeenCalledWith(expect.anything(), expect.anything(), { rank: 1 });
  });
});

describe("select sort cost", () => {
  it("sorts 100k select rows by label within 1.5x the time of collating the labels per comparison", () => {
    const choices = Array.from({ length: 50 }, (_, i) => ({ value: `v${i}`, label: `Label ${(i * 37) % 50}` }));
    const rows = Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, fruit: `v${(i * 7919) % 50}`, label: `Label ${(((i * 7919) % 50) * 37) % 50}` }));
    function time(columnId: "fruit" | "label"): number {
      const store = createDataGridStore({
        data: rows,
        columns: [
          { id: "fruit", header: "Fruit", accessorKey: "fruit", type: "select", options: { choices } },
          { id: "label", header: "Label", accessorKey: "label", sortCompare: (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label) },
        ],
        getRowId: (row: unknown) => (row as { id: string }).id,
        cellTypes: builtinCellTypes,
      } as unknown as InternalSyncProps);
      const start = performance.now();
      store.getState().actions.setSortState([{ columnId, direction: "asc" }]);
      return performance.now() - start;
    }
    time("fruit");
    time("label");
    let selectSort = Infinity;
    let collatedSort = Infinity;
    // Best of up to 15 interleaved pairs: a load spike only slows single runs, so the minimums converge on the real cost.
    for (let i = 0; i < 15 && !(selectSort < collatedSort * 1.5 && i >= 3); i++) {
      selectSort = Math.min(selectSort, time("fruit"));
      collatedSort = Math.min(collatedSort, time("label"));
    }
    // integer ranks stay within the cost of collating the label per comparison
    expect(selectSort).toBeLessThan(collatedSort * 1.5);
  });
});
