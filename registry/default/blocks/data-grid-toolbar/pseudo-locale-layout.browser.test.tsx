import axe from "axe-core";
import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, useDataGridActions, type DataGridActions, type DeepPartialLabels, type FilterNode, type FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { buildDefaultLabels } from "@/registry/default/blocks/data-grid/label-defaults";
import { DataGridColumnsMenu, DataGridFilterMenu, DataGridSearch, DataGridToolbar } from "./data-grid-toolbar";
import { DataGridImportButton, DataGridImportDialog, DataGridExportButton } from "../data-grid-io/data-grid-io";
import { DataGridSortList } from "../data-grid-sort-list/data-grid-sort-list";
import { DataGridKeybindingsDialog } from "../data-grid-keybindings/keybindings-dialog";
import { DataGridViews } from "../data-grid-views/views-menu";
import { createMemoryViewsStorage } from "../data-grid-views/view-storage";
import { emptyViewState } from "../data-grid-views/view-state";
import { dateTimeCellType } from "../data-grid-date-time/data-grid-date-time";
import { multiSelectCellType } from "../data-grid-multi-select/data-grid-multi-select";
import { lookupCellType } from "../data-grid-lookup/data-grid-lookup";
import "@/app/global.css";

type Row = { id: string; name: string };
const NO_ROWS: Row[] = [];
const NO_AGES: { id: string; name: string; age: number }[] = [];
const people = defineColumns<{ id: string; name: string; age: number }>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
] as const);
/** The left and right edge of an element, rounded to whole px. */
const edges = (el: Element) => {
  const box = el.getBoundingClientRect();
  return `${Math.round(box.left)}-${Math.round(box.right)}`;
};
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
function clipped(root: Element, counts: (el: HTMLElement) => boolean = () => true): string[] {
  return [...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => {
      const style = getComputedStyle(el);
      return el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 1 && (style.overflowX === "hidden" || style.textOverflow === "ellipsis") && el.textContent?.trim() && counts(el);
    })
    .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute("data-slot") ?? el.getAttribute("aria-label") ?? ""}] "${el.textContent?.trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
}

/** The clipped elements that no own or ancestor `title` shows in full; such an ellipsis is by design. */
const clippedUntitled = (root: Element): string[] => clipped(root, (el) => el.closest("[title]") === null);

/** The placeholders cut by their input. */
function cutPlaceholders(root: Element): string[] {
  return [...root.querySelectorAll<HTMLInputElement>("input[placeholder]")]
    .filter((input) => {
      const probe = Object.assign(document.createElement("span"), { textContent: input.placeholder });
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:" + getComputedStyle(input).font;
      document.body.append(probe);
      const cut = probe.offsetWidth > input.clientWidth;
      probe.remove();
      return cut;
    })
    .map((input) => input.placeholder);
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
    expect(cutPlaceholders(document.body)).toEqual([]);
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

  it("the sort list does not clip a direction, and its rows line up", async () => {
    await page.viewport(1280, 800);
    await render(
      <DataGridProvider data={NO_AGES} columns={people} getRowId={(r) => r.id} labels={longLabels} defaultSortState={[{ columnId: "name", direction: "asc" }, { columnId: "age", direction: "desc" }]}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: grow(buildDefaultLabels("en-US").sort.sortAriaLabel) }));
    await expect.poll(() => document.querySelectorAll("[data-grid-sort-row]").length).toBe(2);
    const rows = [...document.querySelectorAll("[data-grid-sort-row]")];
    const direction = (row: Element) => row.querySelectorAll("[role=combobox]")[1]!;
    expect(new Set(rows.map((row) => edges(direction(row)))).size).toBe(1);
    expect(clipped(document.querySelector("[data-grid-sort-list]")!)).toEqual([]);
    await page.viewport(414, 896);
  });

  for (const width of [1024, 1280]) {
    it(`the filter menu does not clip a long operator, and its rows line up at ${width} px`, async () => {
      await page.viewport(width, 800);
      const filters = [
        { columnId: "age", operator: "gte", value: "1" },
        { columnId: "name", operator: "contains", value: "a" },
        { columnId: "age", operator: "equals", value: "2" },
      ];
      await render(
        <DataGridProvider data={NO_AGES} columns={people} getRowId={(r) => r.id} labels={longLabels} defaultFilterState={filters}>
          <DataGridFilterMenu />
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: grow("Filters") }));
      await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(3);
      const rows = [...document.querySelectorAll("[data-grid-filter-row]")];
      const operator = (row: Element) => row.querySelectorAll("[data-grid-filter-segments] [role=combobox]")[1]!;
      expect(new Set(rows.map((row) => edges(operator(row)))).size).toBe(1);
      expect(new Set(rows.map((row) => edges(row.querySelector("[data-grid-filter-value]")!))).size).toBe(1);
      expect(clipped(document.querySelector("[role=dialog]")!)).toEqual([]);
      await page.viewport(414, 896);
    });
  }

  for (const width of [414, 640]) {
    it(`the filter group summary shows its full text at ${width} px`, async () => {
      await page.viewport(width, 800);
      const filters = [
        { columnId: "name", operator: "contains", value: "a" },
        { join: "and" as const, not: true, filters: [{ columnId: "age", operator: "gte", value: "" }] },
      ];
      await render(
        <DataGridProvider data={NO_AGES} columns={people} getRowId={(r) => r.id} labels={longLabels} defaultFilterState={filters}>
          <DataGridFilterMenu />
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: grow("Filters") }));
      await expect.poll(() => document.querySelector("[data-grid-filter-group-summary]")).not.toBeNull();
      const summary = document.querySelector("[data-grid-filter-group-summary]")!;
      expect(summary.textContent).toBe(grow(buildDefaultLabels("en-US").toolbar.filterGroupNotAll));
      expect(summary.scrollWidth).toBeLessThanOrEqual(summary.clientWidth);
      expect(clippedUntitled(document.querySelector("[role=dialog]")!)).toEqual([]);
      await page.viewport(414, 896);
    });
  }

  it("the views popover does not clip a label without a title or scroll sideways, also with the Update button of a long view name", async () => {
    await page.viewport(1024, 800);
    const name = "Quarterly revenue by region and product line 2024";
    const storage = createMemoryViewsStorage({ version: 1, defaultViewId: "a", views: [{ id: "a", name, state: emptyViewState() }] });
    let actions: DataGridActions | undefined;
    function GrabActions() {
      actions = useDataGridActions();
      return null;
    }
    await render(
      <DataGridProvider data={NO_AGES} columns={people} getRowId={(r) => r.id} labels={longLabels}>
        <GrabActions />
        <DataGridViews storage={storage} />
      </DataGridProvider>,
    );
    const trigger = page.getByRole("button", { name }).element();
    expect([...trigger.querySelectorAll("[title]")].map((el) => el.getAttribute("title"))).toEqual([name]);
    await userEvent.click(trigger);
    await expect.poll(() => document.querySelector("[data-grid-views]")).not.toBeNull();
    actions?.setSearchText("modified");
    const views = document.querySelector("[data-grid-views]")!;
    await expect.poll(() => [...views.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Update"))).toBeDefined();
    const update = [...views.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Update"));
    expect(update && update.scrollWidth - update.clientWidth).toBeLessThanOrEqual(1);
    expect(views.scrollWidth).toBeLessThanOrEqual(views.clientWidth);
    expect(clippedUntitled(views)).toEqual([]);
    expect(cutPlaceholders(views)).toEqual([]);
    await page.viewport(414, 896);
  });
});

const SEMICOLON_FILE = new File(["Name;Role\nAda;Admin"], "people.csv", { type: "text/csv" });

type Kinds = { id: string; name: string; age: number; role: string; day: string; done: boolean; region: string; at: string; tags: string[]; owner: string };
const NO_KINDS: Kinds[] = [];
const kindColumns = defineColumns<Kinds>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
  { id: "role", header: "Role", accessorKey: "role", type: "select", options: { choices: ["Admin", "Editor"] } },
  { id: "day", header: "Day", accessorKey: "day", type: "date" },
  { id: "done", header: "Done", accessorKey: "done", type: "checkbox" },
  { id: "region", header: "Region", accessorKey: "region", type: "text", filter: { operators: [{ id: "inRegion", label: "is in region", input: "single", match: (value, filter) => value === filter.value }] } },
  { id: "at", header: "Starts", accessorKey: "at", type: "dateTime" },
  { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options: { choices: ["Backend", "Docs"] } },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "lookup", options: { fetchOptions: async () => [] } },
] as const);
const addOnTypes = { dateTime: dateTimeCellType, multiSelect: multiSelectCellType, lookup: lookupCellType };
/** Each kind and the controls its value field renders. */
const filterKinds: [string, FilterSpec, string][] = [
  ["text", { columnId: "name", operator: "contains", value: "a" }, "input"],
  ["number", { columnId: "age", operator: "gt", value: "30" }, "input"],
  ["select", { columnId: "role", operator: "equals", value: "Admin" }, "combobox"],
  ["multi-select", { columnId: "role", operator: "isAnyOf", value: ["Admin", "Editor"] }, "summary"],
  ["list without choices", { columnId: "name", operator: "isNoneOf", value: [] }, "summary"],
  ["date", { columnId: "day", operator: "equals", value: "2024-01-31" }, "input"],
  ["boolean", { columnId: "done", operator: "equals", value: "true" }, "combobox"],
  ["custom operator", { columnId: "region", operator: "inRegion", value: "north" }, "input"],
  ["two values", { columnId: "day", operator: "isBetween", value: ["2024-01-01", "2024-12-31"] }, "input,input"],
  ["no value", { columnId: "name", operator: "empty", value: "" }, ""],
  ["dateTime", { columnId: "at", operator: "gt", value: "2024-01-31" }, "input"],
  ["dateTime two values", { columnId: "at", operator: "isBetween", value: ["2024-01-01", "2024-12-31"] }, "input,input"],
  ["multiSelect add-on", { columnId: "tags", operator: "isAnyOf", value: ["Docs"] }, "summary"],
  ["lookup add-on", { columnId: "owner", operator: "contains", value: "a" }, "input"],
];
/** The visible controls of a value field: input, combobox, or summary (the any-of "n selected" button). */
const controlsOf = (field: Element) =>
  [...field.querySelectorAll<HTMLElement>("input, button")]
    .filter((el) => el.offsetWidth > 1 && !el.closest("[aria-hidden=true]"))
    .map((el) => (el.tagName === "INPUT" ? "input" : el.getAttribute("role") === "combobox" ? "combobox" : /^(Any value|\d+ selected)$/.test(el.textContent ?? "") ? "summary" : "button"))
    .join(",");

/** The fade depth at the start and end edge of a sideways scroller, read from its computed mask; zero where no fade runs. */
function inlineFade(scroller: HTMLElement): [number, number] | string {
  const style = getComputedStyle(scroller);
  const mask = style.maskImage && style.maskImage !== "none" ? style.maskImage : style.getPropertyValue("-webkit-mask-image");
  if (!CSS.supports("animation-timeline: scroll()")) return [0, 0];
  if (!mask.includes("gradient")) return `no fade mask: ${mask}`;
  const start = /rgb\(0, 0, 0\) (-?[\d.]+)px/.exec(mask);
  const end = /100% - (-?[\d.]+)px/.exec(mask);
  return start ? [Number(start[1]), end ? Number(end[1]) : 0] : `unread mask: ${mask}`;
}

/** "clear" when the 3px focus ring of `el` sits inside `scroller` and outside its edge fades, or when no ring shows (WebKit draws none for a script focus). */
function ringClear(scroller: HTMLElement, el: HTMLElement): string {
  if (!el.matches(":focus-visible")) return "clear";
  const fade = inlineFade(scroller);
  if (typeof fade === "string") return fade;
  const box = el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const [start, end] = [box.left - 3 - view.left, view.right - box.right - 3];
  return start >= fade[0] - 1 && end >= fade[1] - 1 ? "clear" : `ring ${Math.round(start)}/${Math.round(end)} px from the edges, fade ${Math.round(fade[0])}/${Math.round(fade[1])}`;
}

/** The controls Tab reaches inside `root`, in order. */
const tabbables = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("button, input")].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetWidth > 1 && !el.closest("[aria-hidden=true]"));

/** Tabs to the first control that `scroller` shows only in part or not at all, and returns it. */
async function tabToHidden(scroller: HTMLElement): Promise<HTMLElement> {
  scroller.scrollLeft = 0;
  const controls = tabbables(scroller);
  // a date input takes Tab for its own day, month and year parts, so the hop starts from a button
  const index = controls.findIndex((el, i) => el.getBoundingClientRect().right > scroller.getBoundingClientRect().right && controls[i - 1]?.tagName === "BUTTON");
  expect(index).toBeGreaterThan(0);
  controls[index - 1]!.focus();
  scroller.scrollLeft = 0;
  expect(controls[index]!.getBoundingClientRect().right).toBeGreaterThan(scroller.getBoundingClientRect().right);
  await userEvent.tab();
  expect(document.activeElement).toBe(controls[index]);
  expect(controls[index]!.matches(":focus-visible")).toBe(true);
  return controls[index]!;
}

describe("filter menu widths of every field kind", () => {
  for (const width of [414, 640, 1024, 1280]) {
    for (const [kind, spec, controls] of filterKinds) {
      it(`a ${kind} row, at the top and two groups deep, renders its controls, lines up and clips nothing at ${width} px`, async () => {
        await page.viewport(width, 800);
        const level = [spec, { columnId: "name", operator: "notEmpty", value: "" }];
        const filters: FilterNode[] = [...level, { join: "or", filters: [{ join: "and", filters: level }] }];
        await render(
          <DataGridProvider data={NO_KINDS} columns={kindColumns} cellTypes={addOnTypes} getRowId={(r) => r.id} defaultFilterState={filters}>
            <DataGridFilterMenu />
          </DataGridProvider>,
        );
        await userEvent.click(page.getByRole("button", { name: "Filters" }));
        await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(4);
        const popup = document.querySelector<HTMLElement>("[data-slot=popover-content]")!;
        await Promise.all(popup.getAnimations().map((animation) => animation.finished)); // edges() reads rects, which the zoom-in scales
        const fields = [...popup.querySelectorAll<HTMLElement>("[data-grid-filter-value]")];
        expect(fields.map(controlsOf)).toEqual([controls, "", controls, ""]);
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const widths = fields.flatMap((field) => [field, ...field.querySelectorAll<HTMLElement>("input, button")]).filter((el) => el.offsetWidth > 1 && !el.closest("[aria-hidden=true]")).map((el) => el.offsetWidth);
        expect(Math.min(...widths)).toBeGreaterThanOrEqual(7 * rem);
        if (width >= 640) {
          // clipped() skips boxes squeezed to a pixel; a squeezed label or an overflowing row shows here
          const cut = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1;
          expect([...popup.querySelectorAll<HTMLElement>("[data-grid-filter-segments] > [role=combobox] [data-slot=select-value]")].filter(cut).map((el) => el.textContent)).toEqual([]);
          expect([...popup.querySelectorAll<HTMLElement>("[data-grid-filter-segments]")].filter(cut).length).toBe(0);
        }
        const lists = new Set([...popup.querySelectorAll("[data-grid-filter-row]")].map((row) => row.parentElement!));
        for (const list of lists) {
          const rows = [...list.querySelectorAll(":scope > [data-grid-filter-row]")];
          expect(new Set(rows.map((row) => edges(row.querySelectorAll("[data-grid-filter-segments] [role=combobox]")[1]!))).size).toBe(1);
          expect(new Set(rows.map((row) => edges(row.querySelector("[data-grid-filter-value]")!))).size).toBe(1);
        }
        // a narrow popover truncates the field and operator by design; their title shows the full text
        expect(width >= 640 ? clipped(popup) : clippedUntitled(popup)).toEqual([]);
        const box = popup.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(window.innerWidth);
        if (width === 414) {
          const join = popup.querySelector<HTMLElement>("[data-grid-filter-group] > [data-grid-filter-connector]")!;
          expect(join.getBoundingClientRect().bottom).toBeLessThanOrEqual(join.nextElementSibling!.getBoundingClientRect().top + 1); // a group's join on its own line
          const topRow = popup.querySelector("[role=list] > [data-grid-filter-row]")!;
          const topField = topRow.querySelector("[data-grid-filter-segments] > [role=combobox]")!;
          expect(Math.abs(topRow.querySelector("[data-grid-filter-connector]")!.getBoundingClientRect().top - topField.getBoundingClientRect().top)).toBeLessThan(2);
        }
        const scroller = popup.querySelector("[role=list]")!.parentElement!;
        if (width === 640) expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth); // two groups deep scroll sideways here
        if (scroller.scrollWidth > scroller.clientWidth) {
          // keyboard modality makes a script focus :focus-visible in Chromium and Firefox; WebKit draws no ring for a script focus(), so there only the Tab checks prove the ring
          await userEvent.keyboard("{Shift}");
          const deepField = [...popup.querySelectorAll<HTMLElement>("[data-grid-filter-segments] > [role=combobox]")].at(-2)!;
          const rightmost = tabbables(scroller).reduce((a, b) => (b.getBoundingClientRect().right > a.getBoundingClientRect().right ? b : a));
          scroller.scrollLeft = scroller.scrollWidth;
          deepField.focus();
          await expect.poll(() => ringClear(scroller, deepField)).toBe("clear");
          scroller.scrollLeft = 0;
          rightmost.focus();
          await expect.poll(() => ringClear(scroller, rightmost)).toBe("clear");
          const tabbed = await tabToHidden(scroller);
          await expect.poll(() => ringClear(scroller, tabbed)).toBe("clear");
          const results = await axe.run(popup, { rules: { "color-contrast": { enabled: false } } });
          expect(results.violations.filter((v) => v.nodes.some((n) => !n.html.includes("data-base-ui-focus-guard"))).map((v) => v.id)).toEqual([]);
        }
        await page.viewport(414, 896);
      });
    }
  }

  for (const width of [414, 1024]) {
  it(`the operator list shows every long label on one line, wider than its trigger and inside the viewport at ${width} px`, async () => {
    await page.viewport(width, 800);
    await render(
      <DataGridProvider data={NO_AGES} columns={people} getRowId={(r) => r.id} labels={longLabels} defaultFilterState={[{ columnId: "age", operator: "equals", value: "1" }]}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: grow("Filters") }));
    const trigger = page.getByRole("combobox", { name: grow("Filter operator") });
    await userEvent.click(trigger);
    await expect.poll(() => document.querySelectorAll("[role=option]").length).toBeGreaterThan(10);
    const list = document.querySelector<HTMLElement>("[data-slot=select-content]")!;
    const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
    const widest = () => Math.max(...options.map((option) => option.getBoundingClientRect().width));
    await expect.poll(widest).toBeGreaterThan(trigger.element().getBoundingClientRect().width); // the list lays out after it mounts
    expect(new Set(options.map((option) => option.offsetHeight)).size).toBe(1);
    expect(clipped(list)).toEqual([]);
    expect(Math.max(...options.map((option) => option.getBoundingClientRect().right))).toBeLessThanOrEqual(window.innerWidth);
    await userEvent.keyboard("{Escape}");
    await page.viewport(414, 896);
  });
  }

  for (const [list, label] of [
    ["Filter operator", "is inside the sales region that the account manager owns this quarter"],
    ["Filter column", "Sales region that the account manager owns this quarter and the next"],
  ] as const) {
  it(`a ${list} label longer than the viewport wraps inside it, clipped nowhere`, async () => {
    await page.viewport(414, 800);
    const NO_REGIONS: { id: string; region: string; owner: string }[] = [];
    const regionColumns = defineColumns<{ id: string; region: string; owner: string }>()([
      { id: "region", header: "Region", accessorKey: "region", type: "text", filter: { operators: ["contains", { id: "inRegion", label: "is inside the sales region that the account manager owns this quarter", input: "single", match: () => true }] } },
      { id: "owner", header: "Sales region that the account manager owns this quarter and the next", accessorKey: "owner", type: "text" },
    ] as const);
    await render(
      <DataGridProvider data={NO_REGIONS} columns={regionColumns} getRowId={(r) => r.id} defaultFilterState={[{ columnId: "region", operator: "contains", value: "a" }]}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Filters" }));
    await userEvent.click(page.getByRole("combobox", { name: list }));
    await expect.poll(() => document.querySelectorAll("[role=option]").length).toBe(2);
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find((el) => el.textContent?.includes(label))!;
    expect(option.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    expect(option.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
    expect(clipped(option.closest("[data-slot=select-content]")!)).toEqual([]);
    await userEvent.keyboard("{Escape}");
  });
  }

  it("a toolbar wider than its frame keeps the focus ring of a tabbed control clear of the fade", async () => {
    await page.viewport(414, 800);
    await render(
      <div style={{ width: 280 }}>
        <DataGridProvider data={[{ id: "a", name: "A" }]} columns={columns} getRowId={(r) => r.id} labels={longLabels}>
          <DataGridToolbar>
            <DataGridSearch />
            <DataGridFilterMenu />
            <DataGridColumnsMenu />
            <DataGridExportButton />
          </DataGridToolbar>
        </DataGridProvider>
      </div>,
    );
    const toolbar = document.querySelector<HTMLElement>("[data-grid-toolbar]")!;
    expect(toolbar.scrollWidth).toBeGreaterThan(toolbar.clientWidth);
    await userEvent.keyboard("{Shift}");
    const tabbed = await tabToHidden(toolbar);
    await expect.poll(() => ringClear(toolbar, tabbed)).toBe("clear");
  });
});
