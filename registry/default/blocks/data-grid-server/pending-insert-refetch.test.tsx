import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, defineColumns, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { spareRowShown } from "@/registry/default/blocks/data-grid/store/spare-row-view";
import { useDataGridServerRows, type SaveRefreshPolicy, type ServerRowsRequest } from "./data-grid-server";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text" }] as const);
const TOTAL = 25;

/** A counted scroll source whose saves settle only when the test says so. */
function setup(refreshAfterSave?: SaveRefreshPolicy) {
  const table = Array.from({ length: TOTAL }, (_, i): Row => ({ id: `r${i}`, name: `Person ${i}` }));
  const saves: { change: DataChange<Row>; accept: () => void; refuse: () => void }[] = [];
  const onSave = (change: DataChange<Row>) =>
    new Promise<void>((resolve, reject) => {
      const accept = () => {
        for (const op of change.ops) if (op.type === "insert") table.splice(op.index, 0, op.row);
        resolve();
      };
      saves.push({ change, accept, refuse: () => reject(new Error("refused")) });
    });
  const fetchRows = vi.fn(({ start, end }: ServerRowsRequest) => Promise.resolve({ rows: table.slice(start, end), totalRowCount: table.length }));
  let store!: StoreApi<DataGridStoreState>;
  let created = 0;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  let refresh!: () => void;
  let show!: (range: { start: number; end: number }) => void;
  function Harness() {
    const server = useDataGridServerRows<Row>({ mode: "scroll", loadDelayMs: 0, fetchRows, onSave, blockSize: 10, overscan: 0, refreshAfterSave });
    refresh = server.refresh;
    show = (range) => server.gridProps.onRenderedRowsChange?.(range);
    return (
      <DataGridProvider {...server.providerProps} columns={columns} spareRow createRow={() => ({ id: `new${created++}`, name: "" })}>
        <DataGridRoot aria-label="People">
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  const names = () => store.getState().data.slice(TOTAL).map((row) => (row as Row | undefined)?.name);
  return {
    table,
    saves,
    fetchRows,
    refresh: () => refresh(),
    names,
    state: () => store.getState(),
    toEnd: async () => {
      await waitFor(() => expect(store.getState().totalRowCount).toBe(TOTAL));
      act(() => show({ start: 15, end: TOTAL }));
      await waitFor(() => expect(spareRowShown(store.getState())).toBe(true));
    },
    type: async (text: string) => {
      await waitFor(() => expect(spareRowShown(store.getState())).toBe(true));
      const row = store.getState().viewIndex.length;
      act(() => store.getState().actions.startEditingAt({ row, col: 0 }, text));
      act(() => store.getState().actions.commitEditing(text, { dx: 0, dy: 1 }));
    },
  };
}

/** Longer than the frame an insert waits before it reloads, and than the reload. */
const settleFrames = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 120)));

describe("an insert whose save is pending in a counted scroll source", () => {
  it("stays in the grid through a refetch", async () => {
    const grid = setup();
    await grid.toEnd();
    await grid.type("a");
    await settleFrames();
    expect(grid.names()).toEqual(["a"]);
  });

  it("keeps the typing order of two rows whose saves overlap", async () => {
    const grid = setup();
    await grid.toEnd();
    await grid.type("a");
    await settleFrames();
    await grid.type("b");
    await settleFrames();
    expect(grid.saves.map(({ change }) => change.ops.map((op) => (op.type === "insert" ? op.index : null)))).toEqual([[TOTAL], [TOTAL + 1]]);
    await act(async () => grid.saves.forEach((save) => save.accept()));
    await waitFor(() => expect(grid.state().totalRowCount).toBe(TOTAL + 2), { timeout: 3000 });
    expect(grid.table.slice(TOTAL).map((row) => row.name)).toEqual(["a", "b"]);
    await waitFor(() => expect(grid.names()).toEqual(["a", "b"]));
  });

  it("stays after the save with refreshAfterSave off, which loads nothing again", async () => {
    const grid = setup(false);
    await grid.toEnd();
    await grid.type("a");
    await settleFrames();
    const before = grid.fetchRows.mock.calls.length;
    await act(async () => grid.saves[0]?.accept());
    await settleFrames();
    expect([grid.names(), grid.fetchRows.mock.calls.length]).toEqual([["a"], before]);
  });

  it("reloads after a refused save and drops the row", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = setup();
    await grid.toEnd();
    await grid.type("a");
    await settleFrames();
    await act(async () => grid.saves[0]?.refuse());
    await settleFrames();
    await waitFor(() => expect([grid.state().data.length, spareRowShown(grid.state())]).toEqual([TOTAL, true]), { timeout: 3000 });
  });

  it("stays visible after a row that another user added meanwhile", async () => {
    const grid = setup();
    await grid.toEnd();
    grid.table.push({ id: "other", name: "other" });
    await grid.type("a");
    await settleFrames();
    expect(grid.names()).toEqual(["other", "a"]);
    await act(async () => grid.saves[0]?.accept());
    await waitFor(() => expect(grid.state().totalRowCount).toBe(TOTAL + 2), { timeout: 3000 });
    await settleFrames();
    expect([...grid.names()].sort()).toEqual(["a", "other"]);
  });

  it("shows once while the blocks of the new count land one after the other", async () => {
    const grid = setup();
    await grid.toEnd();
    await grid.type("a");
    await settleFrames();
    grid.table.push({ id: "other", name: "other" });
    const release: (() => void)[] = [];
    const answer = grid.fetchRows.getMockImplementation()!;
    grid.fetchRows.mockImplementation(async (request) => {
      await new Promise<void>((resolve) => release.push(resolve));
      return answer(request);
    });
    await act(async () => grid.refresh());
    await waitFor(() => expect(release.length).toBeGreaterThan(0));
    for (let i = 0; i < 6; i++) {
      await act(async () => release.shift()?.());
      await settleFrames();
      const ids = grid.state().data.flatMap((row) => (row === undefined ? [] : [(row as Row).id]));
      expect(ids.filter((id) => id === "new0")).toEqual(["new0"]);
    }
  });
});
