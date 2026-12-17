import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, type DataGridColumnActions, type HeaderEndRenderer } from "@/registry/default/blocks/data-grid/data-grid";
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

async function mount({ flex = false, width = 40, insert }: { flex?: boolean; width?: number; insert?: DataGridColumnActions<Row>["insert"] }) {
  const columns = [
    { id: "name", header: "Name", accessorKey: "name" as const, width: 140, ...(flex && { flex: 1 }) },
    { id: "city", header: "City", accessorKey: "city" as const, width: 140 },
  ];
  await render(
    <StrictMode>
      <input aria-label="before" />
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} columnActions={insert ? { insert } : undefined}>
        <DataGridRoot className="h-60 w-125" aria-label="Header end" renderHeaderEnd={renderHeaderEnd} headerEndWidth={width}>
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
