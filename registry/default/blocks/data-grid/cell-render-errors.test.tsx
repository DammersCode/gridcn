import { act, cleanup, render } from "@testing-library/react";
import { Component, lazy, StrictMode, Suspense, use, useState, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "./data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "./store";
import { textCellType } from "./cell-types/cell-types";
import type { CellType } from "./types";
import { isColumnReadOnly } from "./store/compute";
import { detailRows } from "./detail-rows";

type Row = { id: string; name: string; n: number };
const FALLBACK = "Could not show this value.";
const boom = new Error("bad cell");
const rows: Row[] = [
  { id: "r0", name: "N0", n: 1 },
  { id: "r1", name: "N1", n: 2 },
];

class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? "app fallback" : this.props.children;
  }
}

function Throws(): ReactNode {
  throw boom;
}

let reportError: ReturnType<typeof vi.fn>;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => await Promise.resolve());

type Extra = Record<string, unknown> | undefined;
function Grid({ columns, cellTypes, onProbe, provider, root }: { columns: ColumnDef<Row, unknown>[]; cellTypes?: Record<string, CellType> | undefined; onProbe?: ((api: StoreApi<DataGridStoreState>) => void) | undefined; provider?: Extra; root?: Extra }): ReactNode {
  function Probe() {
    onProbe?.(useDataGridStoreApi());
    return null;
  }
  return (
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(row: Row) => row.id} cellTypes={cellTypes} {...provider}>
      <Probe />
      <DataGridRoot aria-label="Rows" {...root}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

function mount(columns: ColumnDef<Row, unknown>[], { cellTypes, strict = false, provider, root }: { cellTypes?: Record<string, CellType>; strict?: boolean; provider?: Extra; root?: Extra } = {}) {
  let api!: StoreApi<DataGridStoreState>;
  const tree = (
    <AppBoundary>
      <Grid columns={columns} cellTypes={cellTypes} onProbe={(a) => (api = a)} provider={provider} root={root} />
    </AppBoundary>
  );
  const { container } = render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  const cell = (rowId: string, columnId: string) => {
    const rowIndex = rows.findIndex((r) => r.id === rowId);
    return container.querySelector<HTMLElement>(`[data-grid-row-index="${rowIndex}"] [role="gridcell"][data-column-id="${columnId}"]`);
  };
  const write = (rowId: string, columnId: string, value: unknown) => act(() => api.getState().actions.commitCellValue({ rowId, columnId }, value));
  return { api: () => api.getState(), container, cell, write, grids: () => container.querySelectorAll('[role="grid"], [role="treegrid"]').length };
}

const throwOn99: ColumnDef<Row, unknown>["renderCell"] = ({ value }) => {
  if (value === 99) throw boom;
  return String(value);
};
const columnsWith = (n: Partial<ColumnDef<Row, unknown>>): ColumnDef<Row, unknown>[] => [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "n", header: "N", accessorKey: "n", type: "number", ...n } as ColumnDef<Row, unknown>,
];

describe("a consumer render throw stays inside its cell", () => {
  it("keeps the grid and its uncontrolled data when renderCell throws, shows the label in the gridcell, and reports the first throw of the grid", async () => {
    const onError = vi.fn();
    const grid = mount(columnsWith({ renderCell: throwOn99 }), { provider: { onError } });
    grid.write("r0", "name", "edited");
    grid.write("r1", "n", 99);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r0", "name")?.textContent).toBe("edited");
    const failed = grid.cell("r1", "n")!;
    expect(failed.getAttribute("role")).toBe("gridcell");
    expect(failed.getAttribute("aria-colindex")).toBe("2");
    expect(failed.textContent).toBe(FALLBACK);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
    grid.write("r0", "n", 99);
    await flush();
    expect(grid.cell("r0", "n")?.textContent).toBe(FALLBACK);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    // React logs each throw that a boundary catches; the grid prints nothing of its own
    expect(vi.mocked(console.error).mock.calls.every((call) => call.includes(boom))).toBe(true);
  });

  it("lets the throw reach the app's boundary with enableCellErrorBoundary={false}", async () => {
    const grid = mount(columnsWith({ renderCell: throwOn99 }), { root: { enableCellErrorBoundary: false } });
    grid.write("r1", "n", 99);
    expect(grid.grids()).toBe(0);
    expect(grid.container.textContent).toBe("app fallback");
    await flush();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("keeps a component throw out of the grid's report with enableCellErrorBoundary={false}", async () => {
    const grid = mount(columnsWith({ renderCell: ({ value }) => (value === 99 ? <Throws /> : String(value)) }), { root: { enableCellErrorBoundary: false } });
    grid.write("r1", "n", 99);
    expect(grid.container.textContent).toBe("app fallback");
    await flush();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("runs a renderCell that calls a hook, as in 2.1", () => {
    const grid = mount(columnsWith({ renderCell: ({ value }) => `${useState("v")[0]}${String(value)}` }));
    expect(grid.cell("r0", "n")?.textContent).toBe("v1");
  });

  describe("a render function with its own state", () => {
    let setText = (_text: string): void => {};
    const withState = (ctx: { rowId: string }) => {
      const [text, set] = useState("v");
      if (ctx.rowId === "r0") setText = set;
      return `${text}${ctx.rowId}`;
    };

    it("renders a renderCell again when its state changes", () => {
      const grid = mount(columnsWith({ renderCell: withState }));
      act(() => setText("w"));
      expect(grid.cell("r0", "n")?.textContent).toBe("wr0");
    });

    it("renders a renderMarker again when its state changes", () => {
      const grid = mount(columnsWith({}), { provider: { rowMarkers: "number" }, root: { renderMarker: withState } });
      act(() => setText("w"));
      expect(grid.container.querySelector("[data-grid-marker-cell]")?.textContent).toBe("wr0");
    });

    it("renders a renderDetail again when its state changes", () => {
      const grid = mount(columnsWith({}), { provider: { detail: detailRows, renderDetail: (ctx: { rowId: string }) => <b data-testid="detail">{withState(ctx)}</b>, defaultDetailExpanded: { mode: "collapsed", ids: ["r0"] } } });
      act(() => setText("w"));
      expect(grid.container.querySelector('[data-testid="detail"]')?.textContent).toBe("wr0");
    });
  });

  it("keeps the grid when renderCell throws after it calls fewer hooks than before", () => {
    const grid = mount(columnsWith({ renderCell: ({ value }) => {
      if (value === 99) throw boom;
      return `${useState("v")[0]}${String(value)}`;
    } }));
    grid.write("r1", "n", 99);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r1", "n")?.textContent).toBe(FALLBACK);
    grid.write("r1", "n", 3);
    expect(grid.cell("r1", "n")?.textContent).toBe("v3");
  });

  it("keeps a failed cell whose value is NaN", () => {
    const grid = mount([{ id: "n", header: "N", accessorFn: (row: Row) => (row.id === "r1" ? Number.NaN : row.n), renderCell: ({ value }) => (Number.isNaN(value) ? <Throws /> : String(value)) } as ColumnDef<Row, unknown>]);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r1", "n")?.textContent).toBe(FALLBACK);
  });

  it("renders the cell again when its value changes", () => {
    const grid = mount(columnsWith({ renderCell: throwOn99 }));
    grid.write("r1", "n", 99);
    grid.write("r1", "n", 3);
    expect(grid.cell("r1", "n")?.textContent).toBe("3");
  });

  it("catches a component that renderCell returns", async () => {
    const grid = mount(columnsWith({ renderCell: ({ value }) => (value === 99 ? <Throws /> : String(value)) }));
    grid.write("r1", "n", 99);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r1", "n")?.textContent).toBe(FALLBACK);
    grid.write("r1", "n", 4);
    expect(grid.cell("r1", "n")?.textContent).toBe("4");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("catches a custom cell type's Cell", async () => {
    const boomType = { ...textCellType, Cell: ({ value }: { value: unknown }) => (value === "x" ? <Throws /> : String(value)) } as unknown as CellType;
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", type: "boom" } as unknown as ColumnDef<Row, unknown>], { cellTypes: { boom: boomType } });
    grid.write("r1", "name", "x");
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r1", "name")?.textContent).toBe(FALLBACK);
    expect(grid.cell("r0", "name")?.textContent).toBe("N0");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it.each<[string, () => ReturnType<typeof mount>]>([
    ["renderCell", () => mount(columnsWith({ renderCell: throwOn99 }))],
    ["a cell type's Cell", () => mount(columnsWith({ type: "boom" }), { cellTypes: { boom: { ...textCellType, Cell: ({ value }: { value: unknown }) => (value === 99 ? <Throws /> : String(value)) } as unknown as CellType } })],
  ])("mounts the Editor of a cell whose %s threw, and shows the label again after a cancel", (_name, mountGrid) => {
    const grid = mountGrid();
    grid.write("r1", "n", 99);
    expect(grid.cell("r1", "n")?.textContent).toBe(FALLBACK);
    act(() => grid.api().actions.startEditing({ rowId: "r1", columnId: "n" }));
    expect(grid.cell("r1", "n")?.querySelector("input")).not.toBeNull();
    act(() => grid.api().actions.cancelEditing());
    expect(grid.cell("r1", "n")?.querySelector("input")).toBeNull();
    expect(grid.cell("r1", "n")?.textContent).toBe(FALLBACK);
  });

  it("stays clean under StrictMode", async () => {
    const grid = mount(columnsWith({ renderCell: throwOn99 }), { strict: true });
    grid.write("r1", "n", 99);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r1", "n")?.textContent).toBe(FALLBACK);
    await flush();
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.error).mock.calls.every((call) => call.includes(boom))).toBe(true);
  });
});

describe("row-level render slots inside a gridcell", () => {
  it("shows the built-in marker content when renderMarker throws for a row", async () => {
    const renderMarker = ({ rowId }: { rowId: string }) => (rowId === "r1" ? <Throws /> : <i>{rowId}</i>);
    const grid = mount(columnsWith({}), { provider: { rowMarkers: "number" }, root: { renderMarker } });
    expect(grid.grids()).toBe(1);
    const markers = [...grid.container.querySelectorAll("[data-grid-marker-cell]")].map((m) => m.textContent);
    expect(markers).toEqual(["r0", "2"]);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it.each([
    ["after it takes the drag handle", true],
    ["before it takes the drag handle", false],
  ])("keeps one drag handle when renderMarker throws %s", (_name, takesHandle) => {
    const renderMarker = (ctx: { rowId: string; reorderHandleProps?: unknown }) => {
      if (takesHandle) void ctx.reorderHandleProps;
      if (ctx.rowId === "r1") throw boom;
      return <i>{ctx.rowId}</i>;
    };
    const grid = mount(columnsWith({}), { provider: { rowMarkers: "reorder-number" }, root: { renderMarker } });
    const failed = grid.container.querySelectorAll("[data-grid-marker-cell]")[1]!;
    expect(failed.querySelectorAll("[data-grid-reorder-handle]")).toHaveLength(1);
    expect(failed.textContent).toBe("2");
  });

  it("shows the default group label when renderGroupLabel throws for a group", async () => {
    const renderGroupLabel = ({ label }: { label: string }) => {
      if (label === "N1") throw boom;
      return <i>{label}</i>;
    };
    const grid = mount(columnsWith({}), { provider: { defaultGroupBy: ["name"] }, root: { renderGroupLabel } });
    expect(grid.grids()).toBe(1);
    const labels = [...grid.container.querySelectorAll("[data-grid-group-label]")].map((m) => m.textContent);
    expect(labels[0]).toBe("N0");
    expect(labels[1]).toContain("N1");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});

describe("a render function that suspends, as in 2.1", () => {
  type Setup = { columns?: ColumnDef<Row, unknown>[]; provider?: Extra; root?: Extra };
  it.each<[string, (text: Promise<string>) => Setup]>([
    ["renderCell", (text) => ({ columns: columnsWith({ renderCell: () => use(text) }) })],
    ["renderMarker", (text) => ({ provider: { rowMarkers: "number" }, root: { renderMarker: () => use(text) } })],
    ["renderGroupLabel", (text) => ({ provider: { defaultGroupBy: ["name"] }, root: { renderGroupLabel: () => use(text) } })],
    ["a React.lazy component of renderCell", (text) => {
      const Lazy = lazy(() => text.then((value) => ({ default: () => value })));
      return { columns: columnsWith({ renderCell: () => <Lazy /> }) };
    }],
  ])("suspends from %s without a report, and renders the value once it lands", async (_name, setupOf) => {
    let resolve!: (value: string) => void;
    const text = new Promise<string>((done) => (resolve = done));
    const { columns = columnsWith({}), provider, root } = setupOf(text);
    // an awaited act, so React retries the suspended render when the promise lands
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(
        <AppBoundary>
          <Suspense fallback="loading">
            <Grid columns={columns} provider={provider} root={root} />
          </Suspense>
        </AppBoundary>,
      ));
    });
    expect(container.textContent).not.toContain(FALLBACK);
    expect(reportError).not.toHaveBeenCalled();
    await act(async () => {
      resolve("ready");
      await text;
    });
    expect(container.querySelector('[role="grid"], [role="treegrid"]')).not.toBeNull();
    expect(container.textContent).toContain("ready");
    expect(container.textContent).not.toContain(FALLBACK);
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe("a per-cell app function that throws during a render or a write", () => {
  const readOnly = (row: Row) => {
    if (row.id === "r1") throw boom;
    return false;
  };

  it("treats a cell whose readOnly throws as read-only on every write path, and reports once", async () => {
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", readOnly }]);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r1", "name")?.hasAttribute("data-readonly")).toBe(true);
    expect(grid.cell("r0", "name")?.hasAttribute("data-readonly")).toBe(false);
    act(() => grid.api().actions.startEditing({ rowId: "r1", columnId: "name" }));
    expect(grid.api().editing).toBeNull();
    grid.write("r1", "name", "commit");
    act(() => void grid.api().actions.updateCells([{ rowId: "r1", columnId: "name", value: "paste" }], { source: "edit" }));
    act(() => grid.api().actions.selectCellAt({ row: 1, col: 0 }));
    act(() => grid.api().actions.deleteSelection());
    expect(grid.cell("r1", "name")?.textContent).toBe("N1");
    grid.write("r0", "name", "ok");
    expect(grid.cell("r0", "name")?.textContent).toBe("ok");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("fails closed in isColumnReadOnly, which paste, fill, find and replace, and Delete ask", () => {
    expect(isColumnReadOnly({ id: "name", accessorKey: "name", readOnly } as never, rows[1], {})).toBe(true);
  });

  it("gives no extra class when getRowClassName, getCellClassName, or cellClassName throws", async () => {
    const thrower = (ctx: { rowId?: string; id?: string }) => {
      if ((ctx.rowId ?? ctx.id) === "r1") throw boom;
      return "ok";
    };
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", cellClassName: thrower as never }], { root: { getRowClassName: thrower, getCellClassName: thrower } });
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r0", "name")?.classList.contains("ok")).toBe(true);
    expect(grid.cell("r1", "name")?.classList.contains("ok")).toBe(false);
    expect(grid.cell("r1", "name")?.textContent).toBe("N1");
    await flush();
    expect(reportError).toHaveBeenCalledTimes(3);
  });

  it.each(["getRowClassName", "getCellClassName"])("lets a %s throw reach the app's boundary with enableCellErrorBoundary={false}", async (hook) => {
    const grid = mount(columnsWith({}), { root: { enableCellErrorBoundary: false, [hook]: () => { throw boom; } } });
    expect(grid.grids()).toBe(0);
    expect(grid.container.textContent).toBe("app fallback");
    await flush();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("writes nothing to a cell whose accessorFn throws", () => {
    const setValue = vi.fn((row: Row, value: unknown) => ({ ...row, n: value as number }));
    const grid = mount([
      { id: "calc", header: "Calc", type: "checkbox", accessorFn: (row: Row) => { if (row.id === "r1") throw boom; return row.n > 0; }, setValue } as unknown as ColumnDef<Row, unknown>,
    ]);
    try {
      act(() => grid.api().actions.startEditing({ rowId: "r1", columnId: "calc" }));
    } catch {
      // the store reads the value and throws out of the action
    }
    expect(grid.api().editing).toBeNull();
    for (const write of [() => grid.write("r1", "calc", true), () => act(() => void grid.api().actions.updateCells([{ rowId: "r1", columnId: "calc", value: true }], { source: "edit" }))]) {
      try {
        write();
      } catch {
        // as above
      }
    }
    expect(grid.api().data[1]).toBe(rows[1]);
    expect(grid.grids()).toBe(1);
  });

  // the view reports once per grid and column and the cell once per grid, so a shown row reports twice
  it.each<[string, Extra, number]>([
    ["defaultSortState", { defaultSortState: [{ columnId: "calc", direction: "desc" }] }, 2],
    ["defaultFilterState", { defaultFilterState: [{ columnId: "calc", operator: "notEquals", value: "9" }] }, 1],
    ["defaultGroupBy", { defaultGroupBy: ["calc"] }, 1],
  ])("keeps the grid when accessorFn throws under %s at the first render", async (_name, provider, reports) => {
    const calc = (row: Row) => {
      if (row.id === "r1") throw boom;
      return row.n;
    };
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name" }, { id: "calc", header: "Calc", accessorFn: calc } as ColumnDef<Row, unknown>], { provider });
    expect(grid.grids()).toBe(1);
    await flush();
    expect(reportError.mock.calls).toEqual(Array.from({ length: reports }, () => [boom]));
  });

  it("reports a throwing accessorFn of inline columns once per grid across renders", async () => {
    const columnsOf = () => [{ id: "calc", header: "Calc", accessorFn: (row: Row) => { if (row.id === "r1") throw boom; return row.n; } } as ColumnDef<Row, unknown>];
    const { rerender } = render(<Grid columns={columnsOf()} />);
    for (let i = 0; i < 3; i++) rerender(<Grid columns={columnsOf()} />);
    await flush();
    expect(reportError).toHaveBeenCalledTimes(1);
  });

  it("keeps the grid when accessorFn throws during a search", async () => {
    const calc = (row: Row) => {
      if (row.id === "r1") throw boom;
      return row.n;
    };
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name" }, { id: "calc", header: "Calc", accessorFn: calc } as ColumnDef<Row, unknown>]);
    act(() => grid.api().actions.setSearch("1"));
    expect(grid.grids()).toBe(1);
    expect(grid.api().searchMatches.filter((match) => match.columnId === "calc").map((match) => match.rowId)).toEqual(["r0"]);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom], [boom]]);
  });

  it("shows an empty cell when accessorFn throws", async () => {
    const grid = mount([
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "calc", header: "Calc", accessorFn: (row: Row) => { if (row.id === "r1") throw boom; return row.n; } } as ColumnDef<Row, unknown>,
    ]);
    expect(grid.grids()).toBe(1);
    expect(grid.cell("r0", "calc")?.textContent).toBe("1");
    expect(grid.cell("r1", "calc")?.textContent).toBe("");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});

describe("a sort, filter, or write function that throws", () => {
  const names = (grid: ReturnType<typeof mount>) => [...grid.container.querySelectorAll('[role="gridcell"][data-column-id="name"]')].map((c) => c.textContent);

  it("sorts by text when a cell type's compare throws, and reports once", async () => {
    const throwing = { ...textCellType, compare: () => { throw boom; } } as unknown as CellType;
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", type: "t" } as unknown as ColumnDef<Row, unknown>], { cellTypes: { t: throwing }, provider: { defaultSortState: [{ columnId: "name", direction: "desc" }] } });
    expect(grid.grids()).toBe(1);
    expect(names(grid)).toEqual(["N1", "N0"]);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  // a new function per test: a function reports once per module, and the tests share it
  const throwsOnN1 = () => (value: unknown) => {
    if (value === "N1") throw boom;
    return value === "N0";
  };

  it("fails the row when a filter match throws, and reports once", async () => {
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", filter: { match: throwsOnN1() } } as unknown as ColumnDef<Row, unknown>], { provider: { defaultFilterState: [{ columnId: "name", operator: "equals", value: "N0" }] } });
    expect(names(grid)).toEqual(["N0"]);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("fails the row when a custom operator's match throws, and reports once", async () => {
    const filter = { operators: [{ id: "custom", label: "Custom", match: (text: string) => throwsOnN1()(text) || true }] };
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", filter } as unknown as ColumnDef<Row, unknown>], { provider: { defaultFilterState: [{ columnId: "name", operator: "custom", value: "" }] } });
    expect(names(grid)).toEqual(["N0"]);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("reports a throwing filter match once per grid across view builds", async () => {
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", filter: { match: throwsOnN1() } } as unknown as ColumnDef<Row, unknown>], { provider: { defaultFilterState: [{ columnId: "name", operator: "equals", value: "N0" }] } });
    await flush();
    act(() => grid.api().actions.setFilters([{ columnId: "name", operator: "notEquals", value: "N0" }]));
    await flush();
    expect(reportError).toHaveBeenCalledTimes(1);
  });

  const calcThrowsOnR1 = (): ColumnDef<Row, unknown>[] => [{ id: "calc", header: "Calc", accessorFn: (row: Row) => { if (row.id === "r1") throw boom; return row.n; } } as ColumnDef<Row, unknown>];
  const nameWith = (extra: Record<string, unknown>) => (): ColumnDef<Row, unknown>[] => [{ id: "name", header: "Name", accessorKey: "name", ...extra } as ColumnDef<Row, unknown>];
  const throwOnN1 = (value: unknown) => {
    if (value === "N1") throw boom;
    return true;
  };
  // the view reports once per grid and column, and a shown cell once per grid
  it.each<[string, () => ColumnDef<Row, unknown>[], Extra, number]>([
    ["accessorFn under a sort", calcThrowsOnR1, { defaultSortState: [{ columnId: "calc", direction: "desc" }] }, 2],
    ["accessorFn under a filter", calcThrowsOnR1, { defaultFilterState: [{ columnId: "calc", operator: "notEquals", value: "9" }] }, 1],
    ["accessorFn under a group", calcThrowsOnR1, { defaultGroupBy: ["calc"] }, 1],
    ["filter.match", () => nameWith({ filter: { match: (value: unknown) => throwOnN1(value) } })(), { defaultFilterState: [{ columnId: "name", operator: "equals", value: "N0" }] }, 1],
    ["custom operator match", () => nameWith({ filter: { operators: [{ id: "custom", label: "Custom", match: (text: string) => throwOnN1(text) }] } })(), { defaultFilterState: [{ columnId: "name", operator: "custom", value: "" }] }, 1],
    ["filter.compare", () => nameWith({ filter: { compare: () => throwOnN1("N1") } })(), { defaultFilterState: [{ columnId: "name", operator: "gt", value: "A" }] }, 1],
    ["sortCompare", () => nameWith({ sortCompare: () => throwOnN1("N1") })(), { defaultSortState: [{ columnId: "name", direction: "desc" }] }, 1],
  ])("reports a throwing %s of inline columns once per grid across renders", async (_name, columnsOf, provider, reports) => {
    const grids = () => (
      <>
        <Grid columns={columnsOf()} provider={provider} />
        <Grid columns={columnsOf()} provider={provider} />
      </>
    );
    const { rerender } = render(grids());
    for (let i = 0; i < 3; i++) rerender(grids());
    await flush();
    expect(reportError).toHaveBeenCalledTimes(2 * reports);
  });

  it("writes the value when a cell type's isEqual throws, and reports once", async () => {
    const throwing = { ...textCellType, isEqual: () => { throw boom; } } as unknown as CellType;
    const grid = mount([{ id: "name", header: "Name", accessorKey: "name", type: "t" } as unknown as ColumnDef<Row, unknown>], { cellTypes: { t: throwing } });
    grid.write("r0", "name", "new");
    expect(grid.cell("r0", "name")?.textContent).toBe("new");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});

describe("an Editor that throws ends the edit", () => {
  let editorCommit = (): void => {};
  let editorChange = (_value: unknown): void => {};
  const editorType = (throwsWhen: (p: { pending?: boolean | undefined }) => boolean) =>
    ({
      ...textCellType,
      Editor: (p: { value: unknown; pending?: boolean | undefined; onChange(v: unknown): void; commit(): void }) => {
        if (throwsWhen(p)) throw boom;
        editorCommit = p.commit;
        editorChange = p.onChange;
        return <input aria-label="editor" defaultValue={String(p.value)} onChange={(e) => p.onChange(e.target.value)} />;
      },
    }) as unknown as CellType;
  const typed: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "edit" } as unknown as ColumnDef<Row, unknown>];

  it("keeps the old value when the Editor throws on mount, and lets a new edit start", async () => {
    let throwing = true;
    const grid = mount(typed, { cellTypes: { edit: editorType(() => throwing) } });
    act(() => grid.api().actions.startEditing({ rowId: "r0", columnId: "name" }));
    expect(grid.grids()).toBe(1);
    expect(grid.api().editing).toBeNull();
    expect(grid.cell("r0", "name")?.textContent).toBe("N0");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
    throwing = false;
    act(() => grid.api().actions.startEditing({ rowId: "r0", columnId: "name" }));
    expect(grid.api().editing).not.toBeNull();
    expect(grid.cell("r0", "name")?.querySelector('input[aria-label="editor"]')).not.toBeNull();
  });

  it("drops the draft and the pending check when the Editor throws on a later render", async () => {
    const check = vi.fn(() => new Promise<never>(() => {}));
    const validate = { "~standard": { version: 1, vendor: "test", validate: check } };
    const grid = mount([{ ...typed[0]!, validate } as unknown as ColumnDef<Row, unknown>], { cellTypes: { edit: editorType((p) => p.pending === true) } });
    act(() => grid.api().actions.startEditing({ rowId: "r0", columnId: "name" }));
    expect(grid.api().editing).not.toBeNull();
    act(() => {
      editorChange("typed");
      editorCommit();
    });
    expect(check).toHaveBeenCalled();
    expect(grid.api().editing).toBeNull();
    expect(grid.cell("r0", "name")?.textContent).toBe("N0");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
    act(() => grid.api().actions.startEditing({ rowId: "r1", columnId: "name" }));
    expect(grid.api().editing?.rowId).toBe("r1");
  });
});

describe("a render throw on the server, which runs no error boundary", () => {
  const columns = columnsWith({ renderCell: ({ value }) => { if (value === 1) throw boom; return String(value); } });

  it("fails a server render of renderCell outside a Suspense boundary, as in 2.1", () => {
    expect(() => renderToString(<Grid columns={columns} />)).toThrow(boom);
  });

  it("sends the Suspense fallback of renderCell, and the client shows the label in the cell", async () => {
    const app = (
      <Suspense fallback="loading">
        <Grid columns={columns} />
      </Suspense>
    );
    const html = renderToString(app);
    expect(html).toContain("loading");
    expect(html).not.toContain(FALLBACK);
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const onRecoverableError = vi.fn();
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => void (root = hydrateRoot(container, app, { onRecoverableError })));
    await flush();
    expect(container.querySelector('[role="grid"]')).not.toBeNull();
    expect(container.textContent).toContain(FALLBACK);
    expect(reportError.mock.calls).toEqual([[boom]]);
    act(() => root.unmount());
    container.remove();
  });

  it("renders an empty cell for a throwing accessorFn and no class for a throwing class hook", () => {
    const calc = (row: Row) => {
      if (row.id === "r1") throw boom;
      return row.n;
    };
    const html = renderToString(<Grid columns={[{ id: "calc", header: "Calc", accessorFn: calc } as ColumnDef<Row, unknown>]} root={{ getRowClassName: () => { throw boom; } }} />);
    expect(html).toContain('role="grid"');
  });
});
