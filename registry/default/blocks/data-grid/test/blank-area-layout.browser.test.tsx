import { trackRenders } from "./render-counter.test-helper";
import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef, type DataGridProviderProps, type DataGridRootProps } from "../data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import "@/app/global.css";

type Row = { id: string } & Record<string, string>;
type Col = ColumnDef<Row, unknown>;
const col = (id: string, extra: Partial<Col> = {}): Col => ({ id, header: id, accessorKey: id, width: 120, ...extra });

type Options = { rows?: number; columns?: Col[]; provider?: Pick<DataGridProviderProps<Row>, "spareRow" | "rowMarkers" | "getRowHeight" | "columnGroups" | "enableRowDelete">; root?: Partial<DataGridRootProps<Row>>; menu?: boolean };

async function mount({ rows = 4, columns = [col("a"), col("b")], provider = {}, root = {}, menu = false }: Options = {}) {
  const data = Array.from({ length: rows }, (_, i): Row => ({ id: `r${i}`, a: `a${i}`, b: `b${i}` }));
  function Host() {
    const [shown, setShown] = useState(columns);
    const [made] = useState(() => ({ rows: 0, columns: 0 }));
    const body = (
      <DataGridRoot aria-label="Sheet" className="h-75 w-[600px]" {...root}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    );
    return (
      <DataGridProvider<Row>
        defaultData={data}
        columns={shown}
        spareRow="grow"
        spareColumn="grow"
        createRow={() => ({ id: `new${made.rows++}` })}
        columnActions={{
          insert: ({ index, count }) => {
            const added = Array.from({ length: count }, () => col(`n${made.columns++}`));
            setShown((prev) => prev.toSpliced(index, 0, ...added));
          },
        }}
        {...provider}
      >
        {menu ? <DataGridContextMenu>{body}</DataGridContextMenu> : body}
      </DataGridProvider>
    );
  }
  await render(<Host />);
  await vi.waitFor(() => expect(layer()).toBeTruthy());
}

const grid = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const layer = () => document.querySelector<HTMLElement>("[data-grid-blank-columns]")!;
const cellOf = (row: number, column: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][aria-colindex="${column + 1}"]`);
const rect = (element: Element) => element.getBoundingClientRect();
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const focused = (row: number, column: number) => vi.waitFor(() => expect(document.activeElement).toBe(cellOf(row, column)));

describe("the blank area from right to left", () => {
  it("starts left of the last column, and the arrows, a click and a text work there", async () => {
    await mount({ root: { direction: "rtl" } });
    const last = rect(cellOf(0, 1)!);
    expect(Math.abs(rect(layer()).right - last.left)).toBeLessThan(1);
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard("{ArrowLeft}");
    await focused(0, 2);
    expect(Math.abs(rect(cellOf(0, 2)!).right - rect(cellOf(0, 1)!).left)).toBeLessThan(1);
    const box = rect(layer());
    await userEvent.click(layer(), { position: { x: Math.round(box.width) - 75, y: Math.round(1.5 * last.height) } });
    await focused(1, 2);
    await userEvent.keyboard("x{Enter}");
    await vi.waitFor(() => expect(cellOf(1, 2)?.textContent).toBe("x"));
  });

  it("grows on a sideways scroll", async () => {
    await mount({ root: { direction: "rtl" } });
    const before = Number(grid().getAttribute("aria-colcount"));
    grid().scrollLeft = -grid().scrollWidth;
    await vi.waitFor(() => expect(Number(grid().getAttribute("aria-colcount"))).toBeGreaterThan(before));
  });
});

describe("the lines of the blank area", () => {
  it.each([
    ["plain columns", {}],
    ["a pinned start column and row numbers", { columns: [col("a", { pin: "start" }), col("b")], provider: { rowMarkers: "number" as const } }],
    ["a flex column", { columns: [col("a", { flex: 1 }), col("b")] }],
    ["rows of different heights", { provider: { getRowHeight: (_row: unknown, index: number) => 30 + index * 11 } }],
    ["column groups", { provider: { columnGroups: [{ id: "g", header: "Group", children: ["a", "b"] }] } }],
  ])("meet the rows and the last column with %s", async (_name, options: Options) => {
    await mount(options);
    const lines = Array.from(layer().querySelectorAll<HTMLElement>(":scope > .inset-x-0"));
    const headerRows = Number(cellOf(0, 0) ? 2 : 3);
    for (let row = 0; row < 4; row++) {
      const cell = document.querySelector(`[role="row"][aria-rowindex="${row + headerRows}"] [role="gridcell"][aria-colindex="2"]`)!;
      expect(Math.abs(rect(lines[row]!).bottom - rect(cell).bottom)).toBeLessThan(0.6);
      expect(Math.abs(rect(layer()).left - rect(cell).right)).toBeLessThan(0.6);
    }
    const header = document.querySelector("[data-grid-blank-column-header]")!;
    expect(Math.abs(rect(header).bottom - rect(document.querySelector('[role="columnheader"][data-column-id="b"]')!).bottom)).toBeLessThan(0.6);
  });
});

describe("the lines at the open edges", () => {
  const edge = (side: string) => getComputedStyle(document.querySelector<HTMLElement>(`[data-grid-pin-shadow="${side}"]`)!).getPropertyValue("--grid-shadow-color");

  it("never fade where blank cells go on", async () => {
    await mount();
    expect(["start", "end", "top", "bottom"].map(edge)).toEqual(Array.from({ length: 4 }, () => "transparent"));
  });

  it("fade as before on an axis without blank cells", async () => {
    await mount({ provider: { spareRow: false }, rows: 40 });
    expect([edge("end"), edge("bottom")]).toEqual(["transparent", getComputedStyle(grid()).getPropertyValue("--color-background")]);
  });
});

describe("the cost of the blank area", () => {
  it("a cursor move inside it renders its own data row only, and a scroll renders none", async () => {
    const tracker = trackRenders();
    await mount({ rows: 5000 });
    await userEvent.click(cellOf(2, 1)!);
    await userEvent.keyboard("{ArrowRight}");
    await focused(2, 2);
    await frames();
    tracker.reset();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowLeft}");
    await focused(2, 3);
    expect(tracker.count("DataGridRow")).toBeLessThanOrEqual(3);
    grid().scrollTop = grid().scrollHeight;
    await frames();
    await vi.waitFor(() => expect(document.querySelector("[data-grid-blank-rows]")).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 300));
    tracker.reset();
    for (let step = 1; step <= 5; step++) {
      grid().scrollTop += 40;
      await frames();
    }
    expect(tracker.count("DataGridRow")).toBe(0);
  });

  it("holds no cell per blank row or column", async () => {
    await mount({ rows: 3 });
    expect(document.querySelectorAll('[role="gridcell"]')).toHaveLength(6);
  });
});

describe("a right click on the blank area", () => {
  it.each(["[data-grid-blank-rows]", "[data-grid-blank-columns]", "[data-grid-blank-column-header]"])("on %s opens no grid menu", async (selector) => {
    await mount({ menu: true, provider: { enableRowDelete: true } });
    const target = document.querySelector<HTMLElement>(selector)!;
    const box = rect(target);
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.left + 20, clientY: box.top + 10 }));
    await frames();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

it("a grid without the props has no element of the blank area and no other row count", async () => {
  await render(<DataGridProvider<Row> defaultData={[{ id: "1", a: "x" }]} columns={[col("a")]}><DataGridRoot aria-label="Plain"><DataGridHeader /><DataGridBody /></DataGridRoot></DataGridProvider>);
  await vi.waitFor(() => expect(cellOf(0, 0)).toBeTruthy());
  expect([document.querySelectorAll("[class*=blank], [data-grid-blank-rows], [data-grid-blank-columns], [data-grid-blank-column-header]").length, grid().getAttribute("aria-rowcount"), grid().getAttribute("aria-colcount")]).toEqual([0, "2", "1"]);
});

describe("a pinned row over the blank area", () => {
  function Pinned({ blank }: { blank: boolean }) {
    const { plugin } = useDataGridPinnedRows({ bottomRows: [{ id: "sum", a: "Sum" }] });
    const data = Array.from({ length: 40 }, (_, i): Row => ({ id: `r${i}`, a: `a${i}` }));
    return (
      <DataGridProvider<Row> defaultData={data} columns={[col("a"), col("b")]} rowMarkers="number" plugins={[plugin]} createRow={() => ({ id: "new" })} columnActions={{ insert: () => {} }} {...(blank ? { spareRow: "grow", spareColumn: "grow" } : {})}>
        <DataGridRoot aria-label="Pinned" className="h-75 w-[600px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  it.each([true, false])("lets no row number and no blank cell show through (blank area: %s)", async (blank) => {
    await render(<Pinned blank={blank} />);
    const band = await vi.waitFor(() => document.querySelector('[data-grid-pinned-row-band="bottom"]') ?? Promise.reject(new Error("no band")));
    const box = rect(band);
    const root = rect(grid());
    const opaque = (x: number) => {
      const hit = document.elementsFromPoint(x, box.top + box.height / 2);
      const cover = hit.findIndex((element) => element.closest("[data-grid-band-backdrop], [data-grid-pinned-row-band]"));
      const below = hit.findIndex((element) => element.closest("[data-grid-marker-cell], [data-grid-blank-columns], [data-grid-blank-rows]"));
      return cover !== -1 && (below === -1 || cover < below);
    };
    expect(opaque(root.left + 10)).toBe(true);
    if (blank) expect(opaque(box.right + 40)).toBe(true);
    const columnLines = (selector: string) => Array.from(document.querySelectorAll(`${selector} > .inset-y-0`), (line) => Math.round(rect(line).right));
    expect(columnLines('[data-grid-band-backdrop="columns"]')).toEqual(columnLines("[data-grid-blank-columns]"));
    for (const backdrop of document.querySelectorAll("[data-grid-band-backdrop]")) expect(getComputedStyle(backdrop).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});
