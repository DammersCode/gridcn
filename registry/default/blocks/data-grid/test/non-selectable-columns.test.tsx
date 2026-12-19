import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, GridAction } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from "../store";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { resolveCopyScope, serializeCopyScope } from "../clipboard/copy-scope";
import { pasteText } from "../clipboard/use-grid-clipboard";
import { searchedColumnIds } from "../store/view-filters";
import { textCellType } from "../cell-types/text";
import { planReplace } from "@/registry/default/blocks/data-grid-find-replace/plan-replace";

type Row = { id: string; name: string; act: string; city: string; end: string };
const actionColumn = (id: "act" | "end"): ColumnDef<Row, unknown> => ({ id, header: id, accessorKey: id, selectable: false });
// name | act (action) | city | end (action)
const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }, actionColumn("act"), { id: "city", header: "City", accessorKey: "city" }, actionColumn("end")];
const rows: Row[] = [
  { id: "r0", name: "Ada", act: "open", city: "Oslo", end: "x" },
  { id: "r1", name: "Ben", act: "open", city: "Rome", end: "x" },
  { id: "r2", name: "Cy", act: "open", city: "Lima", end: "x" },
];

function mount(cols: ColumnDef<Row, unknown>[] = columns, data: Row[] = rows, extra: Partial<DataGridSyncProps<Row>> = {}): StoreApi<DataGridStoreState> {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={cols} defaultData={data} getRowId={(r: Row) => r.id} {...extra}>
      <Probe />
    </DataGridProvider>,
  );
  if (api === null) throw new Error("no store");
  return api;
}

const press = (store: StoreApi<DataGridStoreState>, action: GridAction) =>
  act(() => dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));

const at = (store: StoreApi<DataGridStoreState>, row: number, col: number) => act(() => store.getState().actions.selectCellAt({ row, col }));
const activeCol = (store: StoreApi<DataGridStoreState>) => store.getState().activeCell?.col;
const range = (store: StoreApi<DataGridStoreState>) => store.getState().selection.current?.range;

describe("a column with selectable: false", () => {
  it.each<[string, number, GridAction, number]>([
    ["ArrowRight skips a middle action column", 0, "moveRight", 2],
    ["ArrowLeft skips it back", 2, "moveLeft", 0],
    ["ArrowRight at the last selectable column stays", 2, "moveRight", 2],
    ["End lands on the last selectable column", 0, "moveRowEnd", 2],
    ["Ctrl+ArrowRight jumps over it", 0, "jumpRight", 2],
    ["Ctrl+End lands on the last selectable column", 0, "moveLastCell", 2],
  ])("%s", (_name, from, action, to) => {
    const store = mount();
    at(store, 0, from);
    press(store, action);
    expect(activeCol(store)).toBe(to);
  });

  it("a press on it keeps the active cell and the selection", () => {
    const store = mount();
    at(store, 1, 2);
    const before = store.getState().selection;
    const { actions } = store.getState();
    act(() => {
      actions.selectCellAt({ row: 0, col: 1 });
      actions.setActiveCellAt({ row: 0, col: 3 });
      actions.extendToAt({ row: 0, col: 3 });
      actions.pushRangeAt({ row: 2, col: 1 });
      actions.selectColumnAt(1);
    });
    expect([store.getState().activeCell, store.getState().selection]).toEqual([{ row: 1, col: 2 }, before]);
  });

  it("Shift+ArrowRight and Shift+End never put a range edge on it", () => {
    const store = mount();
    at(store, 0, 2);
    press(store, "extendRight");
    expect(range(store)).toEqual({ x: 2, y: 0, width: 1, height: 1 });
    at(store, 0, 0);
    press(store, "extendLastCell");
    expect(range(store)).toEqual({ x: 0, y: 0, width: 3, height: 3 });
  });

  it("select all stops before an action column at the edge", () => {
    const store = mount();
    at(store, 0, 0);
    act(() => store.getState().actions.selectAll());
    act(() => store.getState().actions.selectAll());
    expect(range(store)).toEqual({ x: 0, y: 0, width: 3, height: 3 });
  });

  it("copy leaves it out, and the copied text pastes back onto the selectable columns only", () => {
    const store = mount();
    at(store, 0, 0);
    act(() => store.getState().actions.extendToAt({ row: 1, col: 2 }));
    const s = store.getState();
    const text = serializeCopyScope(s, resolveCopyScope(s)!);
    expect(text).toEqual([["Ada", "Oslo"], ["Ben", "Rome"]]);
    at(store, 2, 0);
    act(() => pasteText(store.getState(), store.getState().actions, "Dee\tKiel", undefined, store));
    expect(store.getState().data[2]).toEqual({ id: "r2", name: "Dee", act: "open", city: "Kiel", end: "x" });
  });

  it("a paste over it resolves each pasted column on the column it lands on", () => {
    const resolveTexts = vi.fn(() => {});
    const resolving = columns.map((column) => (column.id === "city" ? { ...column, type: "resolving" } : column));
    const store = mount(resolving, rows, { cellTypes: { text: textCellType, resolving: { ...textCellType, resolveTexts } } });
    at(store, 0, 0);
    act(() => pasteText(store.getState(), store.getState().actions, "Dee\tKiel", undefined, store));
    expect(resolveTexts).toHaveBeenCalledWith(["Kiel"], undefined, expect.anything());
  });

  it("typing on the spare row in it adds no row", () => {
    const createRow = vi.fn((): Row => ({ id: "new", name: "", act: "", city: "", end: "" }));
    const store = mount(columns, rows, { spareRow: true, createRow });
    act(() => store.getState().actions.startEditingAt({ row: 3, col: 1 }, "x"));
    expect(createRow).not.toHaveBeenCalled();
  });

  it("Delete over a range leaves its cells as they are", () => {
    const store = mount();
    at(store, 0, 0);
    act(() => store.getState().actions.extendToAt({ row: 0, col: 2 }));
    act(() => store.getState().actions.deleteSelection());
    expect(store.getState().data[0]).toEqual({ id: "r0", name: "", act: "open", city: "", end: "x" });
  });

  it("quick search and find and replace do not read it", () => {
    expect(searchedColumnIds(columns)).toEqual(["name", "city"]);
    const s = mount().getState();
    expect(planReplace(s, "open", "shut").patches).toEqual([]);
  });

  it("property: a copy pasted at the start of another row restores the selectable cells and keeps the action cells", () => {
    const text = fc.string({ maxLength: 6 }).filter((value) => !/[\t\n\r"]/.test(value) && value.trim() === value);
    fc.assert(
      fc.property(text, text, (name, city) => {
        const store = mount(columns, [{ id: "a", name, act: "open", city, end: "x" }, { id: "b", name: "?", act: "keep", city: "?", end: "y" }]);
        at(store, 0, 0);
        act(() => store.getState().actions.extendToAt({ row: 0, col: 2 }));
        const s = store.getState();
        const copied = serializeCopyScope(s, resolveCopyScope(s)!).map((cells) => cells.join("\t")).join("\n");
        at(store, 1, 0);
        act(() => pasteText(store.getState(), store.getState().actions, copied, undefined, store));
        expect(store.getState().data[1]).toEqual({ id: "b", name, act: "keep", city, end: "y" });
      }),
      { numRuns: 30 },
    );
  });

  it("property: no key sequence puts the cursor on an action column, also when every column is one", () => {
    const moves: GridAction[] = ["moveLeft", "moveRight", "moveUp", "moveDown", "moveRowStart", "moveRowEnd", "jumpLeft", "jumpRight", "moveFirstCell", "moveLastCell"];
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }), fc.array(fc.constantFrom(...moves), { maxLength: 12 }), (mask, keys) => {
        const cols = mask.map((selectable, i): ColumnDef<Row, unknown> => ({ id: `c${i}`, header: `C${i}`, accessorKey: "name", selectable }));
        const store = mount(cols);
        for (const key of keys) press(store, key);
        const active = store.getState().activeCell;
        expect(active === null || mask[active.col] === true).toBe(true);
      }),
      { numRuns: 60 },
    );
  });
});
