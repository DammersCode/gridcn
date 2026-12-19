import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode, useState } from "react";
import axe from "axe-core";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, type HeaderEndRenderer } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; done: boolean };

const columns = [
  { id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 160 },
  { id: "done", header: "Done", accessorKey: "done" as const, type: "checkbox" as const, width: 90 },
];

const renderHeaderEnd: HeaderEndRenderer = ({ addColumn, label }) =>
  addColumn ? (
    <button type="button" aria-label={label} onClick={addColumn}>
      +
    </button>
  ) : null;

const iconOnly: HeaderEndRenderer = () => (
  <button type="button" aria-label="Add column">
    <svg aria-hidden="true" width="12" height="12" />
  </button>
);

type HostProps = { rows: number; onRowRender: (viewRowIndex: number) => void; headerEnd?: HeaderEndRenderer; grouped?: boolean };

function Host({ rows, onRowRender, headerEnd = renderHeaderEnd, grouped = false }: HostProps) {
  const [data, setData] = useState<readonly Row[]>(() => Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, done: false })));
  return (
    <main>
      <DataGridProvider
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        rowMarkers="checkbox"
        spareRow
        createRow={() => ({ id: `n${data.length}`, name: "", done: false })}
        columnActions={{ insert: () => {} }}
        columnGroups={grouped ? [{ id: "g", header: "Group", children: ["name", "done"] }] : undefined}
        onDataChange={(next) => setData(next)}
      >
        <DataGridRoot
          className="h-75 w-150"
          aria-label="Spare row"
          renderHeaderEnd={headerEnd}
          getRowClassName={({ viewRowIndex }) => {
            onRowRender(viewRowIndex);
            return undefined;
          }}
        >
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </main>
  );
}

const spare = () => document.querySelector<HTMLElement>("[data-spare-row]");
const spareCell = (col: number) => spare()?.querySelectorAll<HTMLElement>('[role="gridcell"][aria-colindex]')[col] ?? null;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// a click on the spare row adds a row, so the cursor reaches it by keyboard: the last row, then one step down
async function toSpare() {
  await userEvent.click(document.querySelector<HTMLElement>('[role="row"][aria-rowindex="2"] [role="gridcell"][data-column-id="name"]')!);
  await userEvent.keyboard("{Control>}{End}{/Control}{Home}{ArrowDown}");
  await vi.waitFor(() => expect(spareCell(0)?.hasAttribute("data-active")).toBe(true));
}

async function mount(rows = 3, extra: Pick<HostProps, "headerEnd" | "grouped"> = {}) {
  const renders = { count: 0 };
  await render(
    <StrictMode>
      <Host rows={rows} onRowRender={() => renders.count++} {...extra} />
    </StrictMode>,
  );
  await vi.waitFor(() => expect(spare()).toBeTruthy());
  return renders;
}

async function violations(): Promise<string> {
  const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`).join("\n");
}

describe("spare row and header end slot accessibility", () => {
  it("has zero axe violations with the spare row and the header end slot", async () => {
    await mount();
    expect(document.querySelector('[data-grid-header-end][role="gridcell"]')).toBeTruthy();
    expect(await violations()).toBe("");
  });

  it.each([
    ["an icon-only button", iconOnly],
    ["nothing", () => null],
  ])("has zero axe violations when the header end slot renders %s", async (_name, headerEnd) => {
    await mount(3, { headerEnd });
    expect(document.querySelector("[data-grid-header-end]")).toBeTruthy();
    expect(await violations()).toBe("");
  });

  it("puts the header end slot after the group headers in the tab order", async () => {
    await mount(3, { grouped: true });
    const group = document.querySelector("[data-grid-group-header]")!;
    const end = document.querySelector("[data-grid-header-end]")!;
    expect(group.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has zero axe violations with the spare row editor open", async () => {
    await mount();
    await toSpare();
    await userEvent.keyboard("x");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
    expect(await violations()).toBe("");
  });

  it("takes the first row of an empty grid by keyboard alone", async () => {
    await mount(0);
    document.querySelector<HTMLElement>('[role="grid"]')!.focus();
    await vi.waitFor(() => expect(spareCell(0)?.hasAttribute("data-active")).toBe(true));
    await userEvent.keyboard("x{Enter}");
    await vi.waitFor(() => expect(document.querySelectorAll('[data-grid-rows-canvas] [role="row"]')).toHaveLength(1));
  });

  it("marks the active spare cell as selected", async () => {
    await mount();
    await toSpare();
    await vi.waitFor(() => expect(spareCell(0)?.getAttribute("aria-selected")).toBe("true"));
    expect(spareCell(1)!.hasAttribute("aria-selected")).toBe(false);
  });

  it("counts the spare row in aria-rowcount and gives it the last aria-rowindex", async () => {
    await mount(3);
    const grid = document.querySelector('[role="grid"]')!;
    // one header row, three data rows, the spare row
    expect(grid.getAttribute("aria-rowcount")).toBe("5");
    expect(spare()!.getAttribute("aria-rowindex")).toBe("5");
    const indexes = [...document.querySelectorAll('[role="row"][aria-rowindex]')].map((r) => Number(r.getAttribute("aria-rowindex")));
    expect(new Set(indexes).size).toBe(indexes.length);
  });
});

describe("rows re-rendered on the spare row", () => {
  it("moving along it and typing into it re-render no data row, also under StrictMode", async () => {
    const renders = await mount(50);
    await toSpare();
    // the first key scrolls the rows above it to the end, which mounts them once
    await userEvent.keyboard("{ArrowRight}");
    await vi.waitFor(() => expect(spareCell(1)?.hasAttribute("data-active")).toBe(true));
    await frame();
    const before = renders.count;
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}{ArrowLeft}");
    await frame();
    expect(renders.count - before, "arrow keys").toBe(0);
    await userEvent.keyboard("abc");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
    await frame();
    expect(renders.count - before, "typing").toBe(0);
    await userEvent.keyboard("{Escape}");
    await frame();
    expect(renders.count - before, "escape").toBe(0);
  });
});
