import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useMemo, useState } from "react";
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

type HarnessProps = { changes: DataChange<Row>[]; created: string[]; rowCount?: number; pending?: Promise<void>; processing?: Promise<void>; asyncValue?: boolean; blank?: boolean; onSetColumns?: (set: (next: typeof columns) => void) => void; onSetRows?: (set: (next: (rows: readonly Row[]) => readonly Row[]) => void) => void };

const asyncColumns = columns.map((column) => (column.id === "value" ? { ...column, validate: asyncNumber } : column));

function Harness({ changes, created, rowCount = 2, pending, processing, asyncValue = false, blank = false, onSetRows, onSetColumns }: HarnessProps) {
  const { plugin } = useDataGridFill(processing ? { processFill: (fill) => processing.then(() => fill.cells) } : {});
  const [shown, setShown] = useState(columns);
  onSetColumns?.(setShown);
  const [data, setData] = useState<readonly Row[]>(() => Array.from({ length: rowCount }, (_, i) => ({ id: `r${i}`, label: `L${i}`, value: i < 2 ? i * 2 + 2 : null })));
  onSetRows?.(setData);
  const columnActions = useMemo(() => (blank ? { insert: () => {} } : undefined), [blank]);
  return (
    <DataGridProvider
      columnActions={columnActions}
      spareColumn={blank ? "grow" : undefined}
      data={data}
      columns={asyncValue ? asyncColumns : shown}
      getRowId={(r) => r.id}
      plugins={[plugin]}
      spareRow={blank ? "grow" : true}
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
  await dragHandleTo(document.querySelector<HTMLElement>("[data-spare-row]")!.querySelectorAll<HTMLElement>('[role="gridcell"][aria-colindex]')[1]!);
}

async function dragHandleTo(cell: HTMLElement) {
  const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
  const target = cell.getBoundingClientRect();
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

  it("drops the fill when a column moved into its place while createRow was pending", async () => {
    const changes: DataChange<Row>[] = [];
    let release = () => {};
    let setColumns: (next: typeof columns) => void = () => {};
    const pending = new Promise<void>((resolve) => (release = resolve));
    await render(<Harness changes={changes} created={[]} pending={pending} onSetColumns={(set) => (setColumns = set)} />);
    await dragIntoSpareRow();
    setColumns([...columns].reverse());
    await vi.waitFor(() => expect(cellOf(0, 0).textContent).toBe("2"));
    release();
    await frame();
    expect(changes).toHaveLength(0);
  });

  it("adds no row when a row above left while processFill was pending", async () => {
    const changes: DataChange<Row>[] = [];
    const created: string[] = [];
    let release = () => {};
    let setRows: (next: (rows: readonly Row[]) => readonly Row[]) => void = () => {};
    const processing = new Promise<void>((resolve) => (release = resolve));
    await render(<Harness changes={changes} created={created} rowCount={4} processing={processing} onSetRows={(set) => (setRows = set)} />);
    await vi.waitFor(() => expect(cellOf(3, 1)).toBeTruthy());
    await userEvent.click(cellOf(2, 1));
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeTruthy());
    await dragHandleTo(cellOf(3, 1));
    setRows((rows) => rows.slice(1));
    await vi.waitFor(() => expect(cellOf(0, 0).textContent).toBe("L1"));
    release();
    await frame();
    expect(created).toEqual([]);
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

describe("a fill into the blank rows of spareRow=\"grow\"", () => {
  async function dragIntoBlanks(offset: number, props: Partial<HarnessProps> = {}) {
    const changes: DataChange<Row>[] = [];
    const created: string[] = [];
    await render(<Harness changes={changes} created={created} blank {...props} />);
    await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
    await userEvent.click(cellOf(0, 1));
    cellOf(1, 1).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeTruthy());
    const rowHeight = cellOf(0, 1).getBoundingClientRect().height;
    const layer = document.querySelector<HTMLElement>("[data-grid-blank-rows]")!.getBoundingClientRect();
    const at = { clientX: cellOf(0, 1).getBoundingClientRect().left + 5, clientY: layer.top + (offset + 0.5) * rowHeight };
    document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, ...at }));
    await frame();
    const preview = document.querySelector<HTMLElement>(gridAttrSelector("fillPreview"))?.getBoundingClientRect();
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 2 }));
    return { changes, created, preview, layer, rowHeight };
  }

  it("creates every row the drag covers and continues the series, as one change", async () => {
    const { changes, created, preview, layer, rowHeight } = await dragIntoBlanks(2);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(created).toEqual(["fill", "fill", "fill"]);
    expect(changes[0]!.ops.map((op) => (op.type === "insert" ? op.row.value : null))).toEqual([6, 8, 10]);
    expect(Math.abs(preview!.top - layer.top)).toBeLessThan(1);
    expect(Math.abs(preview!.height - 3 * rowHeight)).toBeLessThan(1);
  });

  it("waits for the promises of createRow", async () => {
    const { changes } = await dragIntoBlanks(1, { pending: Promise.resolve() });
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops.map((op) => (op.type === "insert" ? op.row.value : null))).toEqual([6, 8]);
  });
});

it("an active blank cell shows no fill handle", async () => {
  await render(<Harness changes={[]} created={[]} blank />);
  await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
  await userEvent.click(cellOf(1, 1));
  await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeTruthy());
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  await vi.waitFor(() => expect(document.querySelector("[data-blank-row]")).toBeTruthy());
  expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeNull();
});

it("a drag at the end edge does not scroll into the blank columns", async () => {
  await render(<Harness changes={[]} created={[]} blank />);
  await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
  await userEvent.click(cellOf(1, 1));
  const handle = await vi.waitFor(() => document.querySelector<HTMLElement>(gridAttrSelector("fillHandle")) ?? expect.fail("no handle"));
  const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
  const at = { bubbles: true, button: 0, pointerId: 2, clientX: grid.getBoundingClientRect().right - 2, clientY: cellOf(1, 1).getBoundingClientRect().top + 5 };
  handle.dispatchEvent(new PointerEvent("pointerdown", at));
  document.dispatchEvent(new PointerEvent("pointermove", at));
  await new Promise((resolve) => setTimeout(resolve, 500));
  document.dispatchEvent(new PointerEvent("pointerup", at));
  expect(grid.scrollLeft).toBe(0);
});
