import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu } from "./data-grid-context-menu";
import "@/app/global.css";

type Row = { id: string };
const columns = defineColumns<Row>()([{ id: "id", header: "ID", accessorKey: "id", type: "text", width: 120 }]);
const data: Row[] = Array.from({ length: 500 }, (_, i) => ({ id: `row-${i}` }));

function Grid() {
  return (
    <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id}>
      <DataGridContextMenu>
        <DataGridRoot aria-label="Rows" className="min-h-0 flex-1">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridContextMenu>
    </DataGridProvider>
  );
}

describe("DataGridContextMenu layout", () => {
  it("passes a bounded flex column height on to the grid root", async () => {
    const view = await render(
      <div style={{ height: 300, display: "flex", flexDirection: "column" }}>
        <Grid />
      </div>,
    );
    const grid = view.container.querySelector<HTMLElement>('[role="grid"]')!;
    await expect.poll(() => grid.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(grid.hasAttribute("data-grid-unbounded")).toBe(false);
    expect(grid.getBoundingClientRect().height).toBeLessThanOrEqual(300);
  });

  it("keeps the full width in a block parent", async () => {
    const view = await render(
      <div style={{ width: 400, height: 300 }}>
        <Grid />
      </div>,
    );
    const grid = view.container.querySelector<HTMLElement>('[role="grid"]')!;
    await expect.poll(() => grid.getBoundingClientRect().width).toBe(400);
  });
});
