import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type DeepPartialLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { buildDefaultLabels } from "@/registry/default/blocks/data-grid/label-defaults";
import { DataGridColumnsMenu, DataGridFilterMenu, DataGridSearch, DataGridToolbar } from "./data-grid-toolbar";
import { DataGridImportButton, DataGridImportDialog, DataGridExportButton } from "../data-grid-io/data-grid-io";
import { DataGridSortList } from "../data-grid-sort-list/data-grid-sort-list";
import { DataGridKeybindingsDialog } from "../data-grid-keybindings/keybindings-dialog";
import "@/app/global.css";

type Row = { id: string; name: string };
const NO_ROWS: Row[] = [];
const NO_AGES: { id: string; age: number }[] = [];
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 }] as const);

// guard: every word 150 percent as long, so a fixed width or a clipped label shows up
const grow = (text: string): string => text.replace(/\S+/g, (word) => word + "x".repeat(Math.ceil(word.length / 2)));
function expand(value: unknown): unknown {
  if (typeof value === "string") return grow(value);
  if (typeof value === "function") return (...args: unknown[]) => expand((value as (...a: unknown[]) => unknown)(...args));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expand(entry)]));
  return value;
}
const longLabels = expand(buildDefaultLabels("en-US")) as DeepPartialLabels;

/** The visible elements whose own text is cut: wider content than box, with overflow hidden; sr-only text is 1px wide by design. */
function clipped(root: Element): string[] {
  return [...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => {
      const style = getComputedStyle(el);
      return el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 1 && (style.overflowX === "hidden" || style.textOverflow === "ellipsis") && el.textContent?.trim();
    })
    .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute("data-slot") ?? el.getAttribute("aria-label") ?? ""}] "${el.textContent?.trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
}

describe("150 percent text (guard)", () => {
  it("toolbar and keybindings dialog do not clip a label", async () => {
    await render(
      <div style={{ width: 900 }}>
        <DataGridProvider data={[{ id: "a", name: "A" }]} columns={columns} getRowId={(r) => r.id} labels={longLabels}>
          <DataGridToolbar>
            <DataGridSearch />
            <DataGridFilterMenu />
            <DataGridColumnsMenu />
            <DataGridImportButton createRow={(): Row => ({ id: "x", name: "" })} />
            <DataGridExportButton />
          </DataGridToolbar>
          <DataGridKeybindingsDialog defaultOpen />
          <DataGridRoot className="h-[200px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain(grow("Keyboard shortcuts"));
    const cutPlaceholders = [...document.querySelectorAll<HTMLInputElement>("input[placeholder]")].filter((input) => {
      const probe = Object.assign(document.createElement("span"), { textContent: input.placeholder });
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:" + getComputedStyle(input).font;
      document.body.append(probe);
      const cut = probe.offsetWidth > input.clientWidth;
      probe.remove();
      return cut;
    });
    expect(cutPlaceholders.map((input) => input.placeholder)).toEqual([]);
    expect(clipped(document.body)).toEqual([]);
  });

  it("the Where and And cells of the filter rows have one width", async () => {
    await page.viewport(1280, 800); // a narrow viewport caps the popup width
    const filters = ["a", "b", "c"].map((value) => ({ columnId: "name", operator: "contains", value }));
    await render(
      <DataGridProvider data={NO_ROWS} columns={columns} getRowId={(r) => r.id} labels={longLabels} defaultFilterState={filters}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: grow("Filters") }));
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(3);
    const cells = [...document.querySelectorAll("[data-grid-filter-connector]")];
    const widths = cells.map((cell) => Math.round(cell.getBoundingClientRect().width));
    expect(widths).toHaveLength(3);
    expect(new Set(widths).size).toBe(1);
    expect(Math.round(cells[1]!.querySelector("[role=combobox]")!.getBoundingClientRect().width)).toBe(widths[0]);
    expect(cells.map((cell) => cell.scrollWidth <= cell.clientWidth)).toEqual([true, true, true]);
    expect(clipped(document.querySelector("[role=dialog]")!)).toEqual([]);
    const textStart = (cell: Element) => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      range.selectNodeContents(walker.nextNode()!);
      return Math.round(range.getBoundingClientRect().left - cell.getBoundingClientRect().left);
    };
    expect(new Set(cells.map(textStart)).size).toBe(1);
    await page.viewport(414, 896);
  });

  it("the filter menu with two filters does not clip its connector", async () => {
    const filters = [
      { columnId: "name", operator: "contains", value: "a" },
      { columnId: "name", operator: "contains", value: "b" },
    ];
    await render(
      <DataGridProvider data={NO_ROWS} columns={columns} getRowId={(r) => r.id} labels={longLabels} defaultFilterState={filters}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: grow("Filters") }));
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(2);
    // the field and operator segments truncate by design in a narrow popover
    const connector = page.getByRole("combobox", { name: grow("Connector of filter 2") });
    expect(clipped(connector.element())).toEqual([]);
  });

  it("the import dialog does not clip the delimiter of a semicolon file", async () => {
    await render(
      <DataGridProvider data={NO_ROWS} columns={columns} getRowId={(r) => r.id} labels={longLabels}>
        <DataGridImportDialog open onOpenChange={() => {}} createRow={(): Row => ({ id: "x", name: "" })} file={SEMICOLON_FILE} />
      </DataGridProvider>,
    );
    await expect.poll(() => document.querySelector("[role=dialog]")?.textContent).toContain(grow("Semicolon (;)"));
    expect(clipped(document.querySelector("[role=dialog]")!)).toEqual([]);
  });

  it("the sort list does not clip a direction", async () => {
    await page.viewport(1280, 800);
    await render(
      <DataGridProvider data={NO_ROWS} columns={columns} getRowId={(r) => r.id} labels={longLabels} defaultSortState={[{ columnId: "name", direction: "desc" }]}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: grow(buildDefaultLabels("en-US").sort.sortAriaLabel) }));
    await expect.poll(() => document.querySelector("[data-grid-sort-row]")?.textContent).toContain(grow("Descending"));
    expect(clipped(document.querySelector("[data-grid-sort-list]")!)).toEqual([]);
    await page.viewport(414, 896);
  });

  for (const width of [1024, 1280]) {
    it(`the filter menu does not clip a long operator at ${width} px`, async () => {
      await page.viewport(width, 800);
      const numbers = defineColumns<{ id: string; age: number }>()([{ id: "age", header: "Age", accessorKey: "age", type: "number" }] as const);
      await render(
        <DataGridProvider data={NO_AGES} columns={numbers} getRowId={(r) => r.id} labels={longLabels} defaultFilterState={[{ columnId: "age", operator: "gte", value: "1" }]}>
          <DataGridFilterMenu />
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: grow("Filters") }));
      await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(1);
      expect(clipped(document.querySelector("[role=dialog]")!)).toEqual([]);
      await page.viewport(414, 896);
    });
  }
});

const SEMICOLON_FILE = new File(["Name;Role\nAda;Admin"], "people.csv", { type: "text/csv" });
