import { useMemo, useState } from "react";
import { cdp, page, server, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef, type DataGridApi, type FilterNode, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { clickFocusesButton, pressWithoutFocus } from "@/registry/default/blocks/data-grid/test/engine.test-helper";
import { DataGridHeaderFilter } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { useDataGridFill } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DEFAULT_ALLOW, expectNoPaintMismatch, type PaintState } from "@/registry/default/blocks/data-grid/test/paint-parity.test-helper";
import { multiSelectCellType } from "../multi-select-cell-type";
import type { MultiSelectChoice, MultiSelectOptions, MultiSelectValue } from "../multi-select-model";
import "@/app/global.css";

type Row = { id: string; name: string; tags: MultiSelectValue };

const options: MultiSelectOptions = {
  choices: ["Bug", { value: "ui", label: "UI", color: "var(--chart-2)" }, { value: "docs", label: "Docs", color: "var(--chart-3)" }, "Perf"],
  maxChips: 2,
};

const rows: Row[] = [
  { id: "r1", name: "one", tags: ["Bug", "ui", "docs"] },
  { id: "r2", name: "two", tags: ["ui"] },
  { id: "r3", name: "three", tags: [] },
  { id: "r4", name: "four", tags: ["Perf", "legacy"] },
];

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", width: 100 },
  { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options, width: 220 },
];

type GridProps = { defaultPageSize?: number; filterState?: FilterNode[]; sortState?: SortSpec[]; rowMarkers?: "checkbox"; columns?: readonly ColumnDef<Row, unknown>[] };

async function setup(props: GridProps = {}) {
  const onDataChange = vi.fn();
  await render(
    <main>
      <button type="button">outside</button>
      <div style={{ width: 420, height: 300 }}>
        <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} {...props} />
      </div>
      <button type="button">after</button>
    </main>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  return { onDataChange };
}

const names = () => [...document.querySelectorAll('[role="gridcell"][data-column-id="name"]')].map((cell) => cell.textContent);
const tagCells = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="tags"]')];
const combobox = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const option = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent === name)!;
const written = (spy: { mock: { calls: unknown[][] } }, index = 0) => (spy.mock.calls[0]?.[0] as Row[] | undefined)?.[index]?.tags;

/** A touch tap as the browser sends it: pointer events with pointerType touch, then the click. */
function tap(target: HTMLElement) {
  const box = target.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  target.dispatchEvent(new PointerEvent("pointerdown", init));
  target.dispatchEvent(new PointerEvent("pointerup", init));
  target.click();
}

async function openEditor(rowIndex = 0) {
  await userEvent.dblClick(tagCells()[rowIndex]!);
  await expect.poll(combobox).not.toBeNull();
  // typing starts only once the combobox holds the focus, which Firefox moves there a little later
  await expect.poll(() => document.activeElement).toBe(combobox());
}

describe("multiSelect editor", () => {
  afterEach(() => document.documentElement.style.removeProperty("--radius"));

  it("shows at most maxChips chips, then +N with the hidden labels for assistive technology", async () => {
    await setup();
    const cell = tagCells()[0]!;
    expect([...cell.querySelectorAll('[data-slot="choice-chip"]')].map((chip) => chip.textContent)).toEqual(["Bug", "UI"]);
    const more = [...cell.querySelectorAll<HTMLElement>("[aria-hidden]")].find((el) => el.textContent === "+1");
    expect(more).toBeDefined();
    expect(cell.querySelector(".sr-only")?.textContent).toBe("Docs");
    expect(tagCells()[3]!.textContent).toContain("legacy");
    expect(tagCells()[2]!.textContent).toBe("");
  });

  it("writes the +N indicator through the moreCount label", async () => {
    await setup({ columns: [{ ...columns[1]!, options: { ...options, labels: { moreCount: (count: number) => `و${count}` } } }] });
    expect([...tagCells()[0]!.querySelectorAll<HTMLElement>("[aria-hidden]")].some((el) => el.textContent === "و1")).toBe(true);
  });

  it("names the hidden labels in the title of the +N indicator", async () => {
    await setup({ columns: [{ ...columns[1]!, options: { ...options, maxChips: 1 } }] });
    const more = [...tagCells()[0]!.querySelectorAll<HTMLElement>("[aria-hidden]")].find((el) => el.textContent === "+2")!;
    expect(more.title).toBe("UI, Docs");
  });

  it("wires combobox, multiselectable listbox, options, and the status line", async () => {
    await setup();
    await openEditor();
    const input = combobox()!;
    const list = document.getElementById(input.getAttribute("aria-controls")!)!;
    expect(list.getAttribute("role")).toBe("listbox");
    expect(list.getAttribute("aria-multiselectable")).toBe("true");
    expect(input.getAttribute("aria-label")).toBe("Tags");
    expect(document.activeElement).toBe(input);
    expect(option("Bug").getAttribute("aria-selected")).toBe("true");
    expect(option("Perf").getAttribute("aria-selected")).toBe("false");
    expect(document.querySelector(`${gridAttrSelector("cellEditor")} [role="status"]`)?.textContent).toBe("3 selected");
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    await userEvent.keyboard("{ArrowDown}");
    expect(input.getAttribute("aria-activedescendant")).toBe(option("Bug").id);
    await userEvent.keyboard("{End}");
    expect(input.getAttribute("aria-activedescendant")).toBe(option("Perf").id);
    await userEvent.keyboard("{Home}{ArrowUp}");
    expect(input.getAttribute("aria-activedescendant")).toBe(option("Perf").id);
    const results = await axe.run(document.querySelector(gridAttrSelector("cellEditor"))!, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard("zzz");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    const status = document.querySelector(`${gridAttrSelector("cellEditor")} [role="status"]`)!;
    expect([...status.children].map((line) => line.textContent)).toEqual(["No results", "3 selected"]);
    await userEvent.keyboard("{Escape}");
  });

  it("Enter toggles the highlighted option and clears the search; Enter with no highlight commits and moves down", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.keyboard("per");
    expect(combobox()!.getAttribute("aria-activedescendant")).toBe(option("Perf").id);
    await userEvent.keyboard("{Enter}");
    expect(option("Perf").getAttribute("aria-selected")).toBe("true");
    expect(combobox()!.value).toBe("");
    expect(combobox()!.hasAttribute("aria-activedescendant")).toBe(false);
    expect(onDataChange).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["Bug", "ui", "docs", "Perf"]);
    await expect.poll(combobox).toBeNull();
    await expect.poll(() => document.activeElement).toBe(tagCells()[1]);
  });

  it("type-to-replace seeds the search, and a click toggles while the popover stays open", async () => {
    const { onDataChange } = await setup();
    await userEvent.click(tagCells()[2]!);
    await userEvent.keyboard("d");
    await expect.poll(() => combobox()?.value).toBe("d");
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
    await userEvent.click(option("Docs"));
    expect(option("Docs").getAttribute("aria-selected")).toBe("true");
    expect(combobox()).not.toBeNull();
    expect(document.activeElement).toBe(combobox());
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange, 2)).toEqual(["docs"]);
  });

  it("a touch tap toggles an option, keeps the popover open, and keeps the focus in the combobox", async () => {
    await setup();
    await openEditor(2);
    tap(option("Perf"));
    await expect.poll(() => option("Perf").getAttribute("aria-selected")).toBe("true");
    expect(combobox()).not.toBeNull();
    expect(document.activeElement).toBe(combobox());
  });

  it("lists an unknown stored value so it can be unchecked", async () => {
    const { onDataChange } = await setup();
    await openEditor(3);
    await userEvent.click(option("legacy"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange, 3)).toEqual(["Perf"]);
  });

  it("Escape discards the toggles and returns the focus to the cell", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.click(option("Bug"));
    await userEvent.keyboard("{Escape}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
    await expect.poll(() => document.activeElement).toBe(tagCells()[0]);
  });

  it("Tab commits the toggles and leaves the focus on the cell", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.click(option("Bug"));
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["ui", "docs"]);
    await expect.poll(combobox).toBeNull();
    await expect.poll(() => document.activeElement).toBe(tagCells()[0]);
  });

  it("Shift+Tab commits the toggles", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.click(option("Bug"));
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["ui", "docs"]);
    await expect.poll(combobox).toBeNull();
    await expect.poll(() => document.activeElement).toBe(tagCells()[0]);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.poll(() => document.activeElement?.textContent).toBe("outside");
  });

  it("a second Tab after a Tab commit leaves the grid", async () => {
    await setup();
    await openEditor();
    await userEvent.keyboard("{Tab}");
    await expect.poll(() => document.activeElement).toBe(tagCells()[0]);
    await userEvent.keyboard("{Tab}");
    await expect.poll(() => document.activeElement?.textContent).toBe("after");
  });

  it("a click on another cell commits the toggles and makes that cell active", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.click(option("Perf"));
    const other = document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')[2]!;
    await userEvent.click(other);
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["Bug", "ui", "docs", "Perf"]);
    await expect.poll(() => document.activeElement).toBe(other);
  });

  it("an untouched editor keeps a value that the app changed while it was open", async () => {
    const onDataChange = vi.fn();
    const grid = (tags: MultiSelectValue) => <div style={{ width: 420, height: 300 }}><DataGrid data={[{ id: "r1", name: "one", tags }]} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} /></div>;
    const screen = await render(grid(["Bug"]));
    await openEditor();
    await screen.rerender(grid(["Perf"]));
    expect(combobox()).not.toBeNull();
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="name"]')!);
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("a check and an uncheck of the same choice keep a value that the app changed while it was open", async () => {
    const onDataChange = vi.fn();
    const grid = (tags: MultiSelectValue) => <div style={{ width: 420, height: 300 }}><DataGrid data={[{ id: "r1", name: "one", tags }]} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} /></div>;
    const screen = await render(grid(["Bug"]));
    await openEditor();
    await screen.rerender(grid(["Perf"]));
    await userEvent.click(option("UI"));
    await userEvent.click(option("UI"));
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="name"]')!);
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("never sends a rejected list again after the user removed the entry", async () => {
    const onDataChange = vi.fn();
    let attempts = 0;
    // refuses the first commit only, so a resend of the rejected list would land
    const validate = () => (++attempts === 1 ? "pick one" : null);
    const checked: readonly ColumnDef<Row, unknown>[] = [columns[0]!, { ...columns[1]!, validate }];
    await render(<div style={{ width: 420, height: 300 }}><DataGrid data={[{ id: "r1", name: "one", tags: ["Bug"] }]} columns={checked} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} /></div>);
    await openEditor();
    await userEvent.click(option("UI"));
    await userEvent.keyboard("{Tab}");
    await expect.poll(() => attempts).toBe(1);
    expect(combobox()).not.toBeNull();
    await userEvent.click(option("UI"));
    combobox()!.focus();
    await userEvent.keyboard("{Tab}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange.mock.calls.map((call) => (call[0] as Row[])[0]!.tags)).not.toContainEqual(["Bug", "ui"]);
  });

  it("axe finds no violation in the page while the editor is open on an empty cell", async () => {
    await setup();
    await openEditor(2);
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await userEvent.keyboard("{Escape}");
  });

  it("scrolls the highlighted option into view in a long list", async () => {
    const many = Array.from({ length: 40 }, (_, i) => `Choice ${i}`);
    await setup({ columns: [{ id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options: { choices: many }, width: 220 }] });
    await openEditor();
    await userEvent.keyboard("{End}");
    const list = document.querySelector('[role="listbox"]')!.getBoundingClientRect();
    const last = option("Choice 39").getBoundingClientRect();
    expect(last.bottom).toBeLessThanOrEqual(list.bottom + 1);
    expect(last.top).toBeGreaterThanOrEqual(list.top - 1);
    await userEvent.keyboard("{Escape}");
  });

  it("chips follow a text alignment class of the column", async () => {
    await setup({ columns: [{ id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options, width: 260, cellClassName: "text-end" }] });
    const cell = tagCells()[1]!;
    const chip = cell.querySelector('[data-slot="choice-chip"]')!;
    const padding = parseFloat(getComputedStyle(cell).paddingRight);
    expect(cell.getBoundingClientRect().right - padding - chip.getBoundingClientRect().right).toBeLessThan(2);
  });

  it("starts the chips at the right edge and puts +N at their visual end in a right-to-left page", async () => {
    document.documentElement.dir = "rtl";
    try {
      await setup();
      const cell = tagCells()[0]!;
      const chips = [...cell.querySelectorAll('[data-slot="choice-chip"]')].map((chip) => chip.getBoundingClientRect());
      const more = [...cell.querySelectorAll<HTMLElement>("[aria-hidden]")].find((el) => el.textContent === "+1")!.getBoundingClientRect();
      expect(cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight) - chips[0]!.right).toBeLessThan(2);
      expect(chips[1]!.right).toBeLessThanOrEqual(chips[0]!.left);
      expect(more.right).toBeLessThanOrEqual(chips[1]!.left);
    } finally {
      document.documentElement.dir = "";
    }
  });

  it("a press on a button outside leaves the focus off the grid", async () => {
    const clickFocuses = await clickFocusesButton();
    await setup();
    await openEditor();
    const outside = page.getByRole("button", { name: "outside" }).element();
    await userEvent.click(outside);
    await expect.poll(combobox).toBeNull();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(document.activeElement).toBe(clickFocuses ? outside : document.body);
  });

  it("a press that leaves the focus on the page (Safari) on a button in another grid keeps the focus off this grid", async () => {
    await setup();
    const other = document.body.appendChild(Object.assign(document.createElement("div"), { role: "grid", innerHTML: '<button type="button">other grid</button>' }));
    try {
      await openEditor();
      pressWithoutFocus(other.querySelector("button")!);
      await expect.poll(combobox).toBeNull();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      expect(document.activeElement).toBe(document.body);
    } finally {
      other.remove();
    }
  });

  it("a click outside commits the toggles", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.click(option("Perf"));
    await userEvent.click(page.getByRole("button", { name: "outside" }));
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["Bug", "ui", "docs", "Perf"]);
  });

  it("an unchanged draft commits no change", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.keyboard("{Enter}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("Enter and Escape during an IME composition act on the composition, not on the cell", async () => {
    const { onDataChange } = await setup();
    await openEditor();
    await userEvent.keyboard("{ArrowDown}");
    const input = combobox()!;
    for (const init of [{ key: "Enter", isComposing: true }, { key: "Escape", isComposing: true }, { key: "Enter", keyCode: 229 }, { key: "Escape", keyCode: 229 }]) {
      input.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(combobox(), JSON.stringify(init)).not.toBeNull();
    }
    expect(option("Bug").getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("chip cells paint nothing that differs from the row and selection layers", async () => {
    await setup({ rowMarkers: "checkbox" });
    const checkbox = (row: number) => [...document.querySelectorAll(gridAttrSelector("markerCell"))][row + 1]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    const states: PaintState[] = [
      { name: "default", apply: () => {} },
      { name: "hovered row", apply: () => userEvent.hover(tagCells()[1]!) },
      { name: "active chip cell", apply: () => userEvent.click(tagCells()[0]!) },
      {
        name: "range over chip cells",
        apply: async () => {
          await userEvent.keyboard("{Shift>}");
          await userEvent.click(tagCells()[3]!);
          await userEvent.keyboard("{/Shift}");
        },
      },
      { name: "checked row", apply: () => userEvent.click(checkbox(1)) },
      { name: "hovered checked row", apply: () => userEvent.hover(tagCells()[1]!) },
    ];
    // A selected marker paints the selection tint itself: the overlay does not reach the marker column.
    await expectNoPaintMismatch(document.querySelector<HTMLElement>('[role="grid"]')!, states, { allow: `${DEFAULT_ALLOW}, [data-grid-marker-cell][data-row-selected]` });
  });

  it("chips and the editor follow --radius 0 and 1rem", async () => {
    document.documentElement.style.setProperty("--radius", "0");
    await setup();
    const radiusOf = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);
    const chip = () => tagCells()[0]!.querySelector('[data-slot="choice-chip"]')!;
    expect(radiusOf(chip())).toBe(0);
    document.documentElement.style.setProperty("--radius", "1rem");
    await expect.poll(() => radiusOf(chip())).toBeGreaterThan(0);
    await openEditor();
    expect(radiusOf(document.querySelector(gridAttrSelector("cellEditor"))!)).toBeGreaterThan(0);
    await userEvent.keyboard("{Escape}");
  });
});

describe("multiSelect across client modes", () => {
  it("client pagination (defaultPageSize) pages rows that show their chips", async () => {
    await setup({ defaultPageSize: 2 });
    expect(tagCells()).toHaveLength(2);
    expect(tagCells()[1]!.querySelector('[data-slot="choice-chip"]')?.textContent).toBe("UI");
  });

  it("a controlled filterState with isAnyOf keeps the rows that hold any of the values", async () => {
    await setup({ filterState: [{ columnId: "tags", operator: "isAnyOf", value: ["ui", ""] }] });
    await expect.poll(() => tagCells().length).toBe(3);
    expect(names()).toEqual(["one", "two", "three"]);
  });

  it("a controlled sortState orders the lists by their labels, empty last", async () => {
    await setup({ sortState: [{ columnId: "tags", direction: "asc" }] });
    await expect.poll(names).toEqual(["one", "four", "two", "three"]);
  });

  it("client pagination (defaultPageSize) pages the filtered and sorted rows", async () => {
    await setup({ defaultPageSize: 2, filterState: [{ columnId: "tags", operator: "isAnyOf", value: ["ui", "perf"] }], sortState: [{ columnId: "tags", direction: "asc" }] });
    await expect.poll(names).toEqual(["one", "four"]);
  });

  it("the header filter lists each value with its row count and writes isAnyOf through the UI", async () => {
    const onFilterStateChange = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onFilterStateChange={onFilterStateChange}>
        <DataGridRoot className="h-75" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const trigger = await vi.waitFor(() => document.querySelector<HTMLElement>(`[data-column-id="tags"] ${gridAttrSelector("headerFilterTrigger")}`)!);
    await userEvent.click(trigger);
    const popup = () => document.querySelector<HTMLElement>(gridAttrSelector("headerFilterPopup"))!;
    const entries = () => [...popup().querySelectorAll<HTMLElement>('[role="option"]')];
    await vi.waitFor(() => expect(entries().length).toBe(6));
    expect(entries().map((entry) => entry.textContent)).toEqual(["(Blanks)1", "Bug1", "Docs1", "legacy1", "Perf1", "UI2"]);
    await userEvent.click(entries().find((entry) => entry.textContent === "UI2")!);
    await userEvent.click([...popup().querySelectorAll("button")].find((b) => b.textContent === "Apply")!);
    await vi.waitFor(() => expect(onFilterStateChange).toHaveBeenCalled());
    expect(onFilterStateChange.mock.calls.at(-1)![0]).toEqual([expect.objectContaining({ columnId: "tags", operator: "isAnyOf", value: expect.arrayContaining(["", "Bug", "docs", "legacy", "Perf"]) })]);
    await expect.poll(names).toEqual(["one", "three", "four"]);
  });
});

describe("multiSelect writes through the grid", () => {
  it("Ctrl+D fills the source tags down the selection", async () => {
    const onDataChange = vi.fn();
    function Harness() {
      const { plugin } = useDataGridFill();
      return <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} plugins={[plugin]} />;
    }
    await render(
      <div style={{ width: 420, height: 300 }}>
        <Harness />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(tagCells()[0]!);
    await userEvent.keyboard("{Shift>}");
    await userEvent.click(tagCells()[2]!);
    await userEvent.keyboard("{/Shift}");
    await userEvent.keyboard("{Control>}d{/Control}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect((onDataChange.mock.calls[0]![0] as Row[]).map((row) => row.tags)).toEqual([["Bug", "ui", "docs"], ["Bug", "ui", "docs"], ["Bug", "ui", "docs"], ["Perf", "legacy"]]);
  });

  it("re-arms the editor after a rejected commit, so a fixed list commits", async () => {
    const onDataChange = vi.fn();
    const limited: readonly ColumnDef<Row, unknown>[] = [{ ...columns[1]!, validate: (value: unknown) => ((value as string[]).length > 3 ? "At most 3" : null) }];
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(
      <div style={{ width: 420, height: 300 }}>
        <DataGrid ref={apiRef} data={rows} columns={limited} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} />
      </div>,
    );
    await openEditor();
    await userEvent.click(option("Perf"));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => apiRef.current?.store.getState().editingError).toBe("At most 3");
    expect(onDataChange).not.toHaveBeenCalled();
    expect(combobox()).not.toBeNull();
    await userEvent.click(option("Perf"));
    await userEvent.click(option("Bug"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["ui", "docs"]);
  });

  it("ignores Enter toggles and option clicks while an async validation is pending", async () => {
    const resolvers: (() => void)[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => new Promise<{ value: unknown }>((resolve) => resolvers.push(() => resolve({ value }))) } };
    const onDataChange = vi.fn();
    const pendingColumns = [{ ...columns[1]!, validate: schema }] as unknown as readonly ColumnDef<Row, unknown>[];
    await render(
      <div style={{ width: 420, height: 300 }}>
        <DataGrid data={rows} columns={pendingColumns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} />
      </div>,
    );
    await openEditor();
    await userEvent.click(option("Perf"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(combobox()?.readOnly).toBe(true));
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await userEvent.click(option("Docs"));
    expect(option("Bug").getAttribute("aria-selected")).toBe("true");
    expect(option("Docs").getAttribute("aria-selected")).toBe("true");
    resolvers[0]!();
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["Bug", "ui", "docs", "Perf"]);
  });

  it("closes on Escape while an async validation is pending and writes nothing", async () => {
    const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<never>(() => {}) } };
    const onDataChange = vi.fn();
    const pendingColumns = [{ ...columns[1]!, validate: schema }] as unknown as readonly ColumnDef<Row, unknown>[];
    await render(
      <div style={{ width: 420, height: 300 }}>
        <DataGrid data={rows} columns={pendingColumns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} />
      </div>,
    );
    await openEditor();
    await userEvent.click(option("Perf"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(combobox()?.readOnly).toBe(true));
    await userEvent.keyboard("{Escape}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });
});

describe.skipIf(server.browser !== "chromium")("multiSelect editor in forced-colors mode", () => {
  afterEach(async () => {
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "none" }] });
  });

  it("outlines the highlighted option, which forced colors strip of its background", async () => {
    await setup();
    await openEditor();
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    await userEvent.keyboard("{ArrowDown}");
    const highlighted = document.querySelector<HTMLElement>('[role="option"][data-active]')!;
    expect(getComputedStyle(highlighted).outlineStyle).toBe("solid");
    expect(getComputedStyle(option("Docs")).outlineStyle).toBe("none");
  });
});

const withCreate = (onCreateChoice: NonNullable<MultiSelectOptions["onCreateChoice"]>, choices = options.choices): readonly ColumnDef<Row, unknown>[] => [columns[0]!, { ...columns[1]!, options: { ...options, choices, onCreateChoice } }];
const optionTexts = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((el) => el.textContent);
const createOption = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.startsWith("Create"));
const editorStatus = () => combobox()?.closest("[data-grid-cell-editor]")?.querySelector('[role="status"]')?.textContent ?? "";

describe("multiSelect creates a choice from the search text", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists Create after the matches, reaches it by keyboard, and writes the created value after the known ones", async () => {
    const onCreateChoice = vi.fn(({ text }: { text: string }) => ({ value: text.toLowerCase(), label: text, color: "var(--chart-4)" }));
    const { onDataChange } = await setup({ columns: withCreate(onCreateChoice) });
    await openEditor(1);
    await userEvent.keyboard("Bu");
    expect(optionTexts()).toEqual(["Bug", "Create “Bu”"]);
    expect(createOption()!.querySelector('[dir="auto"]')).not.toBeNull();
    await userEvent.keyboard("{End}{Enter}");
    expect(onCreateChoice).toHaveBeenCalledTimes(1);
    expect(onCreateChoice.mock.calls[0]![0]).toMatchObject({ text: "Bu", column: expect.objectContaining({ id: "tags" }) });
    await expect.poll(() => option("Bu")?.getAttribute("aria-selected")).toBe("true");
    expect(combobox()!.value).toBe("");
    expect(tagCells()[1]!.textContent).toContain("Bu");
    expect(editorStatus()).toContain("2 selected");
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange, 1)).toEqual(["ui", "bu"]);
  });

  it("a click on Create calls the hook, and null creates nothing", async () => {
    const onCreateChoice = vi.fn(() => null);
    const { onDataChange } = await setup({ columns: withCreate(onCreateChoice) });
    await openEditor(2);
    await userEvent.keyboard("Ops");
    expect(optionTexts()).toEqual(["Create “Ops”"]);
    expect(editorStatus()).not.toContain("No results");
    await userEvent.click(createOption()!);
    expect(onCreateChoice).toHaveBeenCalledTimes(1);
    expect(createOption()).toBeDefined();
    expect(editorStatus()).toContain("0 selected");
    await userEvent.keyboard("{Escape}");
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("marks the combobox busy while the promise runs and aborts it when the editor closes", async () => {
    let signal: AbortSignal | undefined;
    let payloadSignal: unknown;
    const onCreateChoice = vi.fn((payload: { text: string }, ctx: { signal: AbortSignal }) => {
      signal = ctx.signal;
      payloadSignal = Reflect.get({ ...payload }, "signal");
      return new Promise<null>(() => {});
    });
    const { onDataChange } = await setup({ columns: withCreate(onCreateChoice) });
    await openEditor(2);
    await userEvent.keyboard("Ops{Enter}");
    await vi.waitFor(() => expect(combobox()!.getAttribute("aria-busy")).toBe("true"));
    expect(signal!.aborted).toBe(false);
    expect(payloadSignal).toBe(signal);
    await userEvent.keyboard("{Escape}");
    await expect.poll(combobox).toBeNull();
    expect(signal!.aborted).toBe(true);
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("an exact label in any letter case highlights that choice and offers no Create", async () => {
    const onCreateChoice = vi.fn(() => null);
    await setup({ columns: withCreate(onCreateChoice, ["Bugfix", "Bug", "Docs"]) });
    await openEditor(2);
    await userEvent.keyboard("bug");
    expect(optionTexts()).toEqual(["Bugfix", "Bug"]);
    expect(combobox()!.getAttribute("aria-activedescendant")).toBe(option("Bug").id);
    await userEvent.keyboard("{Enter}");
    expect(option("Bug").getAttribute("aria-selected")).toBe("true");
    expect(onCreateChoice).not.toHaveBeenCalled();
  });

  it("a returned choice that is already checked stays checked", async () => {
    const onCreateChoice = vi.fn(() => ({ value: "ui", label: "UI" }));
    const { onDataChange } = await setup({ columns: withCreate(onCreateChoice) });
    await openEditor(1);
    await userEvent.keyboard("Interface{Enter}");
    await vi.waitFor(() => expect(onCreateChoice).toHaveBeenCalledTimes(1));
    await expect.poll(() => combobox()!.value).toBe("");
    expect(option("UI").getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{Tab}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("reports a throw or a rejection once per grid and column and creates nothing", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("boom");
    const onCreateChoice = vi.fn<() => null>().mockImplementationOnce(() => {
      throw boom;
    });
    onCreateChoice.mockImplementationOnce(() => Promise.reject(new Error("later")) as never);
    await setup({ columns: withCreate(onCreateChoice) });
    await openEditor(2);
    await userEvent.keyboard("Ops{Enter}");
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(onCreateChoice).toHaveBeenCalledTimes(2));
    await expect.poll(() => combobox()!.hasAttribute("aria-busy")).toBe(false);
    expect(reportError.mock.calls).toEqual([[boom]]);
    expect(editorStatus()).toContain("0 selected");
  });
});

describe("multiSelect Backspace on an empty search", () => {
  it("removes the last checked value, announces it, and Escape brings it back", async () => {
    const { onDataChange } = await setup();
    await openEditor(0);
    await userEvent.keyboard("{Backspace}");
    expect(option("Docs").getAttribute("aria-selected")).toBe("false");
    expect(editorStatus()).toContain("Removed Docs");
    await userEvent.keyboard("{Backspace}");
    expect(option("UI").getAttribute("aria-selected")).toBe("false");
    expect(editorStatus()).toContain("Removed UI");
    expect(tagCells()[0]!.textContent).not.toContain("UI");
    await userEvent.keyboard("{Escape}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
    expect(tagCells()[0]!.textContent).toContain("UI");
  });

  it("Tab after a removal writes the shorter list; Backspace in a search text edits the text", async () => {
    const { onDataChange } = await setup();
    await openEditor(0);
    await userEvent.keyboard("pe{Backspace}");
    expect(combobox()!.value).toBe("p");
    expect(editorStatus()).toContain("3 selected");
    await userEvent.keyboard("{Backspace}{Backspace}{Tab}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["Bug", "ui"]);
  });

  it("removes nothing during an IME composition", async () => {
    await setup();
    await openEditor(0);
    const input = combobox()!;
    for (const init of [{ key: "Backspace", isComposing: true }, { key: "Backspace", keyCode: 229 }]) {
      input.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(option("Docs").getAttribute("aria-selected")).toBe("true");
    expect(editorStatus()).not.toContain("Removed");
  });
});

describe("multiSelect create during a pending validation", () => {
  it("Tab during a create aborts it, so a later answer neither checks nor writes the choice", async () => {
    let resolveCreate: ((choice: MultiSelectChoice) => void) | undefined;
    let signal: AbortSignal | undefined;
    const resolvers: (() => void)[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => new Promise<{ value: unknown }>((resolve) => resolvers.push(() => resolve({ value }))) } };
    const onCreateChoice = (ctx: { signal: AbortSignal }) => {
      signal = ctx.signal;
      return new Promise<MultiSelectChoice>((resolve) => (resolveCreate = resolve));
    };
    const onDataChange = vi.fn();
    const createColumns = [columns[0]!, { ...columns[1]!, options: { ...options, onCreateChoice }, validate: schema }] as unknown as readonly ColumnDef<Row, unknown>[];
    await render(
      <div style={{ width: 420, height: 300 }}>
        <DataGrid data={rows} columns={createColumns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} />
      </div>,
    );
    await openEditor(2);
    await userEvent.click(option("Perf"));
    await userEvent.keyboard("Ops{Enter}");
    await vi.waitFor(() => expect(combobox()!.getAttribute("aria-busy")).toBe("true"));
    await userEvent.keyboard("{Tab}");
    expect(signal!.aborted).toBe(true);
    resolveCreate!({ value: "ops", label: "Ops" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(option("Ops")).toBeUndefined();
    resolvers[0]!();
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange, 2)).toEqual(["Perf"]);
  });
});

describe("multiSelect writes only the values the user changed", () => {
  const renderTags = async (tags: MultiSelectValue) => {
    const onDataChange = vi.fn();
    await render(
      <div style={{ width: 420, height: 300 }}>
        <DataGrid data={[{ id: "r1", name: "one", tags }]} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} />
      </div>,
    );
    return onDataChange;
  };

  it("an uncheck keeps the stored order of the other values", async () => {
    const onDataChange = await renderTags(["docs", "Perf", "Bug"]);
    await openEditor(0);
    await userEvent.click(option("Perf"));
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange)).toEqual(["docs", "Bug"]);
  });

  it("a check and an uncheck on a list with a repeated value write nothing", async () => {
    const onDataChange = await renderTags(["Bug", "Bug", "ui"]);
    await openEditor(0);
    await userEvent.click(option("Perf"));
    await userEvent.click(option("Perf"));
    await userEvent.keyboard("{Tab}");
    await expect.poll(combobox).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });
});

describe("multiSelect held Backspace", () => {
  it("a repeated Backspace that clears the search removes no value", async () => {
    await setup();
    await openEditor(0);
    combobox()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", repeat: true, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(option("Docs").getAttribute("aria-selected")).toBe("true");
    expect(editorStatus()).not.toContain("Removed");
  });
});

describe("multiSelect create matches values too", () => {
  it("a typed value whose label differs lists its choice, highlights it, and offers no Create", async () => {
    const onCreateChoice = vi.fn(() => null);
    await setup({ columns: withCreate(onCreateChoice, [{ value: "p1", label: "Performance" }, "Bug"]) });
    await openEditor(2);
    await userEvent.keyboard("P1");
    expect(optionTexts()).toEqual(["Performance"]);
    expect(combobox()!.getAttribute("aria-activedescendant")).toBe(option("Performance").id);
  });
});

describe("multiSelect opened by typing", () => {
  it("highlights the exact label of the seeded text", async () => {
    await setup({ columns: [columns[0]!, { ...columns[1]!, options: { ...options, choices: ["Bb", "B"] } }] });
    await userEvent.click(tagCells()[2]!);
    await userEvent.keyboard("b");
    await expect.poll(() => combobox()?.value).toBe("b");
    expect(combobox()!.getAttribute("aria-activedescendant")).toBe(option("B").id);
  });
});

function AppOwnedChoices({ onDataChange }: { onDataChange: (rows: readonly Row[]) => void }) {
  const [choices, setChoices] = useState<MultiSelectChoice[]>(["Bug", "Docs"]);
  const appColumns = useMemo(
    () =>
      [
        columns[0]!,
        {
          ...columns[1]!,
          options: {
            choices,
            onCreateChoice: ({ text }: { text: string }) => {
              setChoices((current) => [...current, { value: text.toLowerCase(), label: text }]);
              return { value: text.toLowerCase(), label: text };
            },
          },
        },
      ] as const,
    [choices],
  );
  return (
    <div style={{ width: 420, height: 300 }}>
      <DataGrid data={rows} columns={appColumns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} onDataChange={onDataChange} />
    </div>
  );
}

describe("multiSelect create with app-owned choices", () => {
  it("stays open with its draft when the app adds the created choice to choices", async () => {
    const onDataChange = vi.fn();
    await render(<AppOwnedChoices onDataChange={onDataChange} />);
    await openEditor(1);
    await userEvent.click(option("Bug"));
    await userEvent.keyboard("Ops{Enter}");
    await expect.poll(() => option("Ops")?.getAttribute("aria-selected")).toBe("true");
    expect(combobox()).not.toBeNull();
    expect(optionTexts()).toEqual(["Bug", "Docs", "Ops", "ui"]);
    expect(option("Bug").getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    expect(written(onDataChange, 1)).toEqual(["Bug", "ops", "ui"]);
  });
});
