import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridRawStore, type DataGridStoreState } from "../store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { RenderBoundary } from "./render-boundary";

type Row = { id: string; a: string; b: string; c: boolean };
const rows: Row[] = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, a: `a${i}`, b: `b${i}`, c: i % 2 === 0 }));
const columns: ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "c", header: "C", accessorKey: "c", type: "checkbox" },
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

describe("CellBoundaryGate", () => {
  it("mounts a boundary only around the cells that run render code of the app while no cell has thrown", () => {
    const renders = vi.spyOn(RenderBoundary.prototype, "render");
    const { container } = render(
      <DataGridProvider defaultData={rows} columns={columns} getRowId={(row) => row.id}>
        <DataGridRoot>
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    expect(container.querySelectorAll('[role="gridcell"]').length).toBe(15);
    // column b has renderCell: 5 rows; the built-in text and checkbox cells mount none
    expect(new Set(renders.mock.contexts).size).toBe(5);
  });

  it("keeps an open editor, its typed draft, and its focus when a cell of another row throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("reportError", vi.fn());
    const throwing: ColumnDef<Row, unknown>[] = [columns[0]!, { ...columns[2]!, renderCell: ({ value }) => { if (value === "boom") throw new Error("bad cell"); return String(value); } }];
    let api!: StoreApi<DataGridStoreState>;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const { container } = render(
      <DataGridProvider defaultData={rows} columns={throwing} getRowId={(row) => row.id}>
        <Probe />
        <DataGridRoot>
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    act(() => api.getState().actions.startEditing({ rowId: "r0", columnId: "a" }));
    const input = container.querySelector<HTMLInputElement>('[data-editing] input')!;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "draft" } });
    act(() => api.getState().actions.updateCells([{ rowId: "r3", columnId: "b", value: "boom" }], { source: "stream" }));
    expect(container.querySelector('[data-grid-row-index="3"] [data-column-id="b"]')?.textContent).toBe("Could not show this value.");
    const after = container.querySelector<HTMLInputElement>('[data-editing] input');
    expect(after?.value).toBe("draft");
    expect(document.activeElement).toBe(after);
    vi.unstubAllGlobals();
  });

  // url is built in, so its cell has no boundary of its own; its options.label throw reaches the gate of its row
  const urlColumn = { id: "u", header: "U", accessorKey: "a", type: "url", options: { label: (url: string) => { if (url === "boom") throw new Error("bad label"); return url; } } } as unknown as ColumnDef<Row, unknown>;

  function mountUrl() {
    let api!: StoreApi<DataGridStoreState>;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const view = render(
      <DataGridProvider defaultData={rows} columns={[columns[0]!, urlColumn]} getRowId={(row) => row.id}>
        <Probe />
        <DataGridRoot>
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    return { ...view, api: () => api };
  }

  it("catches a throw of a built-in cell at the gate and shows the label in that cell only", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("reportError", vi.fn());
    const { container, api } = mountUrl();
    act(() => api().getState().actions.updateCells([{ rowId: "r2", columnId: "u", value: "boom" }], { source: "stream" }));
    const cells = [...container.querySelectorAll('[role="gridcell"][data-column-id="u"]')].map((cell) => cell.textContent);
    expect(cells).toEqual(["a0", "a1", "Could not show this value.", "a3", "a4"]);
    vi.unstubAllGlobals();
  });

  it("keeps an editor of another row when a built-in cell throws after mount", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("reportError", vi.fn());
    const { container, api } = mountUrl();
    act(() => api().getState().actions.startEditing({ rowId: "r0", columnId: "a" }));
    const input = container.querySelector<HTMLInputElement>("[data-editing] input")!;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "draft" } });
    act(() => api().getState().actions.updateCells([{ rowId: "r3", columnId: "u", value: "boom" }], { source: "stream" }));
    expect(container.querySelector('[data-grid-row-index="3"] [data-column-id="u"]')?.textContent).toBe("Could not show this value.");
    const after = container.querySelector<HTMLInputElement>("[data-editing] input");
    expect(after?.value).toBe("draft");
    expect(document.activeElement).toBe(after);
    vi.unstubAllGlobals();
  });
});
