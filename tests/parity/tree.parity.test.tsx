import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DataGridBody } from "@/registry/default/blocks/data-grid/data-grid";
import { fullViewOf } from "@/registry/default/blocks/data-grid/store/compute";
import { pageUnitsOf } from "@/registry/default/blocks/data-grid/store/group-pages";
import { EXPANDED } from "@/registry/default/blocks/data-grid/store/group-state";
import { rowIdAtViewRow } from "@/registry/default/blocks/data-grid/store/view-rows";
import { mountMode, type ModeId, type MountOptions, type Mounted, type Row } from "./modes";

const MOUNT: Partial<Record<ModeId, (options: MountOptions) => Promise<Mounted>>> = {
  L: (options) => mountMode("L", options),
  C: (options) => mountMode("C", options),
  API: (options) => mountMode("API", options),
  PC: (options) => mountMode("PC", options),
  SS: (options) => mountMode("SS", options),
  FS: (options) => mountMode("FS", options),
};
const TREE_MODES = Object.keys(MOUNT) as ModeId[];

type TreeRow = Row & { parent: string | null };

const rows: TreeRow[] = [
  { id: "r0", name: "alpha", n: 3, parent: null },
  { id: "r1", name: "apple", n: 1, parent: "r0" },
  { id: "r2", name: "axe", n: 2, parent: "r1" },
  { id: "r3", name: "beta", n: 1, parent: null },
  { id: "r4", name: "banana", n: 4, parent: "r3" },
];

const getParentId = (row: Row) => (row as TreeRow).parent;

const idsOf = (grid: Mounted) => grid.state().viewIndex.map((_, row) => rowIdAtViewRow(grid.state(), row));

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

afterEach(cleanup);

describe.each(TREE_MODES)("tree data in mode %s", (mode) => {
  const mount = (props: Record<string, unknown> = {}) => MOUNT[mode]!({ rows, Child: DataGridBody, props: { getParentId, defaultExpanded: EXPANDED, ...props } });

  it("shows each parent before its children and describes the rows through ARIA", async () => {
    const grid = await mount();
    expect(idsOf(grid)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
    expect(document.querySelector('[role="treegrid"]')).not.toBeNull();
    const shown = [...document.querySelectorAll('[role="row"][data-grid-row-index]')];
    expect(shown.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2", "3", "1", "2"]);
    expect(shown.map((row) => row.getAttribute("aria-setsize"))).toEqual(["2", "1", "1", "2", "1"]);
  });

  it("closes a parent through toggleGroup", async () => {
    const grid = await mount();
    grid.act(() => grid.state().actions.toggleGroup("r0"));
    expect(idsOf(grid)).toEqual(["r0", "r3", "r4"]);
  });

  it("reports a write in a child row through onDataChange and keeps it under its parent", async () => {
    const grid = await mount();
    grid.act(() => void grid.state().actions.updateCells([{ rowId: "r2", columnId: "n", value: 10 }], { source: "paste" }));
    await grid.settle();
    expect(grid.changes.at(-1)?.source).toBe("paste");
    expect(grid.cell("r2", "n")).toBe(10);
    expect(idsOf(grid)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  it("keeps the ancestors of a filter match", async () => {
    const grid = await mount({ defaultExpanded: undefined });
    grid.setFilters([{ columnId: "name", operator: "equals", value: "axe" }]);
    await grid.settle();
    // A server filter leaves the rows to the server; the grid keeps them all and opens the parents.
    expect(idsOf(grid)).toEqual(mode === "FS" ? ["r0", "r1", "r2", "r3", "r4"] : ["r0", "r1", "r2"]);
  });

  it("orders siblings by a sort, and keeps the data order under sortMode server", async () => {
    const grid = await mount();
    grid.setSorts([{ columnId: "n", direction: "asc" }]);
    await grid.settle();
    expect(idsOf(grid)).toEqual(mode === "SS" ? ["r0", "r1", "r2", "r3", "r4"] : ["r3", "r4", "r0", "r1", "r2"]);
  });
});

describe("tree data in mode PC", () => {
  it("pages by root subtrees", async () => {
    const many: TreeRow[] = Array.from({ length: 5 }, (_, i) => [
      { id: `p${i}`, name: `parent ${i}`, n: i, parent: null },
      { id: `p${i}c`, name: `child ${i}`, n: i, parent: `p${i}` },
    ]).flat();
    const grid = await mountMode("PC", { rows: many, Child: DataGridBody, props: { getParentId, defaultExpanded: EXPANDED } });
    expect(pageUnitsOf(fullViewOf(grid.state().viewIndex))).toBe(5);
    expect(idsOf(grid)).toEqual(["p0", "p0c", "p1", "p1c", "p2", "p2c", "p3", "p3c"]);
    grid.goToPage(2);
    await grid.settle();
    expect(idsOf(grid)).toEqual(["p4", "p4c"]);
    expect(document.querySelector('[role="row"][data-grid-row-index]')?.getAttribute("aria-setsize")).toBe("1");
  });
});
