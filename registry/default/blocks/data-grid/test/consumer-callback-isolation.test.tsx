import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DataGrid, DataGridProvider, type ColumnDef, type Keymap } from "../data-grid";
import { useDataGridServerAggregate } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-server-aggregate";

// A throw or a rejection in a callback of the app goes to reportError, and the grid goes on.

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return 360;
    },
  });
});

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows = (): Row[] => [
  { id: "1", name: "Row 0" },
  { id: "2", name: "Row 1" },
];
const boom = () => {
  throw new Error("app failed");
};

let reportError: ReturnType<typeof vi.fn>;
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const reported = () => reportError.mock.calls.map((call) => String(call[0]));

describe("cell event callbacks", () => {
  it.each([
    ["onCellClick", (cell: Element) => fireEvent.click(cell)],
    ["onCellDoubleClick", (cell: Element) => fireEvent.doubleClick(cell)],
    ["onCellContextMenu", (cell: Element) => fireEvent.contextMenu(cell)],
  ] as const)("a throw in %s goes to reportError", (name, fire) => {
    render(<DataGrid aria-label="Rows" data={rows()} columns={columns} getRowId={(r) => r.id} {...{ [name]: boom }} />);
    const cell = screen.getAllByRole("gridcell")[0]!;
    expect(() => act(() => void fire(cell))).not.toThrow();
    expect(reported()).toEqual(["Error: app failed"]);
  });
});

describe("commands", () => {
  it.each([
    ["a throw", boom],
    ["a rejection", () => Promise.reject(new Error("app failed"))],
  ])("%s of command.run goes to reportError", async (_label, run) => {
    render(<DataGrid aria-label="Rows" data={rows()} columns={columns} getRowId={(r) => r.id} commands={{ saveAll: { run } }} keymap={{ saveAll: ["mod+s"] } as Keymap} />);
    const grid = screen.getByRole("grid");
    act(() => void fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 }));
    expect(() => act(() => void fireEvent.keyDown(grid, { key: "s", ctrlKey: true }))).not.toThrow();
    await waitFor(() => expect(reported()).toEqual(["Error: app failed"]));
  });
});

describe("client pagination", () => {
  it("a throw in onPageChange after a filter prop resets the page goes to reportError", async () => {
    const tree = (filterState: { columnId: string; operator: string; value: unknown }[]) => (
      <DataGridProvider columns={columns} getRowId={(r: Row) => r.id} defaultData={rows()} pageSize={1} defaultPage={2} filterState={filterState as never} onPageChange={boom}>
        <span />
      </DataGridProvider>
    );
    const view = render(tree([]));
    view.rerender(tree([{ columnId: "name", operator: "contains", value: "Row" }]));
    await waitFor(() => expect(reported()).toEqual(["Error: app failed"]));
  });
});

describe("server aggregates", () => {
  it("a throw in onError goes to reportError", async () => {
    function Probe() {
      useDataGridServerAggregate({ fetchAggregates: () => Promise.reject(new Error("offline")), debounceMs: 0, onError: boom });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(r: Row) => r.id} defaultData={[]}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(reported()).toEqual(["Error: app failed"]));
  });
});
