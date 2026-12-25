import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useMemo, useState } from "react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnInsertAt, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";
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

describe("a fill into the blank columns of spareColumn=\"grow\"", () => {
  type Sheet = { id: string } & Record<string, string>;
  type SheetProps = { insert?: (at: ColumnInsertAt<Sheet>) => Promise<void> | void; first?: string };
  const inserts: number[] = [];
  const changes: DataChange<Sheet>[] = [];
  let undo: () => void = () => {};
  function SheetHarness({ insert, first = "7" }: SheetProps) {
    const [ids, setIds] = useState(["a", "b"]);
    const [data, setData] = useState<readonly Sheet[]>([{ id: "r0", a: "x", b: first }, { id: "r1", a: "y", b: first === "" ? "" : "Q1" }]);
    const fill = useDataGridFill();
    const history = useDataGridHistory<Sheet>();
    undo = history.undo;
    return (
      <DataGrid<Sheet>
        aria-label="Sheet"
        className="h-75 w-[600px]"
        data={data}
        columns={ids.map((id) => ({ id, header: id, accessorKey: id, width: 100 }))}
        plugins={[fill.plugin, history.plugin]}
        spareRow="grow"
        spareColumn="grow"
        createRow={() => ({ id: crypto.randomUUID() })}
        columnActions={{
          insert: async (at) => {
            inserts.push(at.count);
            await insert?.(at);
            setIds((prev) => prev.toSpliced(at.index, 0, ...Array.from({ length: at.count }, (_, i) => `n${prev.length + i}`)));
          },
          remove: (removed) => setIds((prev) => prev.filter((id) => !removed.includes(id))),
        }}
        onDataChange={(next, change) => {
          changes.push(change);
          setData(next);
        }}
      />
    );
  }
  const written = () => changes.flatMap((change) => change.ops.flatMap((op) => (op.type === "update" ? op.cells!.map((cell) => `${op.rowId}.${cell.columnId}=${String(cell.value)}`) : [])));

  /** Selects both cells of the last column and drags the handle to blank column `offset`. */
  async function dragRight(offset: number, props: SheetProps = {}, dy = 5) {
    inserts.length = 0;
    changes.length = 0;
    await render(<SheetHarness {...props} />);
    await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
    await userEvent.click(cellOf(0, 1));
    cellOf(1, 1).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    const handle = await vi.waitFor(() => document.querySelector<HTMLElement>(gridAttrSelector("fillHandle")) ?? expect.fail("no handle"));
    const last = cellOf(0, 1).getBoundingClientRect();
    const at = { clientX: last.right + 150 * offset + 75, clientY: last.top + dy };
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, ...at }));
    await frame();
    const preview = document.querySelector<HTMLElement>(gridAttrSelector("fillPreview"))?.getBoundingClientRect();
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 2 }));
    return { preview, last };
  }

  it("asks once for the columns the drag covers and fills them as one change", async () => {
    const { preview, last } = await dragRight(1);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(inserts).toEqual([2]);
    expect(changes[0]!.source).toBe("fill");
    expect(written()).toEqual(["r0.n2=7", "r0.n3=7", "r1.n2=Q1", "r1.n3=Q1"]);
    expect([Math.round(preview!.left - last.right), Math.round(preview!.width), Math.round(preview!.height)]).toEqual([0, 300, Math.round(2 * last.height)]);
  });

  it("is one step for undo, columns included", async () => {
    await dragRight(1);
    await vi.waitFor(() => expect(cellOf(1, 3)?.textContent).toBe("Q1"));
    undo();
    await vi.waitFor(() => expect(document.querySelectorAll('[role="columnheader"]')).toHaveLength(2));
  });

  it("writes nothing when the app refuses the columns", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await dragRight(1, { insert: () => Promise.reject(new Error("no")) });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect([inserts, changes]).toEqual([[2], []]);
  });

  it("lands late without moving the cursor that the user took elsewhere", async () => {
    let answer!: () => void;
    await dragRight(1, { insert: () => new Promise<void>((resolve) => (answer = resolve)) });
    await userEvent.click(cellOf(0, 0));
    answer();
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(written()).toContain("r1.n3=Q1");
    await userEvent.keyboard("{F2}");
    expect(document.activeElement!.closest('[role="gridcell"]')).toBe(cellOf(0, 0));
  });

  it("lands when an earlier fill still waits for its columns", async () => {
    const answers: (() => void)[] = [];
    await dragRight(1, { insert: () => new Promise<void>((resolve) => answers.push(resolve)) });
    const at = { bubbles: true, button: 0, pointerId: 2, clientX: cellOf(0, 1).getBoundingClientRect().right + 225, clientY: cellOf(0, 1).getBoundingClientRect().top + 5 };
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    handle.dispatchEvent(new PointerEvent("pointerdown", at));
    document.dispatchEvent(new PointerEvent("pointermove", at));
    await frame();
    document.dispatchEvent(new PointerEvent("pointerup", at));
    answers[0]!();
    await vi.waitFor(() => expect(written()).toEqual(["r0.n2=7", "r0.n3=7", "r1.n2=Q1", "r1.n3=Q1"]));
    expect(inserts).toEqual([2]);
  });

  it("asks for no column when the source is empty", async () => {
    await dragRight(1, { first: "" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect([inserts, changes]).toEqual([[], []]);
  });

  it("scrolls on into the blank columns while the pointer rests at the end edge", async () => {
    await render(<SheetHarness />);
    await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
    await userEvent.click(cellOf(0, 1));
    const handle = await vi.waitFor(() => document.querySelector<HTMLElement>(gridAttrSelector("fillHandle")) ?? expect.fail("no handle"));
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const at = { bubbles: true, button: 0, pointerId: 2, clientX: grid.getBoundingClientRect().right - 2, clientY: cellOf(0, 1).getBoundingClientRect().top + 5 };
    handle.dispatchEvent(new PointerEvent("pointerdown", at));
    document.dispatchEvent(new PointerEvent("pointermove", at));
    await vi.waitFor(() => expect(grid.scrollLeft).toBeGreaterThan(200));
    document.dispatchEvent(new PointerEvent("pointercancel", at));
  });
});
