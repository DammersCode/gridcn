import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { RenderBoundary } from "./render-boundary";

type Row = { id: string; a: string; b: string };
const rows: Row[] = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, a: `a${i}`, b: `b${i}` }));
const columns: ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b", renderCell: ({ value }) => String(value) },
];

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// perf guard: a boundary per cell made a cold mount of a plain grid slower than 2.1
describe("CellBoundaryGate", () => {
  it("mounts no boundary per cell while no cell has thrown", () => {
    const renders = vi.spyOn(RenderBoundary.prototype, "render");
    const { container } = render(
      <DataGridProvider defaultData={rows} columns={columns} getRowId={(row) => row.id}>
        <DataGridRoot>
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    expect(container.querySelectorAll('[role="gridcell"]').length).toBe(10);
    expect(renders).not.toHaveBeenCalled();
  });
});
