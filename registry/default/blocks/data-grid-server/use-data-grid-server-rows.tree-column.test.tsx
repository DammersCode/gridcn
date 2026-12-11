import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows } from "./use-data-grid-server-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

const columns: ColumnDef<TreeRow, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
];

function Grid({ server, treeToggleColumn, mode = "scroll" }: { server: ReturnType<typeof fakeTreeServer>; treeToggleColumn: string; mode?: "scroll" | "pages" }) {
  const hook = useDataGridServerRows<TreeRow>({ mode: mode as never, fetchRows: server.fetchRows, loadDelayMs: 0, getParentId: (row) => row.parent, hasChildren: server.hasChildren });
  return <DataGrid {...hook.gridProps} tree={treeData} columns={columns} treeToggleColumn={treeToggleColumn} aria-label="Tree" />;
}

afterEach(() => vi.restoreAllMocks());

describe("a server tree mount", () => {
  it.each(["scroll", "pages"] as const)("in %s mode keeps one empty data array until rows land, so no identity warning fires", async (mode) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(3), { hold: () => true });
    const view = render(<Grid server={server} treeToggleColumn="name" mode={mode} />);
    await waitFor(() => expect(server.parked.length).toBeGreaterThan(0));
    await act(async () => {
      for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    act(() => server.release());
    await waitFor(() => expect(view.getAllByRole("row").length).toBeGreaterThan(2));
    expect(warn.mock.calls.filter(([message]) => String(message).includes("data array identity"))).toEqual([]);
  });
});

describe("treeToggleColumn on a server tree", () => {
  it.each([
    ["nope", 1],
    ["n", 0],
  ])("treeToggleColumn %s warns %s times once the tree lands", async (treeToggleColumn, count) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(3));
    render(<Grid server={server} treeToggleColumn={treeToggleColumn} />);
    await waitFor(() => expect(server.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(warn.mock.calls.filter(([message]) => String(message).includes(`treeToggleColumn "${treeToggleColumn}" names no column`))).toHaveLength(count));
  });
});
