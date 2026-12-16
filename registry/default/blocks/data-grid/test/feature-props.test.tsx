import { act, cleanup, render, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid, DataGridBody, DataGridProvider, DataGridRoot, useDataGridStoreProps, type ColumnDef } from "../data-grid";
import { detailRows } from "../detail-rows";
import { useDataGridStore } from "../store/provider";
import { viewShapeOf } from "../store/view-shape";
import { treeData } from "../tree-data";

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = [
  { id: "a", parent: null, name: "Alpha" },
  { id: "b", parent: "a", name: "Beta" },
  { id: "c", parent: null, name: "Gamma" },
];
const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "text" }];
const getRowId = (row: Row) => row.id;
const getParentId = (row: Row) => row.parent;
const renderDetail = () => <span>detail</span>;
const open = { mode: "collapsed", ids: ["a"] } as const;

/** Prints what the store applied: a tree view, and the px of the detail row under view row 0. */
function Probe() {
  const tree = useDataGridStore((s) => viewShapeOf(s) !== null);
  const detail = useDataGridStore((s) => s.rowGeometry.detailOf(0));
  return <output data-testid="probe">{`tree=${tree} detail=${detail}`}</output>;
}

function StorePropsGrid(props: { tree?: typeof treeData; detail?: typeof detailRows }) {
  const { store } = useDataGridStoreProps<Row>({ data: rows, columns, getRowId, getParentId, renderDetail, defaultDetailExpanded: open, ...props });
  return (
    <DataGridProvider store={store}>
      <Probe />
    </DataGridProvider>
  );
}

const mounts: Record<string, (features: { tree?: typeof treeData; detail?: typeof detailRows }) => ReactNode> = {
  DataGrid: (features) => <DataGrid data={rows} columns={columns} getRowId={getRowId} getParentId={getParentId} renderDetail={renderDetail} defaultDetailExpanded={open} toolbar={<Probe />} {...features} />,
  DataGridProvider: (features) => (
    <DataGridProvider data={rows} columns={columns} getRowId={getRowId} getParentId={getParentId} renderDetail={renderDetail} defaultDetailExpanded={open} {...features}>
      <Probe />
    </DataGridProvider>
  ),
  useDataGridStoreProps: (features) => <StorePropsGrid {...features} />,
};

const warnings = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes("feature is missing"));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(Object.keys(mounts))("the tree and detail features through %s", (name) => {
  const mount = mounts[name]!;

  it("applies getParentId and renderDetail next to tree and detail, without a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(mount({ tree: treeData, detail: detailRows }));
    expect(screen.getByTestId("probe").textContent).toMatch(/^tree=true detail=[1-9]/);
    expect(warnings(warn)).toEqual([]);
  });

  it("shows the rows flat and no detail row without them, and names the import and the prop once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = render(mount({}));
    view.rerender(mount({}));
    expect(screen.getByTestId("probe").textContent).toBe("tree=false detail=0");
    expect(warnings(warn)).toEqual([
      '[data-grid] the tree feature is missing, so the grid ignores getParentId and shows the rows flat. Add import { treeData } from "@/components/data-grid/tree-data" and pass tree={treeData} to the grid. The grid reads tree once, when it mounts: pass it from the first render, or remount the grid with a new key.',
      '[data-grid] the detail feature is missing, so the grid ignores renderDetail, defaultDetailExpanded and shows no detail row. Add import { detailRows } from "@/components/data-grid/detail-rows" and pass detail={detailRows} to the grid. The grid reads detail once, when it mounts: pass it from the first render, or remount the grid with a new key.',
    ]);
  });

  it("warns for a detail prop given without renderDetail or the feature", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(mount({ getParentId: undefined, renderDetail: undefined, defaultDetailExpanded: undefined, hasDetail: () => true, detailToggleColumn: "name" } as never));
    expect(warnings(warn)).toHaveLength(1);
    expect(warnings(warn)[0]).toContain("the grid ignores hasDetail, detailToggleColumn and shows no detail row");
  });

  it("in production shows the rows flat and no detail row without them, and prints no feature warning", () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(mount({}));
    expect(screen.getByTestId("probe").textContent).toBe("tree=false detail=0");
    // the root warnings pick their production form at import, which root-dev-warnings-env.test.ts covers
    expect(warnings(warn)).toEqual([]);
  });
});

describe("a tree and detail grid on the server", () => {
  it("hydrates with the same tree rows and open detail row it rendered on the server", () => {
    const grid = (
      <DataGridProvider columns={columns} defaultData={rows} getRowId={getRowId} tree={treeData} getParentId={getParentId} defaultExpanded={{ mode: "expanded", ids: [] }} detail={detailRows} renderDetail={renderDetail} defaultDetailExpanded={open}>
        <DataGridRoot aria-label="Tree">
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
    const html = renderToString(grid);
    expect(html).toContain('role="treegrid"');
    expect(html).toContain('aria-level="2"');
    expect(html).toContain("<span>detail</span>");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const serverLevels = container.querySelectorAll('[aria-level="2"]').length;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let root!: Root;
    act(() => {
      root = hydrateRoot(container, grid);
    });
    expect(errors).not.toHaveBeenCalled();
    expect(container.querySelectorAll('[aria-level="2"]')).toHaveLength(serverLevels);
    expect(container.textContent).toContain("detail");
    act(() => root.unmount());
    container.remove();
  });
});
