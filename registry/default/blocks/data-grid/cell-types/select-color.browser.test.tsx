import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DEFAULT_ALLOW, expectNoPaintMismatch, type PaintState } from "../test/paint-parity.test-helper";
import "@/app/global.css";

type Row = { id: string; name: string; status: string };

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", width: 120 },
  {
    id: "status",
    header: "Status",
    accessorKey: "status",
    type: "select",
    width: 140,
    options: { choices: [{ value: "open", label: "Open", color: "var(--chart-1)" }, { value: "done", label: "Done", color: "var(--chart-2)" }, "Later"] },
  },
] as const);

const data: Row[] = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, name: `n${i}`, status: i % 3 === 0 ? "open" : i % 3 === 1 ? "done" : "Later" }));

const q = <T extends HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const cellAt = (row: number, columnId: string) => q('[role="row"][data-grid-row-index]')[row]!.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!;
const radiusOf = (element: Element) => parseFloat(getComputedStyle(element).borderTopLeftRadius);

async function mount() {
  await render(
    <div style={{ width: 480 }}>
      <DataGrid data={data} columns={columns} getRowId={(r) => r.id} className="h-[320px]" rowMarkers="checkbox" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
}

describe("select choice colours in the browser", () => {
  afterEach(() => document.documentElement.style.removeProperty("--radius"));

  it("a chip cell paints nothing that differs from the row and selection layers", async () => {
    await mount();
    expect(cellAt(0, "status").querySelector('[data-slot="choice-chip"]')?.textContent).toBe("Open");
    const checkbox = (row: number) => q(gridAttrSelector("markerCell"))[row + 1]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    const states: PaintState[] = [
      { name: "default", apply: () => {} },
      { name: "hovered row", apply: () => userEvent.hover(cellAt(1, "status")) },
      { name: "active chip cell", apply: () => userEvent.click(cellAt(0, "status")) },
      {
        name: "range over chip cells",
        apply: async () => {
          await userEvent.keyboard("{Shift>}");
          await userEvent.click(cellAt(3, "status"));
          await userEvent.keyboard("{/Shift}");
        },
      },
      { name: "checked row", apply: () => userEvent.click(checkbox(4)) },
      { name: "hovered checked row", apply: () => userEvent.hover(cellAt(4, "status")) },
    ];
    // A selected marker paints the selection tint itself: the overlay does not reach the marker column.
    await expectNoPaintMismatch(document.querySelector<HTMLElement>('[role="grid"]')!, states, { allow: `${DEFAULT_ALLOW}, [data-grid-marker-cell][data-row-selected]` });
  });

  it("the chip follows --radius 0 and 1rem", async () => {
    document.documentElement.style.setProperty("--radius", "0");
    await mount();
    const chip = () => cellAt(0, "status").querySelector('[data-slot="choice-chip"]')!;
    expect(radiusOf(chip())).toBe(0);
    document.documentElement.style.setProperty("--radius", "1rem");
    await expect.poll(() => radiusOf(chip())).toBeGreaterThan(0);
  });

  it("a chip follows a text alignment class of the column", async () => {
    const endColumns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, cellClassName: "text-end", options: { choices: [{ value: "open", label: "Open", color: "var(--chart-1)" }] } }] as const);
    await render(<DataGrid data={data.slice(0, 1)} columns={endColumns} getRowId={(r) => r.id} className="h-[200px] w-[400px]" />);
    const cell = await vi.waitFor(() => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="status"]')!);
    const chip = cell.querySelector('[data-slot="choice-chip"]')!;
    const padding = parseFloat(getComputedStyle(cell).paddingRight);
    expect(cell.getBoundingClientRect().right - padding - chip.getBoundingClientRect().right).toBeLessThan(2);
  });

  it("the editor shows a dot before a colored choice and none before a plain one", async () => {
    await mount();
    await userEvent.dblClick(cellAt(0, "status"));
    await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
    const dotOf = (name: string) => q('[role="option"]').find((option) => option.textContent === name)!.querySelector<HTMLElement>("[aria-hidden]:not(svg)");
    expect(dotOf("Done")?.style.getPropertyValue("--choice-color")).toBe("var(--chart-2)");
    expect(getComputedStyle(dotOf("Done")!).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(dotOf("Later")).toBeNull();
  });

  it("puts the editor's dot on the right of its label in a right-to-left page", async () => {
    document.documentElement.dir = "rtl";
    try {
      await mount();
      await userEvent.dblClick(cellAt(0, "status"));
      await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
      const done = q('[role="option"]').find((option) => option.textContent === "Done")!;
      const dot = done.querySelector<HTMLElement>("[aria-hidden]:not(svg)")!.getBoundingClientRect();
      const text = document.createTreeWalker(done, NodeFilter.SHOW_TEXT).nextNode()!;
      const label = document.createRange();
      label.selectNodeContents(text);
      expect(text.textContent).toBe("Done");
      expect(dot.left).toBeGreaterThanOrEqual(label.getBoundingClientRect().right - 1);
      await userEvent.keyboard("{Escape}");
    } finally {
      document.documentElement.dir = "";
    }
  });
});
