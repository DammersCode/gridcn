import { page } from "vitest/browser";
import { beforeAll, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridToolbar, DataGridFilterMenu } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { mousePointerId } from "@/registry/default/blocks/data-grid/test/engine.test-helper";
import { dropLineLook, dropLines, tokenValue } from "@/registry/default/blocks/data-grid/test/drop-line.test-helper";
import { DataGridSortList } from "./data-grid-sort-list";
import "@/app/global.css";

type Row = { id: string; name: string; age: number };

const rows: Row[] = [
  { id: "r0", name: "Carol", age: 25 },
  { id: "r1", name: "Alice", age: 40 },
  { id: "r2", name: "Bob", age: 30 },
];
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100 },
  { id: "id", header: "Id", accessorKey: "id", type: "text", width: 80 },
] as const);

let pointerId = 1;
beforeAll(async () => {
  pointerId = await mousePointerId();
  await Promise.all([import("./sortable"), import("@/registry/default/blocks/data-grid-toolbar/sortable")]);
}, 60_000);

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const center = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const pointer = (type: string, x: number, y: number, target: EventTarget = document, id = pointerId) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: id, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y }));

/** Presses `from`, moves the pointer to 4 px below the center of `to`, reads the look of the one line, and releases. */
async function lookWhileDragging(from: Element, to: Element, id?: number) {
  const start = center(from);
  const end = center(to);
  pointer("pointerdown", start.x, start.y, from, id);
  for (let i = 1; i <= 6; i++) {
    pointer("pointermove", start.x, start.y + ((end.y + 4 - start.y) * i) / 6, document, id);
    await frame();
  }
  await expect.poll(() => dropLines().length).toBe(1);
  const look = dropLineLook();
  pointer("pointerup", start.x, end.y + 4, document, id);
  await expect.poll(() => dropLines().length).toBe(0);
  return look;
}

describe("drop line look", { timeout: 60_000 }, () => {
  it("is one look on the sort list, the filter menu, the header, and the rows: a square 2px primary line with a 1px background ring", async () => {
    const sortGrid = await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} defaultSortState={[{ columnId: "name", direction: "asc" }, { columnId: "age", direction: "asc" }]}>
        <DataGridToolbar>
          <DataGridSortList />
          <DataGridFilterMenu />
        </DataGridToolbar>
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    const sortRows = () => [...document.querySelectorAll("[data-grid-sort-row]:not([data-dnd-placeholder])")];
    const sortGrip = () => sortRows()[0]!.querySelector('[aria-label="Reorder sort"]')!;
    await expect.poll(() => sortGrip().hasAttribute("aria-roledescription"), { timeout: 30_000 }).toBe(true);
    const sortList = await lookWhileDragging(sortGrip(), sortRows()[1]!);
    await sortGrid.unmount();

    const filterGrid = await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridToolbar>
          <DataGridFilterMenu />
        </DataGridToolbar>
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByRole("button", { name: "Add filter" }).click();
    await page.getByRole("button", { name: "Add filter" }).click();
    const filterRows = () => [...document.querySelectorAll("[data-grid-filter-row]:not([data-dnd-placeholder])")];
    await expect.poll(() => filterRows().length).toBe(2);
    const filterGrip = () => filterRows()[0]!.querySelector("[aria-label='Reorder filter']")!;
    await expect.poll(() => filterGrip().hasAttribute("aria-roledescription"), { timeout: 30_000 }).toBe(true);
    const filterMenu = await lookWhileDragging(filterGrip(), filterRows()[1]!);
    await filterGrid.unmount();

    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} rowMarkers="reorder">
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headers = [...document.querySelectorAll('[role="columnheader"][data-column-id]')];
    const headerLine = await (async () => {
      const start = headers[0]!.getBoundingClientRect();
      const end = headers[1]!.getBoundingClientRect();
      pointer("pointerdown", start.left + 2, start.top + start.height / 2, headers[0], 1);
      pointer("pointermove", end.right - 5, end.top + end.height / 2, document, 1);
      await expect.poll(() => dropLines().length).toBe(1);
      const look = dropLineLook();
      pointer("pointerup", end.right - 5, end.top + end.height / 2, document, 1);
      await expect.poll(() => dropLines().length).toBe(0);
      return look;
    })();
    const handle = (row: number) => document.querySelector(`[data-grid-row-index="${row}"] [data-grid-reorder-handle]`)!;
    const bodyRows = await lookWhileDragging(handle(0), document.querySelector('[data-grid-row-index="2"]')!, 1);

    expect(sortList.thickness).toBe(2);
    expect(sortList.color).toBe(tokenValue("bg-primary", "backgroundColor"));
    expect(sortList.ring).toContain(tokenValue("bg-background", "backgroundColor"));
    expect(sortList.ring).toContain("0px 0px 0px 1px");
    expect(sortList.radius).toBe("0px");
    expect(sortList.animation).toBe("none");
    expect({ filterMenu, headerLine, bodyRows }).toEqual({ filterMenu: sortList, headerLine: sortList, bodyRows: sortList });
  });
});
