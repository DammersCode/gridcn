import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/data-grid-lookup";
import { multiSelectCellType } from "@/registry/default/blocks/data-grid-multi-select/data-grid-multi-select";
import "@/app/global.css";

type Row = { id: string };
const CELL_TYPES = { dateTime: dateTimeCellType, lookup: lookupCellType, multiSelect: multiSelectCellType };
const choices = ["Admin", "User"];
const EDITORS = [
  { type: "text", value: "Ada" },
  // popup: the editor takes the focus out of the grid
  { type: "number", value: 7 },
  { type: "url", value: "https://example.com" },
  { type: "longText", value: "Ada", popup: true },
  { type: "select", popup: true, value: "Admin", options: { choices } },
  { type: "date", popup: true, value: "2026-01-02" },
  { type: "dateTime", popup: true, value: "2026-01-02T10:00:00Z", options: { timeZone: "Europe/Berlin" } },
  { type: "multiSelect", popup: true, value: ["Admin"], options: { choices } },
  { type: "lookup", popup: true, value: { id: "1", label: "Ada" }, options: { fetchOptions: async () => [{ id: "1", label: "Ada" }] } },
];

const shownEdges = (grid: Element) =>
  [...grid.querySelectorAll<HTMLElement>("[data-grid-pin-shadow]")].filter((layer) => getComputedStyle(layer).visibility === "visible" && getComputedStyle(layer).opacity === "1").map((layer) => layer.dataset["gridPinShadow"]);

const ALL = ["start", "end", "top", "bottom"];

describe("grid edge fades while a cell is edited", () => {
  it.each(EDITORS)("do not change in the $type editor", async ({ type, value, options, popup }) => {
    // The column types are a union the table above cannot express without one literal grid per type.
    const columns = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, header: `C${i}`, accessorKey: `c${i}`, type, options, width: 140 })) as unknown as ColumnDef<Row>[];
    const data = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, ...Object.fromEntries(columns.map((column) => [column.id, value])) }));
    await render(<DataGrid aria-label="Editors" data={data} onDataChange={() => {}} columns={columns} cellTypes={CELL_TYPES} getRowId={(row) => row.id} className="h-[320px] w-[420px]" />);
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    grid.scrollLeft = 100;
    grid.scrollTop = 400;
    await expect.poll(() => shownEdges(grid)).toEqual(ALL);

    const box = grid.getBoundingClientRect();
    const cell = () => document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)!.closest<HTMLElement>('[role="gridcell"]')!;
    await userEvent.click(cell());
    await expect.poll(() => grid.contains(document.activeElement)).toBe(true);
    expect(shownEdges(grid)).toEqual(ALL);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => grid.querySelector("[data-editing]")).not.toBeNull();
    if (popup) await expect.poll(() => grid.contains(document.activeElement)).toBe(false);
    expect(shownEdges(grid)).toEqual(ALL);

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => grid.querySelector("[data-editing]")).toBeNull();
  });
});
