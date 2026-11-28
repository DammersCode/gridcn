import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type ColumnDef, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { multiSelectCellType } from "../multi-select-cell-type";
import type { MultiSelectOptions, MultiSelectValue } from "../multi-select-model";
import "@/app/global.css";

type Row = { id: string; tags: MultiSelectValue };

const labels = ["Accessibility", "Backend", "Documentation", "Performance", "Security"];
const rows: Row[] = [
  { id: "r1", tags: labels },
  { id: "r2", tags: ["Accessibility"] },
];

const columnsOf = (options: MultiSelectOptions): readonly ColumnDef<Row, unknown>[] => [{ id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options, width: 240 }];

async function setup(options: MultiSelectOptions = { choices: labels }) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ width: 900, height: 300 }}>
      <DataGrid ref={apiRef} defaultData={rows} columns={columnsOf(options)} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
    </div>,
  );
  return { resize: (width: number) => apiRef.current!.store.getState().actions.setColumnWidth("tags", width) };
}

const cell = (row = 0) => document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="tags"]')[row]!;
const chips = (row = 0) => [...cell(row).querySelectorAll<HTMLElement>('[data-slot="choice-chip"]')];
const more = () => cell().querySelector<HTMLElement>('[data-slot="chip-overflow"]');
const truncated = (chip: HTMLElement) => chip.querySelector("bdi")!.scrollWidth > chip.querySelector("bdi")!.clientWidth;

/** Every shown chip is whole and inside the cell, and `+N` counts the rest. */
async function expectWholeChips(count: number, values: readonly string[] = labels) {
  await expect.poll(() => chips().length).toBe(count);
  expect(chips().map(truncated)).toEqual(chips().map(() => false));
  const edge = cell().getBoundingClientRect().right;
  for (const el of [...chips(), ...(more() ? [more()!] : [])]) expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
  expect(more()?.textContent ?? null).toBe(count < labels.length ? `+${labels.length - count}` : null);
  expect(cell().querySelector(".sr-only")?.textContent ?? "").toBe(values.slice(count).join(", "));
}

describe("multiSelect chips fit the column", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--radius");
    document.documentElement.style.removeProperty("font-size");
  });

  it.each([
    ["the default theme", "", ""],
    ["a round theme with a larger base font", "1rem", "20px"],
  ])("keeps whole chips and counts the rest as the column resizes, in %s", async (_name, radius, fontSize) => {
    if (radius) document.documentElement.style.setProperty("--radius", radius);
    if (fontSize) document.documentElement.style.fontSize = fontSize;
    const { resize } = await setup();

    resize(800);
    await expectWholeChips(labels.length);
    const widths = chips().map((chip) => chip.getBoundingClientRect().width);

    resize(320);
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    const narrow = chips().length;
    expect(narrow).toBeGreaterThanOrEqual(1);
    await expectWholeChips(narrow);
    expect(chips().map((chip) => chip.getBoundingClientRect().width)).toEqual(widths.slice(0, narrow));

    resize(800);
    await expectWholeChips(labels.length);
  });

  it("shortens only a lone chip that does not fit", async () => {
    const { resize } = await setup();
    resize(80);
    await expect.poll(() => chips().length).toBe(1);
    expect(truncated(chips()[0]!)).toBe(true);
    expect(more()?.textContent).toBe("+4");
    expect(more()!.getBoundingClientRect().right).toBeLessThanOrEqual(cell().getBoundingClientRect().right);
  });

  it("follows a flex column when only the grid gets narrower", async () => {
    await render(
      <div data-testid="frame" style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={rows} columns={[{ ...columnsOf({ choices: labels })[0]!, flex: 1 } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>,
    );
    await expectWholeChips(labels.length);
    document.querySelector<HTMLElement>('[data-testid="frame"]')!.style.width = "320px";
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    await expectWholeChips(chips().length);
  });

  it("fits again when only the labels of the choices change", async () => {
    const short = labels.map((value) => ({ value, label: value.slice(0, 2) }));
    const grid = (choices: MultiSelectOptions["choices"]) => (
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={rows} columns={[{ ...columnsOf({ choices })[0]!, width: 320 } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>
    );
    const screen = await render(grid(short));
    await expect.poll(() => chips().length).toBe(labels.length);
    await screen.rerender(grid(labels));
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    await expectWholeChips(chips().length);
  });

  it("fits whole chips inside a scaled parent, such as a dialog that zooms in", async () => {
    await render(
      <div data-testid="frame" style={{ width: 900, height: 300, transform: "scale(0.7)", transformOrigin: "top left" }}>
        <DataGrid defaultData={rows} columns={[{ ...columnsOf({ choices: labels })[0]!, width: 320 } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>,
    );
    await expect.poll(() => more()?.textContent).toBeDefined();
    document.querySelector<HTMLElement>('[data-testid="frame"]')!.style.transform = "none";
    await expectWholeChips(chips().length);
  });

  it("paints no +N in the server HTML, before the cell knows what fits", () => {
    const html = renderToString(
      <DataGrid defaultData={rows} columns={columnsOf({ choices: labels })} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />,
    );
    const overflow = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll('[data-slot="chip-overflow"]')];
    expect(overflow.length).toBeGreaterThan(0);
    expect(overflow.filter((el) => !el.classList.contains("invisible"))).toEqual([]);
  });

  it("reserves the longest +N text, such as a longer form for one hidden value", async () => {
    const moreCount = (count: number) => (count === 5 ? "+5" : `and ${count} more labels here`);
    const { resize } = await setup({ choices: labels, labels: { moreCount } });
    for (const width of [300, 330, 360]) {
      resize(width);
      await expect.poll(() => Math.round(cell().getBoundingClientRect().width)).toBe(width);
      for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(more()).not.toBeNull();
      expect(more()!.getBoundingClientRect().right).toBeLessThanOrEqual(cell().getBoundingClientRect().right + 0.5);
    }
  });

  it("fits again when the root font size changes after the mount", async () => {
    const { resize } = await setup();
    const initial = chips().length;
    resize(360);
    await expect.poll(() => chips().length).toBeGreaterThan(initial);
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    const before = chips().length;
    document.documentElement.style.fontSize = "24px";
    await expect.poll(() => chips().length).toBeLessThan(before);
    await expectWholeChips(chips().length);
  });

  it("measures no chip again when a cell with a known fit mounts a second time", async () => {
    const mount = () => render(
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={rows} columns={columnsOf({ choices: labels })} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>,
    );
    const first = await mount();
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    const fitted = chips().length;
    await first.unmount();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await mount();
    await expect.poll(() => chips().length).toBe(fitted);
    expect(measured.mock.contexts.filter((el) => (el as Element).matches('[data-slot="choice-chip"]'))).toEqual([]);
    measured.mockRestore();
    expect(more()?.textContent).toBe(`+${labels.length - fitted}`);
  });

  const mountGrid = (fontFamily?: string) =>
    render(
      <div style={{ width: 900, height: 300, fontFamily }}>
        <DataGrid defaultData={rows} columns={[{ ...columnsOf({ choices: labels })[0]!, width: 320 } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>,
    );

  it("fits anew in a grid with another font, although the texts and the box size are the same", async () => {
    const first = await mountGrid("sans-serif");
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    await first.unmount();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await mountGrid("Courier New, monospace");
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(measured.mock.contexts.some((el) => (el as Element).matches('[data-slot="choice-chip"]'))).toBe(true);
    measured.mockRestore();
    await expectWholeChips(chips().length);
  });

  it("keeps no fit that it measured while a web font was still loading", async () => {
    const status = vi.spyOn(document.fonts, "status", "get").mockReturnValue("loading");
    const first = await mountGrid("serif");
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    await first.unmount();
    status.mockRestore();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await mountGrid("serif");
    await expect.poll(() => chips().length).toBeLessThan(labels.length);
    expect(measured.mock.contexts.some((el) => (el as Element).matches('[data-slot="choice-chip"]'))).toBe(true);
    measured.mockRestore();
  });

  it("reserves the +N text of the count that maxChips leaves hidden", async () => {
    const moreCount = (count: number) => (count === 3 ? "and three more labels in this cell" : `+${count}`);
    const { resize } = await setup({ choices: labels, maxChips: 2, labels: { moreCount } });
    resize(270);
    await expect.poll(() => Math.round(cell().getBoundingClientRect().width)).toBe(270);
    for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect([chips().length, more()!.textContent, Math.max(0, Math.round(more()!.getBoundingClientRect().right - cell().getBoundingClientRect().right))]).toEqual([expect.any(Number), expect.any(String), 0]);
  });

  const chipRectReads = (spy: { mock: { contexts: unknown[] } }) => spy.mock.contexts.filter((el) => (el as Element).matches('[data-slot="choice-chip"]')).length;
  const frames = async () => {
    for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
  };

  it("measures no chip for a new combination of labels that it has measured", async () => {
    const grid = (tags: MultiSelectValue) => (
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={[{ id: "r1", tags }]} columns={[{ ...columnsOf({ choices: labels })[0]!, width: 300 } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>
    );
    const first = await render(grid(labels));
    await frames();
    await first.unmount();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await render(grid([...labels].reverse()));
    await frames();
    expect(chipRectReads(measured)).toBe(0);
    measured.mockRestore();
    await expectWholeChips(chips().length, [...labels].reverse());
  });

  it("measures no chip again for columns of different widths with the same values", async () => {
    const columns = [
      { id: "wide", header: "Wide", accessorKey: "tags", type: "multiSelect", options: { choices: labels }, width: 340 },
      { id: "slim", header: "Slim", accessorKey: "tags", type: "multiSelect", options: { choices: labels }, width: 220 },
    ] as unknown as readonly ColumnDef<Row, unknown>[];
    const grid = () => (
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={[{ id: "r1", tags: labels }, { id: "r2", tags: labels }]} columns={columns} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>
    );
    const shown = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id]')].map((el) => el.querySelectorAll('[data-slot="choice-chip"]').length);
    const first = await render(grid());
    await frames();
    const fitted = shown();
    await first.unmount();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await render(grid());
    await frames();
    expect(shown()).toEqual(fitted);
    expect(chipRectReads(measured)).toBe(0);
    measured.mockRestore();
  });

  it("keeps the widths of an uppercase column away from a column in normal case", async () => {
    const column = (cellClassName?: string) => [{ ...columnsOf({ choices: labels })[0]!, width: 360, cellClassName } as ColumnDef<Row, unknown>];
    const grid = (cellClassName?: string) => (
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={rows} columns={column(cellClassName)} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>
    );
    const plain = await render(grid());
    await frames();
    const inNormalCase = chips().length;
    await plain.unmount();
    const upper = await render(grid("uppercase"));
    await frames();
    // the cell must not count with the widths of the normal case
    await expectWholeChips(chips().length);
    await upper.unmount();
    await render(grid());
    await frames();
    expect(chips()).toHaveLength(inNormalCase);
    await expectWholeChips(inNormalCase);
  });

  it("measures no chip again for a lone shortened chip, whose count is always one", async () => {
    const grid = () => (
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={[{ id: "r1", tags: ["A very long label that no narrow column can show whole"] }]} columns={[{ ...columnsOf({ choices: ["A very long label that no narrow column can show whole"] })[0]!, id: "lone", width: 120 } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>
    );
    const lone = () => [...document.querySelectorAll<HTMLElement>('[data-column-id="lone"] [data-slot="choice-chip"]')];
    const first = await render(grid());
    await frames();
    await first.unmount();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await render(grid());
    await frames();
    expect(lone()).toHaveLength(1);
    expect(truncated(lone()[0]!)).toBe(true);
    expect(chipRectReads(measured)).toBe(0);
    measured.mockRestore();
  });

  it("keeps no width of any shortened chip, also when two labels are wider than the column", async () => {
    const long = ["The first label that no narrow column can show whole", "The second label that no narrow column can show whole"];
    const grid = (tags: MultiSelectValue, width: number) => (
      <div style={{ width: 900, height: 300 }}>
        <DataGrid defaultData={[{ id: "r1", tags }, { id: "r2", tags: ["Tiny"] }]} columns={[{ ...columnsOf({ choices: [...long, "Tiny"] })[0]!, id: "long", width } as ColumnDef<Row, unknown>]} getRowId={(r) => r.id} cellTypes={{ multiSelect: multiSelectCellType }} />
      </div>
    );
    const first = await render(grid(long, 130));
    await frames();
    await first.unmount();
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await render(grid([long[0]!, "Tiny"], 130));
    await frames();
    // neither long width is known, so the cell with one of them measures again
    expect(chipRectReads(measured)).toBeGreaterThan(0);
    measured.mockRestore();
  });

  it("shows at most maxChips, also in a wide column", async () => {
    const { resize } = await setup({ choices: labels, maxChips: 2 });
    resize(800);
    await expectWholeChips(2);
  });
});
