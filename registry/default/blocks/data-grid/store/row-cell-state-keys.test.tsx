import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRowCellState, useDataGridRawStore } from "../store";

type Row = { id: string; v: number };

const columns: readonly ColumnDef<Row, unknown>[] = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, header: `C${i}`, accessorKey: "v" }));
const data: Row[] = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, v: i }));

class CountingSet<T> extends Set<T> {
  hits = 0;
  override has(value: T): boolean {
    this.hits++;
    return super.has(value);
  }
}

class CountingMap<K, V> extends Map<K, V> {
  hits = 0;
  override get(key: K): V | undefined {
    this.hits++;
    return super.get(key);
  }
}

function Wrapper({ children }: { children: ReactNode }) {
  return <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id}>{children}</DataGridProvider>;
}

function useHarness() {
  return { api: useDataGridRawStore(), rows: [useDataGridRowCellState(0), useDataGridRowCellState(1), useDataGridRowCellState(2), useDataGridRowCellState(3)] };
}

function mountWithFlashAndError() {
  const { result } = renderHook(useHarness, { wrapper: Wrapper });
  const { actions } = result.current.api.getState();
  act(() => {
    actions.flashCells([{ rowId: "r1", columnId: "c2" }], 60_000);
    actions.setCellErrors([{ rowId: "r3", columnId: "c1", message: "bad" }]);
  });
  return result;
}

describe("useDataGridRowCellState with live flashes and cell errors", () => {
  it("an unrelated store write looks up no per-cell key", () => {
    const result = mountWithFlashAndError();
    const { api } = result.current;
    const flashing = new CountingSet(api.getState().flashingCells);
    const errors = new CountingMap(api.getState().cellErrors);
    act(() => api.setState({ flashingCells: flashing, cellErrors: errors }));
    flashing.hits = 0;
    errors.hits = 0;
    act(() => api.setState({}));
    expect({ flashLookups: flashing.hits, errorLookups: errors.hits }).toEqual({ flashLookups: 0, errorLookups: 0 });
  });

  it("maps the flash and the error to their view columns, also after a column hides", () => {
    const result = mountWithFlashAndError();
    expect([...(result.current.rows[1]?.flashingCols ?? [])]).toEqual([2]);
    expect([...(result.current.rows[3]?.errorCols ?? [])]).toEqual([[1, "bad"]]);
    expect(result.current.rows[0]?.flashingCols).toBeNull();
    expect(result.current.rows[0]?.errorCols).toBeNull();
    act(() => result.current.api.getState().actions.setColumnHidden("c0", true));
    expect([...(result.current.rows[1]?.flashingCols ?? [])]).toEqual([1]);
    expect([...(result.current.rows[3]?.errorCols ?? [])]).toEqual([[0, "bad"]]);
  });

  it("a write that changes none of the row's inputs computes no row state", () => {
    let idCalls = 0;
    const countingWrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={data} columns={columns} getRowId={(r) => { idCalls++; return r.id; }}>{children}</DataGridProvider>
    );
    const { result } = renderHook(useHarness, { wrapper: countingWrapper });
    act(() => result.current.api.getState().actions.flashCells([{ rowId: "r1", columnId: "c2" }], 60_000));
    const before = result.current.rows;
    idCalls = 0;
    act(() => result.current.api.setState({}));
    expect(idCalls).toBe(0);
    expect(result.current.rows).toEqual(before);
  });

  it("keeps a colon in a row id or a column id apart", () => {
    const { result } = renderHook(useHarness, { wrapper: Wrapper });
    act(() => result.current.api.getState().actions.setCellErrors([{ rowId: "r2:c1", columnId: "c3", message: "other" }]));
    expect(result.current.rows[2]?.errorCols).toBeNull();
  });
});
