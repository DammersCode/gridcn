import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
} from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; city: string };
const data: Row[] = Array.from({ length: 4 }, (_, i) => ({
  id: `r${i}`,
  name: `Name ${i}`,
  city: `City ${i}`,
}));

async function mount(pin?: "end") {
  const opened: string[] = [];
  const phases: string[] = [];
  const renders = { count: 0 };
  const columns = defineColumns<Row>()([
    { id: "name", header: "Name", accessorKey: "name", width: 140 },
    { id: "city", header: "City", accessorKey: "city", width: 140 },
    {
      id: "actions",
      header: "Actions",
      accessorFn: () => "",
      readOnly: true,
      selectable: false,
      width: 150,
      ...(pin ? { pin } : {}),
      renderCell: ({ rowId }) => (
        <span className="flex gap-1">
          <button type="button" onClick={() => opened.push(`open ${rowId}`)}>
            Open
          </button>
          <button type="button" onClick={() => opened.push(`export ${rowId}`)}>
            Export
          </button>
        </span>
      ),
    },
  ] as const);
  await render(
    <main>
      <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} onSelectionChange={(_selection, details) => phases.push(details.phase)}>
        <DataGridRoot
          className="h-75 w-150"
          aria-label="Actions"
          getRowClassName={() => {
            renders.count++;
            return undefined;
          }}
        >
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </main>,
  );
  await vi.waitFor(() => expect(cell(0, "name")).toBeTruthy());
  return { opened, renders, phases };
}

const cell = (row: number, columnId: string) =>
  document.querySelector<HTMLElement>(
    `[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][data-column-id="${columnId}"]`,
  );
const button = (row: number, name: "Open" | "Export") =>
  [...(cell(row, "actions")?.querySelectorAll("button") ?? [])].find(
    (b) => b.textContent === name,
  ) ?? null;
const activeColumnId = () =>
  document.querySelector<HTMLElement>('[role="gridcell"][data-active]')
    ?.dataset["columnId"];

describe("an action column (selectable: false)", () => {
  it.each([
    ["in place", undefined],
    ["pinned to the end", "end" as const],
  ])(
    "%s: a button click runs the button and leaves the active cell",
    async (_name, pin) => {
      const { opened, renders } = await mount(pin);
      await userEvent.click(cell(1, "name")!);
      await vi.waitFor(() => expect(activeColumnId()).toBe("name"));
      renders.count = 0;
      await userEvent.click(button(2, "Export")!);
      expect(opened).toEqual(["export r2"]);
      expect(cell(1, "name")!.hasAttribute("data-active")).toBe(true);
      expect(cell(2, "actions")!.hasAttribute("data-active")).toBe(false);
      expect(renders.count).toBe(0);
    },
  );

  it("arrows skip it, and Tab from the active cell reaches the row's buttons", async () => {
    await mount();
    await userEvent.click(cell(0, "name")!);
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await vi.waitFor(() => expect(activeColumnId()).toBe("city"));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(button(0, "Open"));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(button(0, "Export"));
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(cell(0, "city"));
  });

  it("Escape from a clicked button returns the focus to the active cell", async () => {
    await mount();
    await userEvent.click(cell(3, "city")!);
    await userEvent.click(button(1, "Open")!);
    expect(document.activeElement).toBe(button(1, "Open"));
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(cell(3, "city"));
  });

  it("a press on its padding leaves the next arrow keys reporting the end phase", async () => {
    const { phases } = await mount();
    await userEvent.click(cell(0, "city")!);
    await userEvent.click(cell(0, "actions")!, { position: { x: 145, y: 5 } });
    phases.length = 0;
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await vi.waitFor(() => expect(phases).toHaveLength(2));
    expect(phases).toEqual(["end", "end"]);
  });

  it("select all leaves it out of the range, so its cells are not selected", async () => {
    await mount();
    await userEvent.click(cell(0, "name")!);
    await userEvent.keyboard("{Control>}a{/Control}{Control>}a{/Control}");
    await vi.waitFor(() =>
      expect(cell(3, "city")!.getAttribute("aria-selected")).toBe("true"),
    );
    expect(
      document.querySelectorAll('[data-column-id="actions"][aria-selected]'),
    ).toHaveLength(0);
  });

  it("has zero axe violations with a range next to it", async () => {
    await mount();
    await userEvent.click(cell(0, "name")!);
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowRight}{/Shift}");
    const results = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
