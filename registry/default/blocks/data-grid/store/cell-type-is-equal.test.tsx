import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "../store";
import { pasteText } from "../clipboard/use-grid-clipboard";
import { useDataGridHistory, type UseDataGridHistoryResult } from "@/registry/default/blocks/data-grid-history/use-data-grid-history";

type Row = { id: string; tags: readonly string[] };

const tagsType = (isEqual: (a: readonly string[], b: readonly string[]) => boolean) => ({
  Cell: () => null,
  Editor: () => null,
  toText: (value: readonly string[]) => value.join(", "),
  fromText: (text: string) => text.split(",").map((part) => part.trim()).filter(Boolean),
  clearValue: () => [],
  isEmpty: (value: readonly string[]) => value.length === 0,
  isEqual,
});

const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((tag, i) => tag === b[i]);

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "tags", header: "Tags", accessorKey: "tags", type: "tags" }];

function setup(isEqual: (a: readonly string[], b: readonly string[]) => boolean = sameTags) {
  const onDataChange = vi.fn();
  let store!: StoreApi<DataGridStoreState>;
  let history!: UseDataGridHistoryResult<Row>;
  function Capture() {
    store = useDataGridStoreApi();
    return null;
  }
  function Harness() {
    history = useDataGridHistory<Row>();
    return (
      <DataGridProvider data={[{ id: "1", tags: ["a", "b"] }]} columns={columns} getRowId={(row) => row.id} cellTypes={{ tags: tagsType(isEqual) }} plugins={[history.plugin]} onDataChange={onDataChange}>
        <DataGridRoot>
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  return { onDataChange, store: () => store, history: () => history };
}

afterEach(cleanup);

const gestures: Record<string, (s: StoreApi<DataGridStoreState>) => void> = {
  edit: (s) => {
    s.getState().actions.startEditingAt({ row: 0, col: 0 });
    s.getState().actions.commitCellEdit(["a", "b"]);
  },
  paste: (s) => {
    s.getState().actions.selectCellAt({ row: 0, col: 0 });
    pasteText(s.getState(), s.getState().actions, "a, b");
  },
  fill: (s) => s.getState().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "tags", value: ["a", "b"] }], { source: "fill" }),
  updateCells: (s) => {
    expect(s.getState().actions.updateCells([{ rowId: "1", columnId: "tags", value: ["a", "b"] }], { source: "edit" }).skipped).toEqual([{ patchIndex: 0, reason: "no-op" }]);
  },
};

describe("CellType.isEqual", () => {
  it.each(Object.keys(gestures))("makes an equal %s a no-op: no onDataChange, no history entry", (gesture) => {
    const grid = setup();
    const before = grid.store().getState().data[0];
    act(() => gestures[gesture]!(grid.store()));
    expect(grid.onDataChange).not.toHaveBeenCalled();
    expect(grid.history().canUndo).toBe(false);
    expect(grid.store().getState().data[0]).toBe(before);
  });

  it("writes the value when isEqual throws", () => {
    const grid = setup(() => {
      throw new Error("boom");
    });
    act(() => gestures["edit"]!(grid.store()));
    expect(grid.onDataChange).toHaveBeenCalledTimes(1);
    expect((grid.store().getState().data[0] as Row).tags).toEqual(["a", "b"]);
  });

  it("writes a value that isEqual reports as different", () => {
    const grid = setup();
    act(() => grid.store().getState().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "tags", value: ["a"] }], { source: "fill" }));
    expect(grid.onDataChange).toHaveBeenCalledTimes(1);
    expect(grid.history().canUndo).toBe(true);
  });
});
