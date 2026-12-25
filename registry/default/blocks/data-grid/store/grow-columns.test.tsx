import { act, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { DataGridPlugin } from "../plugin-types";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from ".";
import { getInternalActions } from "./internal-actions";
import type { ColumnActionRecord, ColumnInsertAt, DataGridColumnActions, DataGridSyncProps } from "./sync-props-types";

type Row = { id: string } & Record<string, string>;
type Col = ColumnDef<Row, unknown>;
const col = (id: string): Col => ({ id, header: id, accessorKey: id });

type Insert = (at: ColumnInsertAt<Row>, add: (count: number) => void) => void | Promise<void>;

function mount(insert: Insert, extra: Partial<DataGridSyncProps<Row>> = {}) {
  const calls: ColumnInsertAt<Row>[] = [];
  const records: ColumnActionRecord[] = [];
  const onError = vi.fn();
  const plugin: DataGridPlugin<Row> = { name: "watch", onColumnAction: (record) => void records.push(record) };
  const plugins = [plugin];
  let store!: StoreApi<DataGridStoreState>;
  let next = 0;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  function App({ readOnly = false }: { readOnly?: boolean }) {
    const [columns, setColumns] = useState<Col[]>([col("a"), col("b")]);
    const columnActions: DataGridColumnActions<Row> = {
      insert: (at) => {
        calls.push(at);
        return insert(at, (count) => {
          const added = Array.from({ length: count }, () => col(`n${next++}`));
          setColumns((prev) => prev.toSpliced(at.index, 0, ...added));
        });
      },
    };
    return (
      <DataGridProvider columns={columns} getRowId={(r: Row) => r.id} defaultData={[{ id: "1", a: "x" }]} columnActions={columnActions} plugins={plugins} onError={onError} readOnly={readOnly} {...extra}>
        <Probe />
      </DataGridProvider>
    );
  }
  const { rerender } = render(<App />);
  const grow = (count: number) => {
    let ids: string[] | null = null;
    void getInternalActions(store)._growColumns(() => count).then((answer) => (ids = answer));
    return () => ids;
  };
  return { calls, records, onError, grow, internal: () => getInternalActions(store), ids: () => store.getState().visibleColumns.map((c) => c.id), setReadOnly: (readOnly: boolean) => rerender(<App readOnly={readOnly} />) };
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe("columns that a write past the last column asks for", () => {
  it("come from one insert call that names the count, right of the last visible column", async () => {
    const grid = mount((at, add) => add(at.count));
    const answer = grid.grow(3);
    await wait(10);
    expect(grid.calls).toEqual([{ index: 2, side: "right", anchorColumnId: "b", count: 3 }]);
    expect([answer(), grid.ids()]).toEqual([["n0", "n1", "n2"], ["a", "b", "n0", "n1", "n2"]]);
    expect(grid.records.map((record) => (record.kind === "insert" ? [record.columnId, record.at.index, record.grown] : null))).toEqual([["n0", 2, true], ["n1", 3, true], ["n2", 4, true]]);
  });

  it("come from more calls when insert ignores the count", async () => {
    const grid = mount((_at, add) => add(1));
    const answer = grid.grow(3);
    // React renders at the end of each act, so the pauses between the calls need one each
    for (let i = 0; i < 8; i++) await wait(30);
    expect(grid.calls.map(({ index, count }) => [index, count])).toEqual([[2, 3], [3, 2], [4, 1]]);
    expect(answer()).toEqual(["n0", "n1", "n2"]);
  });

  it("show later than the promise of insert, as with a refetch", async () => {
    const grid = mount((at, add) => {
      setTimeout(() => add(at.count), 120);
      return Promise.resolve();
    });
    const answer = grid.grow(2);
    await wait(60);
    expect(answer()).toBeNull();
    await wait(150);
    expect([answer(), grid.calls.length]).toEqual([["n0", "n1"], 1]);
  });

  it("a rejected insert answers with none and reports the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount(() => Promise.reject(new Error("no")));
    const answer = grid.grow(1);
    await wait(10);
    expect([answer(), grid.onError.mock.calls.map(([event]) => event.code)]).toEqual([[], ["column-action-failed"]]);
  });

  it("an insert that adds none answers after 5 seconds and reports it", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount(() => {});
    const answer = grid.grow(1);
    await act(() => vi.advanceTimersByTimeAsync(4900));
    expect(answer()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(200));
    vi.useRealTimers();
    expect([answer(), grid.onError.mock.calls.map(([event]) => event.code)]).toEqual([[], ["column-action-failed"]]);
  });

  it("wait for an insert that runs, and the menu insert is refused meanwhile", async () => {
    const pending: (() => void)[] = [];
    const grid = mount((at, add) => new Promise<void>((resolve) => pending.push(() => (add(at.count), resolve()))));
    const first = grid.grow(1);
    const second = grid.grow(1);
    act(() => grid.internal()._insertColumn("a", "right"));
    await wait(10);
    expect(grid.calls).toHaveLength(1);
    await act(async () => pending.shift()?.());
    await wait(10);
    expect([first(), grid.calls.length, grid.calls[1]?.index]).toEqual([["n0"], 2, 3]);
    await act(async () => pending.shift()?.());
    await wait(10);
    expect(second()).toEqual(["n1"]);
  });

  it("a column that shows after the grid stopped waiting still gets a record, so undo can remove it", async () => {
    let finish!: () => void;
    const grid = mount((at, add) => new Promise<void>((resolve) => (finish = () => (add(at.count), resolve()))));
    const answer = grid.grow(1);
    await wait(10);
    grid.setReadOnly(true);
    await wait(10);
    expect(answer()).toEqual([]);
    await act(async () => finish());
    await wait(10);
    expect(grid.records.map((record) => (record.kind === "insert" ? [record.columnId, record.grown] : null))).toEqual([["n0", undefined]]);
  });

  it("a second try after a refused insert records its column once", async () => {
    let calls = 0;
    const grid = mount((at, add) => (calls++ === 0 ? Promise.reject(new Error("offline")) : Promise.resolve().then(() => add(at.count))));
    grid.grow(1);
    await wait(10);
    grid.grow(1);
    await wait(80);
    expect(grid.records.map((record) => (record.kind === "insert" ? [record.columnId, record.grown] : null))).toEqual([["n0", true]]);
  });
});
