import { cdp, page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "../data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { DEFAULT_ALLOW, expectNoPaintMismatch, type PaintState } from "./paint-parity.test-helper";
import { flashesIn, recordAcross, sampleGrid } from "./frame-timeline.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import "@/app/global.css";
import { hasCdp } from "./engine.test-helper";

type Row = { id: string; parent: string | null; name: string; qty: number };

const data: Row[] = [
  { id: "a", parent: null, name: "Alpha", qty: 1 },
  { id: "a1", parent: "a", name: "Apple", qty: 2 },
  { id: "a1x", parent: "a1", name: "Axe", qty: 3 },
  { id: "a2", parent: "a", name: "Avocado", qty: 4 },
  { id: "b", parent: null, name: "Beta", qty: 5 },
  { id: "b1", parent: "b", name: "Banana", qty: 6 },
  { id: "c", parent: null, name: "Cherry", qty: 7 },
];

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 100 },
] as const);

function Fixture({ dir = "ltr", props = {} }: { dir?: "ltr" | "rtl"; props?: Record<string, unknown> }) {
  return (
    <main dir={dir}>
      <DataGridProvider data={data} columns={columns} getRowId={(row: Row) => row.id} tree={treeData} getParentId={(row: Row) => row.parent} {...props}>
        <DataGridContextMenu>
          <DataGridRoot direction={dir} className="h-[320px] w-[480px]" aria-label="Tree">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridContextMenu>
      </DataGridProvider>
    </main>
  );
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
/** Waits until the markup holds still across two frames. */
async function settle() {
  let before = "";
  await expect
    .poll(async () => {
      await frame();
      await frame();
      const now = document.body.innerHTML;
      const still = now === before;
      before = now;
      return still;
    })
    .toBe(true);
}
const cells = (columnId: string) => [...document.querySelectorAll<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)];
const treeCell = (name: string) => cells("name").find((cell) => cell.textContent === name);
const toggleOf = (name: string) => treeCell(name)?.querySelector<HTMLButtonElement>("[data-grid-tree-toggle]") ?? null;
const textOf = (name: string) => treeCell(name)!.querySelector<HTMLElement>(":scope > span:not([data-grid-tree-lead])")!;
const activeCell = () => document.querySelector<HTMLElement>('[role="gridcell"][data-active]');
const liveText = () => document.querySelector("[data-grid-live-region]")?.textContent ?? "";

async function shown() {
  await expect.poll(() => cells("name").length).toBe(3);
  await settle();
}

async function violations(): Promise<string[]> {
  const found = (await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations;
  return found.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

describe("the tree column cell", () => {
  it("shows the toggle on parents only, aria-expanded on the tree cell only, and aligns leaf text with parent text", async () => {
    await render(<Fixture />);
    await shown();
    expect(toggleOf("Alpha")).not.toBeNull();
    expect(toggleOf("Cherry")).toBeNull();
    expect(treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("false");
    expect(treeCell("Cherry")!.hasAttribute("aria-expanded")).toBe(false);
    expect(cells("qty").some((cell) => cell.hasAttribute("aria-expanded") || cell.querySelector("[data-grid-tree-lead]"))).toBe(false);
    expect(textOf("Cherry").getBoundingClientRect().left).toBeCloseTo(textOf("Alpha").getBoundingClientRect().left, 0);
    await userEvent.click(toggleOf("Alpha")!);
    await expect.poll(() => treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("true");
    const step = textOf("Apple").getBoundingClientRect().left - textOf("Alpha").getBoundingClientRect().left;
    expect(step).toBeGreaterThan(8);
    expect(textOf("Avocado").getBoundingClientRect().left).toBeCloseTo(textOf("Apple").getBoundingClientRect().left, 0);
  });

  it("has zero axe violations closed and with two levels open", async () => {
    await render(<Fixture />);
    await shown();
    expect(await violations()).toEqual([]);
    await userEvent.click(page.getByRole("button", { name: "Expand Alpha" }));
    await userEvent.click(page.getByRole("button", { name: "Expand Apple" }));
    await expect.poll(() => document.querySelectorAll('[role="treegrid"] [role="row"][aria-level="3"]').length).toBe(1);
    expect(await violations()).toEqual([]);
  });

  it("toggles on a click, announces it, keeps the cursor on the clicked row, and never opens the editor or reports a cell click", async () => {
    const onCellClick = vi.fn();
    await render(<Fixture props={{ onCellClick }} />);
    await shown();
    await userEvent.click(toggleOf("Beta")!);
    await expect.poll(() => treeCell("Beta")!.getAttribute("aria-expanded")).toBe("true");
    expect(activeCell()).toBe(treeCell("Beta"));
    await expect.poll(liveText).toBe("Beta expanded, 1 row");
    await userEvent.dblClick(toggleOf("Beta")!);
    await settle();
    expect(treeCell("Beta")!.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[data-editing]")).toBeNull();
    await userEvent.click(toggleOf("Beta")!);
    await expect.poll(liveText).toBe("Beta collapsed");
    expect(treeCell("Banana")).toBeUndefined();
    expect(onCellClick).not.toHaveBeenCalled();
    await userEvent.click(textOf("Beta"));
    expect(onCellClick).toHaveBeenCalledTimes(1);
  });

  it("keeps Enter for the editor on the active tree cell", async () => {
    await render(<Fixture />);
    await shown();
    await userEvent.click(textOf("Alpha"));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector("[data-editing]")).not.toBeNull();
    expect(cells("name")).toHaveLength(3);
  });

  it("opens and closes a parent on Enter in a read-only checkbox tree column", async () => {
    const checkboxColumns = defineColumns<Row>()([{ id: "big", header: "Big", accessorFn: (row: Row) => row.qty > 3, type: "checkbox", readOnly: true, width: 200 }, columns[1]] as const);
    await render(<Fixture props={{ columns: checkboxColumns }} />);
    await expect.poll(() => cells("big")).toHaveLength(3);
    await userEvent.click(cells("qty")[0]!);
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    await expect.poll(() => cells("big")).toHaveLength(5);
    expect(await violations()).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => cells("big")).toHaveLength(3);
  });

  for (const dir of ["ltr", "rtl"] as const) {
    it(`opens the editor of an indented row with its text on the display text (${dir})`, async () => {
      await render(<Fixture dir={dir} props={{ defaultExpanded: { mode: "collapsed", ids: ["a"] } }} />);
      await expect.poll(() => treeCell("Apple")).toBeDefined();
      await settle();
      const shownText = textOf("Apple").getBoundingClientRect();
      await userEvent.click(textOf("Apple"));
      await userEvent.keyboard("{Enter}");
      const input = await vi.waitFor(() => document.querySelector<HTMLInputElement>("[data-editing] input")!);
      const box = input.getBoundingClientRect();
      if (dir === "ltr") expect(Math.abs(box.left - shownText.left)).toBeLessThanOrEqual(1);
      else expect(Math.abs(box.right - shownText.right)).toBeLessThanOrEqual(1);
    });
  }

  it("disables the toggle while a filter holds the parents open", async () => {
    await render(<Fixture props={{ defaultFilterState: [{ columnId: "name", operator: "equals", value: "Axe" }] }} />);
    await expect.poll(() => treeCell("Axe")).toBeDefined();
    expect(toggleOf("Alpha")!.disabled).toBe(false);
    expect(toggleOf("Alpha")!.getAttribute("aria-disabled")).toBe("true");
    expect(getComputedStyle(toggleOf("Alpha")!).pointerEvents).not.toBe("none");
    toggleOf("Alpha")!.click();
    expect(treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("true");
    expect(toggleOf("Alpha")!.title).toBe("A filter or search holds this row open. Clear it to close the row.");
    await expect.element(page.getByRole("button", { name: "Collapse Alpha" })).toHaveAccessibleDescription("A filter or search holds this row open. Clear it to close the row.");
  });

  // CDP emulation exists only in Chromium
  it.skipIf(!hasCdp)("stops the chevron turn under reduced motion and draws an outline focus ring in forced colors", async () => {
    await render(<Fixture />);
    await shown();
    const toggle = toggleOf("Alpha")!;
    const chevron = toggle.querySelector("svg")!;
    expect(toggle.hasAttribute("title")).toBe(false);
    expect(getComputedStyle(chevron).transitionProperty).not.toBe("none");
    const emulate = (features: { name: string; value: string }[]) => cdp().send("Emulation.setEmulatedMedia", { features });
    await emulate([
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "forced-colors", value: "active" },
    ]);
    try {
      expect(getComputedStyle(chevron).transitionProperty).toBe("none");
      toggle.focus();
      expect(toggle.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(toggle).outlineStyle).toBe("solid");
      expect(parseFloat(getComputedStyle(toggle).outlineWidth)).toBeGreaterThanOrEqual(2);
    } finally {
      await emulate([
        { name: "prefers-reduced-motion", value: "no-preference" },
        { name: "forced-colors", value: "none" },
      ]);
    }
  });

  it("opens and closes a parent from the cell menu", async () => {
    await render(<Fixture />);
    await shown();
    const rightClick = (element: Element) => {
      const rect = element.getBoundingClientRect();
      element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
    };
    // The menu re-renders the grid, so its items are read from the live document.
    const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => item.textContent ?? "").join("|");
    rightClick(cells("qty").at(-1)!);
    await expect.poll(menuItems).toContain("Copy");
    expect(menuItems()).not.toMatch(/Expand|Collapse/);
    await userEvent.keyboard("{Escape}");
    await expect.poll(menuItems).toBe("");
    rightClick(cells("qty")[0]!);
    await expect.poll(menuItems).toContain("Expand Alpha");
    await userEvent.click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Expand Alpha")!);
    await expect.poll(() => treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("true");
    await expect.poll(menuItems).toBe("");
    rightClick(cells("qty")[0]!);
    await expect.poll(menuItems).toContain("Collapse Alpha");
  });
});

describe("arrow keys in the tree column", () => {
  it("open with ArrowRight, move to the parent and close with ArrowLeft", async () => {
    await render(<Fixture />);
    await shown();
    await userEvent.click(textOf("Alpha"));
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard("{ArrowDown}{ArrowLeft}");
    await expect.poll(activeCell).toBe(treeCell("Alpha"));
    await userEvent.keyboard("{ArrowLeft}");
    await expect.poll(() => treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(activeCell());
  });

  it("mirror under RTL, and the indent grows from the inline start", async () => {
    await render(<Fixture dir="rtl" />);
    await shown();
    await userEvent.click(textOf("Alpha"));
    await userEvent.keyboard("{ArrowLeft}");
    await expect.poll(() => treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("true");
    expect(textOf("Alpha").getBoundingClientRect().right - textOf("Apple").getBoundingClientRect().right).toBeGreaterThan(8);
    const lead = treeCell("Alpha")!.querySelector("[data-grid-tree-lead]")!.getBoundingClientRect();
    expect(lead.left).toBeGreaterThan(textOf("Alpha").getBoundingClientRect().left);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => treeCell("Alpha")!.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("paint parity of the tree cell", () => {
  it("the indent, the spacer, and the toggle box paint nothing that differs from the row and selection layers", async () => {
    await render(<Fixture props={{ rowMarkers: "checkbox", defaultExpanded: { mode: "expanded", ids: [] } }} />);
    await expect.poll(() => cells("name").length).toBe(data.length);
    await settle();
    const grid = document.querySelector<HTMLElement>('[role="treegrid"]')!;
    const checkbox = (name: string) => treeCell(name)!.closest('[role="row"]')!.querySelector<HTMLElement>('[role="checkbox"]')!;
    const states: PaintState[] = [
      { name: "default", apply: () => {} },
      { name: "hovered parent row", apply: () => userEvent.hover(textOf("Apple")) },
      { name: "hovered toggle", apply: () => userEvent.hover(toggleOf("Apple")!) },
      { name: "active tree cell", apply: () => userEvent.click(textOf("Alpha")) },
      {
        name: "range over parents and leaves",
        apply: async () => {
          await userEvent.keyboard("{Shift>}");
          await userEvent.click(cells("qty")[3]!);
          await userEvent.keyboard("{/Shift}");
        },
      },
      { name: "checked leaf", apply: () => userEvent.click(checkbox("Axe")) },
      { name: "checked parent", apply: () => userEvent.click(checkbox("Beta")) },
      { name: "hovered checked parent", apply: () => userEvent.hover(textOf("Beta")) },
      { name: "keyboard focus moved", apply: () => userEvent.keyboard("{ArrowDown}") },
    ];
    // A selected marker paints the selection tint itself: the overlay does not reach the marker column.
    await expectNoPaintMismatch(grid, states, { allow: `${DEFAULT_ALLOW}, [data-grid-marker-cell][data-row-selected]` });
  });
});

describe("a tree toggle paints no frame that differs from both the old and the new state", () => {
  for (const step of ["expand", "collapse"] as const) {
    it(`across a ${step}`, async () => {
      const screen = await render(<Fixture props={step === "collapse" ? { defaultExpanded: { mode: "collapsed", ids: ["a"] } } : {}} />);
      await vi.waitFor(() => expect(sampleGrid().rows).not.toBe(""));
      await settle();
      const before = sampleGrid();
      const toggle = toggleOf("Alpha")!;
      const want = step === "expand" ? "true" : "false";
      const samples = await recordAcross(() => toggle.click(), () => treeCell("Alpha")?.getAttribute("aria-expanded") === want);
      const after = sampleGrid();
      expect(after, "the change landed").not.toEqual(before);
      expect(flashesIn(samples, before, after).slice(0, 3)).toEqual([]);
      await screen.unmount();
    });
  }
});
