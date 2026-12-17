import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridFill } from "../data-grid-fill";
import "@/app/global.css";

type Row = { id: string; label: string; value: number | null };
const columns = [
  { id: "label", header: "Label", accessorKey: "label" as const, type: "text" as const, width: 120 },
  { id: "value", header: "Value", accessorKey: "value" as const, type: "number" as const, width: 100 },
];

// an async schema that accepts every value
const asyncNumber = { "~standard": { version: 1 as const, vendor: "test", validate: (value: unknown) => Promise.resolve({ value }) } };

type HarnessProps = { changes: DataChange<Row>[]; created: string[]; rowCount?: number; pending?: Promise<void>; asyncValue?: boolean; onSetRows?: (set: (next: (rows: readonly Row[]) => readonly Row[]) => void) => void };

const asyncColumns = columns.map((column) => (column.id === "value" ? { ...column, validate: asyncNumber } : column));

function Harness({ changes, created, rowCount = 2, pending, asyncValue = false, onSetRows }: HarnessProps) {
  const { plugin } = useDataGridFill();
  const [data, setData] = useState<readonly Row[]>(() => Array.from({ length: rowCount }, (_, i) => ({ id: `r${i}`, label: `L${i}`, value: i < 2 ? i * 2 + 2 : null })));
  onSetRows?.(setData);
  return (
    <DataGridProvider
      data={data}
      columns={asyncValue ? asyncColumns : columns}
      getRowId={(r) => r.id}
      plugins={[plugin]}
      spareRow
      createRow={(index, ctx) => {
        created.push(ctx.source ?? "");
        const row = { id: `n${index}`, label: "", value: null };
        return pending ? pending.then(() => row) : row;
      }}
      onDataChange={(next, change) => {
        changes.push(change);
        setData(next);
      }}
    >
      <DataGridRoot className="h-75" aria-label="Fill into the spare row">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

/** Selects the first two value cells and drags the fill handle to the value cell of the spare row. */
async function dragIntoSpareRow() {
  await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
  await userEvent.click(cellOf(0, 1));
  cellOf(1, 1).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
  document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
  await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeTruthy());
  const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
  const target = document.querySelector<HTMLElement>("[data-spare-row]")!.querySelectorAll<HTMLElement>('[role="gridcell"][aria-colindex]')[1]!.getBoundingClientRect();
  handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2 }));
  document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, clientX: target.left + 5, clientY: target.top + 5 }));
  await frame();
  document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 2 }));
}

const cellOf = (row: number, col: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][aria-colindex="${col + 1}"]`)!;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

describe("fill into the spare row", () => {
  it("continues the series into one new row, as one change", async () => {
    const changes: DataChange<Row>[] = [];
    const created: string[] = [];
    await render(<Harness changes={changes} created={created} />);
    await dragIntoSpareRow();
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(created).toEqual(["fill"]);
    expect(changes[0]!.source).toBe("fill");
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 2, row: { id: "n2", value: 6 } }]);
    await vi.waitFor(() => expect(cellOf(2, 1).textContent).toBe("6"));
    expect(document.querySelector("[data-spare-row]")).toBeTruthy();
  });

  it("writes the new row when a column validates asynchronously", async () => {
    const changes: DataChange<Row>[] = [];
    await render(<Harness changes={changes} created={[]} asyncValue />);
    await dragIntoSpareRow();
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 2, row: { id: "n2", value: 6 } }]);
  });

  it("drops the fill when the rows changed places while createRow was pending", async () => {
    const changes: DataChange<Row>[] = [];
    let release = () => {};
    let setRows: (next: (rows: readonly Row[]) => readonly Row[]) => void = () => {};
    const pending = new Promise<void>((resolve) => (release = resolve));
    await render(<Harness changes={changes} created={[]} pending={pending} onSetRows={(set) => (setRows = set)} />);
    await dragIntoSpareRow();
    setRows((rows) => [...rows].reverse());
    await vi.waitFor(() => expect(cellOf(0, 1).textContent).toBe("4"));
    release();
    await frame();
    expect(changes).toHaveLength(0);
  });

  it("never reaches the stuck spare row while rows below the viewport are left", async () => {
    const changes: DataChange<Row>[] = [];
    const created: string[] = [];
    await render(<Harness changes={changes} created={created} rowCount={1000} />);
    await dragIntoSpareRow();
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(created).toEqual([]);
    expect(changes[0]!.ops.length).toBeLessThan(40);
  });
});
