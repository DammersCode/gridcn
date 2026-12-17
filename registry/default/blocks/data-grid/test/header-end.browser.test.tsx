import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode } from "react";
import { DataGrid, DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, type DataGridColumnActions, type HeaderEndRenderer } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; city: string };
const rows: Row[] = [
  { id: "a", name: "Ada", city: "Oslo" },
  { id: "b", name: "Bo", city: "Rome" },
];

const renderHeaderEnd: HeaderEndRenderer = ({ addColumn, label }) =>
  addColumn ? (
    <button type="button" aria-label={label} onClick={addColumn}>
      +
    </button>
  ) : null;

type MountOptions = { empty?: boolean; rtl?: boolean; flex?: boolean; readOnly?: boolean; pinEnd?: boolean; nameWidth?: number; width?: number | undefined; spare?: boolean; insert?: DataGridColumnActions<Row>["insert"] };

async function mount({ empty = false, rtl = false, flex = false, readOnly = false, pinEnd = false, nameWidth = 140, spare = false, insert, ...rest }: MountOptions) {
  const width = "width" in rest ? rest.width : 40;
  const columns = [
    { id: "name", header: "Name", accessorKey: "name" as const, width: nameWidth, ...(flex && { flex: 1 }) },
    { id: "city", header: "City", accessorKey: "city" as const, width: 140, ...(pinEnd && { pin: "end" as const }) },
  ];
  await render(
    <StrictMode>
      <input aria-label="before" />
      <DataGridProvider data={empty ? [] : rows} columns={columns} getRowId={(r) => r.id} columnActions={insert ? { insert } : undefined} readOnly={readOnly} spareRow={spare} createRow={() => ({ id: "new", name: "", city: "" })}>
        <DataGridRoot direction={rtl ? "rtl" : "ltr"} className="h-60 w-100" aria-label="Header end" renderHeaderEnd={renderHeaderEnd} headerEndWidth={width}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </StrictMode>,
  );
  await vi.waitFor(() => expect(document.querySelector("[data-grid-header-end]")).toBeTruthy());
}

const slot = () => document.querySelector<HTMLElement>("[data-grid-header-end]")!;
const headerOf = (id: string) => document.querySelector<HTMLElement>(`[role="columnheader"][data-column-id="${id}"]`)!;

describe("renderHeaderEnd", () => {
  it("draws a track of headerEndWidth after the last column, and the body has no cell in it", async () => {
    await mount({ insert: vi.fn() });
    const box = slot().getBoundingClientRect();
    expect(Math.abs(box.left - headerOf("city").getBoundingClientRect().right)).toBeLessThan(1.5);
    expect(box.width).toBeCloseTo(40, 0);
    const firstRow = document.querySelector('[data-grid-rows-canvas] [role="row"]')!;
    expect(firstRow.querySelectorAll('[role="gridcell"][aria-colindex]')).toHaveLength(2);
    expect(document.querySelector('[role="grid"]')!.getAttribute("aria-colcount")).toBe("2");
  });

  it("draws the end edge of the track down the rendered rows, and none without a track", async () => {
    await mount({ insert: vi.fn() });
    const line = document.querySelector<HTMLElement>("[data-grid-rows-canvas] [data-grid-end-track-line]")!.getBoundingClientRect();
    const rowsOf = [...document.querySelectorAll<HTMLElement>('[data-grid-rows-canvas] [role="row"]')].map((row) => row.getBoundingClientRect());
    expect(Math.abs(line.right - slot().getBoundingClientRect().right)).toBeLessThan(1.5);
    expect(Math.abs(line.top - rowsOf[0]!.top)).toBeLessThan(0.5);
    expect(Math.abs(line.bottom - rowsOf.at(-1)!.bottom)).toBeLessThan(0.5);
    expect(getComputedStyle(document.querySelector("[data-grid-end-track-line]")!).borderInlineEndWidth).toBe("1px");
    await render(
      <DataGridProvider data={rows} columns={[{ id: "name", header: "Name", accessorKey: "name" as const }]} getRowId={(r) => r.id}>
        <DataGridRoot className="h-60 w-100" aria-label="No end">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const plain = document.querySelector('[role="grid"][aria-label="No end"]')!;
    await vi.waitFor(() => expect(plain.querySelector('[role="gridcell"]')).toBeTruthy());
    expect(plain.querySelector("[data-grid-end-track-line]")).toBeNull();
  });

  it("closes the corner of the spare row under the track", async () => {
    await mount({ spare: true, insert: vi.fn() });
    const corner = document.querySelector<HTMLElement>("[data-spare-row] [data-grid-spare-end-cell]")!;
    const box = corner.getBoundingClientRect();
    const spare = document.querySelector<HTMLElement>("[data-spare-row]")!.getBoundingClientRect();
    expect(Math.abs(box.left - slot().getBoundingClientRect().left)).toBeLessThan(1.5);
    expect(Math.abs(box.right - slot().getBoundingClientRect().right)).toBeLessThan(1.5);
    expect(Math.abs(box.bottom - spare.bottom)).toBeLessThan(0.5);
    const style = getComputedStyle(corner);
    expect([style.borderInlineEndWidth, style.borderBottomWidth]).toEqual(["1px", "1px"]);
  });

  it("is 36 px wide without headerEndWidth", async () => {
    await mount({ width: undefined });
    expect(slot().getBoundingClientRect().width).toBeCloseTo(36, 0);
  });

  it.each([
    ["without overflow", 140],
    ["at the end of a horizontal scroll", 600],
  ])("stays after a column pinned to the end, %s", async (_name, nameWidth) => {
    await mount({ pinEnd: true, nameWidth, insert: vi.fn() });
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    scroller.scrollLeft = scroller.scrollWidth;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(scroller.scrollLeft > 0).toBe(nameWidth === 600);
    const box = slot().getBoundingClientRect();
    const city = headerOf("city").getBoundingClientRect();
    expect(Math.abs(box.left - city.right)).toBeLessThan(1.5);
    expect(slot().contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))).toBe(true);
  });

  it("calls columnActions.insert after the last column, and Shift+Tab from the first cell reaches the button", async () => {
    const insert = vi.fn();
    await mount({ insert });
    await userEvent.click(document.querySelector<HTMLElement>('[data-grid-rows-canvas] [role="gridcell"][aria-colindex="1"]')!);
    await userEvent.tab({ shift: true });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add column");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0]![0]).toMatchObject({ anchorColumnId: "city", side: "right" });
  });

  it("keeps the columns in place when headerEndWidth is not a number", async () => {
    await mount({ width: Number.NaN });
    expect(headerOf("city").getBoundingClientRect().width).toBeCloseTo(140, 0);
    expect(slot().getBoundingClientRect().width).toBeLessThan(2);
  });

  it("keeps a tab stop on an empty read-only grid whose slot shows nothing", async () => {
    await mount({ empty: true, readOnly: true, insert: vi.fn() });
    await userEvent.click(document.querySelector<HTMLElement>('[aria-label="before"]')!);
    await userEvent.tab();
    expect(document.activeElement).toBe(document.querySelector('[role="grid"]'));
  });

  it.each([
    ["without overflow", 140],
    ["at the end of a horizontal scroll", 600],
  ])("sits left of a column pinned to the end in RTL, %s", async (_name, nameWidth) => {
    await mount({ rtl: true, pinEnd: true, nameWidth, insert: vi.fn() });
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    scroller.scrollLeft = -scroller.scrollWidth;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(scroller.scrollLeft < 0).toBe(nameWidth === 600);
    expect(Math.abs(slot().getBoundingClientRect().right - headerOf("city").getBoundingClientRect().left)).toBeLessThan(1.5);
  });

  it("adds one column on a tap", async () => {
    const insert = vi.fn();
    await mount({ insert });
    const button = slot().querySelector("button")!;
    for (const type of ["pointerdown", "pointerup"]) button.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0 }));
    button.click();
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("passes no addColumn while the grid is read-only", async () => {
    await mount({ insert: vi.fn(), readOnly: true });
    expect(slot().querySelector("button")).toBeNull();
  });

  it("inserts after the last column of columns when the last shown one is pinned to the end", async () => {
    const insert = vi.fn();
    await mount({ insert, pinEnd: true });
    await userEvent.click(slot().querySelector("button")!);
    expect(insert.mock.calls[0]![0]).toMatchObject({ index: 2, anchorColumnId: null });
  });

  it("passes no addColumn without columnActions.insert", async () => {
    await mount({});
    expect(slot().querySelector("button")).toBeNull();
  });

  it("leaves its width out of the flex share, so the track fits without a horizontal scroll", async () => {
    await mount({ flex: true, insert: vi.fn() });
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    await vi.waitFor(() => expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth + 1));
    expect(slot().getBoundingClientRect().right).toBeLessThanOrEqual(scroller.getBoundingClientRect().left + scroller.clientWidth + 1);
  });
});

describe("the header menu trigger", () => {
  const opacityOf = (id: string) => {
    const trigger = document.querySelector<HTMLElement>(`[role="columnheader"][data-column-id="${id}"] [data-grid-header-menu-trigger]`)!;
    trigger.style.transition = "none";
    return getComputedStyle(trigger).opacity;
  };
  const mountMenu = async (alwaysShowHeaderMenu?: boolean) => {
    await render(
      <DataGrid data={[{ id: "a", name: "Ada" }]} columns={[{ id: "name", header: "Name", accessorKey: "name" }]} getRowId={(r) => r.id} renderHeaderMenu={({ trigger }) => trigger} {...(alwaysShowHeaderMenu !== undefined && { alwaysShowHeaderMenu })} />,
    );
    await vi.waitFor(() => expect(document.querySelector("[data-grid-header-menu-trigger]")).toBeTruthy());
  };

  it("hides until a hover by default", async () => {
    await mountMenu();
    expect(opacityOf("name")).toBe("0");
  });

  it("stays visible with alwaysShowHeaderMenu", async () => {
    await mountMenu(true);
    expect(opacityOf("name")).toBe("1");
  });
});
