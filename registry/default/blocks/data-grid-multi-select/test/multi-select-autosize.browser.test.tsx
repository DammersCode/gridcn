import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type ColumnDef, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { multiSelectCellType } from "../multi-select-cell-type";
import type { MultiSelectOptions, MultiSelectValue } from "../multi-select-model";
import "@/app/global.css";

type Row = { id: string; tags: MultiSelectValue; status: string };

const labels = ["Accessibility", "Backend", "Documentation", "Performance", "Security"];
const colored = [{ value: "wait", label: "Waiting for review", color: "var(--chart-1)" }];

async function autosized(rows: readonly Row[], options: MultiSelectOptions, columnId = "tags") {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  const columns = [
    { id: "tags", header: "T", accessorKey: "tags", type: "multiSelect", options, width: 90 },
    { id: "status", header: "S", accessorKey: "status", type: "select", options: { choices: colored }, width: 60 },
  ] as unknown as readonly ColumnDef<Row, unknown>[];
  const screen = await render(
    <div style={{ width: 1400, height: 300 }}>
      <DataGrid ref={apiRef} defaultData={rows} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
    </div>,
  );
  await frames();
  const widths = apiRef.current!.store.getState().actions.autosizeColumns({ columnIds: [columnId] });
  await expect.poll(() => Math.round(cell(columnId).getBoundingClientRect().width)).toBe(Math.round(widths[columnId]!));
  await frames();
  return { width: widths[columnId]!, unmount: () => screen.unmount() };
}

const frames = async () => {
  for (let frame = 0; frame < 4; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
};
const cell = (columnId: string, row = 0) => document.querySelectorAll<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)[row]!;
const chips = (columnId: string, row = 0) => [...cell(columnId, row).querySelectorAll<HTMLElement>('[data-slot="choice-chip"]')];
const more = (row = 0) => cell("tags", row).querySelector('[data-slot="chip-overflow"]')?.textContent ?? null;
const truncated = (chip: HTMLElement) => chip.querySelector("bdi")!.scrollWidth > chip.querySelector("bdi")!.clientWidth;
/** The free width of the cell after its content: autosize must be wide enough, and not wastefully wide. */
const slack = (columnId: string, row = 0) => {
  const items = [...chips(columnId, row), ...cell(columnId, row).querySelectorAll<HTMLElement>('[data-slot="chip-overflow"]')];
  return cell(columnId, row).getBoundingClientRect().right - Math.max(...items.map((el) => el.getBoundingClientRect().right));
};

describe("autosize of a chip column", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--radius");
    document.documentElement.style.removeProperty("font-size");
  });

  it.each([
    ["the default theme", "", ""],
    ["a round theme with a larger base font", "1rem", "20px"],
  ])("shows every chip whole without +N, in %s", async (_name, radius, fontSize) => {
    if (radius) document.documentElement.style.setProperty("--radius", radius);
    if (fontSize) document.documentElement.style.fontSize = fontSize;
    await autosized([{ id: "r1", tags: labels, status: "wait" }], { choices: labels });
    expect(chips("tags")).toHaveLength(labels.length);
    expect(more()).toBeNull();
    expect(chips("tags").map(truncated)).toEqual(labels.map(() => false));
    expect(slack("tags")).toBeGreaterThanOrEqual(0);
    expect(slack("tags")).toBeLessThan(40);
  });

  it("fits maxChips whole chips and the +N beside them", async () => {
    await autosized([{ id: "r1", tags: labels, status: "wait" }], { choices: labels, maxChips: 2 });
    expect(chips("tags")).toHaveLength(2);
    expect(chips("tags").map(truncated)).toEqual([false, false]);
    expect(more()).toBe("+3");
    expect(slack("tags")).toBeGreaterThanOrEqual(0);
  });

  it("measures a sampled row outside the window while every mounted tags cell is empty", async () => {
    const rows: Row[] = Array.from({ length: 200 }, (_, i) => ({ id: String(i), tags: i === 199 ? labels : [], status: "" }));
    const outside = await autosized(rows, { choices: labels });
    await outside.unmount();
    const mounted = await autosized([{ id: "r1", tags: labels, status: "" }], { choices: labels });
    expect(Math.abs(outside.width - mounted.width)).toBeLessThanOrEqual(1);
  });

  it("fits the chip of a select choice with a colour", async () => {
    await autosized([{ id: "r1", tags: [], status: "wait" }], { choices: labels }, "status");
    expect(chips("status")).toHaveLength(1);
    expect(truncated(chips("status")[0]!)).toBe(false);
    expect(slack("status")).toBeGreaterThanOrEqual(0);
  });
});
