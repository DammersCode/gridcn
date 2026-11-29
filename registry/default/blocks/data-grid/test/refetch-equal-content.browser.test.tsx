import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import { DataGrid, defineColumns, type DataGridPlugin } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import "@/app/global.css";

type Row = { id: string; name: string; qty: number };
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 100 },
] as const);
const makeRows = () => Array.from({ length: 300 }, (_, i) => ({ id: `r${i}`, name: `n${i}`, qty: i }));
const frames = (n = 4) => new Promise<void>((resolve) => { const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1))); step(n); });

type Probe = { store?: { getState: () => DataGridStoreState }; setData?: (rows: Row[]) => void; data?: Row[] };

async function mount() {
  const probe: Probe = {};
  const plugin: DataGridPlugin = {
    name: "probe",
    Mount: function ProbeMount() {
      probe.store = useDataGridStoreApi() as never;
      return null;
    },
  };
  function App() {
    const [data, setData] = useState<Row[]>(makeRows);
    probe.setData = setData;
    probe.data = data;
    return <DataGrid aria-label="Rows" data={data} onDataChange={(next) => setData(next as Row[])} columns={columns} getRowId={(r) => r.id} plugins={[plugin]} className="h-[300px] w-[400px]" />;
  }
  await render(<App />);
  await frames();
  const scroller = [...document.querySelectorAll<HTMLElement>("*")].find((el) => el.scrollHeight > el.clientHeight + 100 && getComputedStyle(el).overflowY !== "visible")!;
  scroller.scrollTop = 1200;
  await frames();
  return { probe, scroller };
}
const nameCells = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')];
const cell = (rowId: string, columnId: string) => nameCells().find((el) => el.textContent === rowId.replace("r", "n"))!.closest('[role="row"]')!.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`);
const shownRowIds = () => nameCells().map((el) => el.textContent!.replace("n", "r"));
const snapshot = (probe: Probe, scroller: HTMLElement) => {
  const s = probe.store!.getState();
  const input = document.querySelector<HTMLInputElement>('[role="gridcell"] input, [role="gridcell"] textarea');
  return { scrollTop: scroller.scrollTop, activeCell: s.activeCell, selection: JSON.stringify(s.selection), editing: s.editing && { rowId: s.editing.rowId, columnId: s.editing.columnId, session: s.editing.session }, draft: input?.value ?? null, editorFocused: input !== null && document.activeElement === input };
};
const refetchEqual = (probe: Probe) => probe.setData!(probe.data!.map((row) => ({ ...row })));

describe("a refetch with unchanged content hands the grid new row objects", () => {
  it("keeps the scroll position, the active cell, and the cell range", async () => {
    const { probe, scroller } = await mount();
    const rowIds = shownRowIds();
    const [first, second] = [rowIds[3]!, rowIds[6]!];
    await userEvent.click(cell(first, "name")!);
    await userEvent.keyboard("{Shift>}");
    await userEvent.click(cell(second, "qty")!);
    await userEvent.keyboard("{/Shift}");
    await frames();
    const before = snapshot(probe, scroller);
    const oldRow = probe.store!.getState().data[0];
    refetchEqual(probe);
    await frames(6);
    expect({ scrolled: before.scrollTop > 1000, active: before.activeCell !== null, range: before.selection, tookNewRows: probe.store!.getState().data[0] !== oldRow }).toMatchObject({ scrolled: true, active: true, range: expect.stringContaining('"width":2,"height":4'), tookNewRows: true });
    expect({ rowIds: [first, second], ...snapshot(probe, scroller) }).toEqual({ rowIds: [first, second], ...before });
  });

  it("keeps an open editor with its typed draft and its focus", async () => {
    const { probe, scroller } = await mount();
    const rowId = shownRowIds()[4]!;
    await userEvent.click(cell(rowId, "name")!);
    await userEvent.keyboard("{F2}");
    await expect.poll(() => snapshot(probe, scroller).editing).not.toBeNull();
    await userEvent.keyboard("{End} draft");
    const before = snapshot(probe, scroller);
    const oldRow = probe.store!.getState().data[0];
    refetchEqual(probe);
    await frames(6);
    expect({ scrolled: before.scrollTop > 1000, draft: before.draft, focused: before.editorFocused, tookNewRows: probe.store!.getState().data[0] !== oldRow }).toEqual({ scrolled: true, draft: `${rowId.replace("r", "n")} draft`, focused: true, tookNewRows: true });
    expect({ rowId, ...snapshot(probe, scroller) }).toEqual({ rowId, ...before });
  });
});
