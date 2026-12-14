import { createRef, type RefObject } from "react";
import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { recordAcross, sampleGrid } from "@/registry/default/blocks/data-grid/test/frame-timeline.test-helper";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows, type UseDataGridServerRowsResult } from "./use-data-grid-server-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import "@/app/global.css";

const columns = defineColumns<TreeRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 },
  { id: "n", header: "N", accessorKey: "n", type: "number", width: 100 },
] as const);

type Server = Pick<UseDataGridServerRowsResult<TreeRow>, "gridProps">;

function Harness({ mode, server, api, extra }: { mode: "scroll" | "pages"; server: ReturnType<typeof fakeTreeServer>; api: RefObject<DataGridApi<TreeRow> | null>; extra?: Record<string, unknown> }) {
  const options = { ...(mode === "scroll" ? { mode, blockSize: 50, overscan: 0, loadDelayMs: 0 } : { defaultPageSize: 10 }), fetchRows: server.fetchRows, getParentId: (row: TreeRow) => row.parent, hasChildren: server.hasChildren, ...extra };
  const hook = useDataGridServerRows<TreeRow>(options as never) as Server;
  return (
    <div style={{ height: 400, width: 400 }}>
      <DataGrid ref={api} {...hook.gridProps} tree={treeData} columns={columns} className="h-100 w-100" aria-label="Tree" />
    </div>
  );
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe.each(["scroll", "pages"] as const)("a server tree in %s mode", (mode) => {
  it("expands a parent whose children load later without an empty body, a header without rows, or a step back", async () => {
    let parking = false;
    const server = fakeTreeServer(treeRowsOf(6), { hold: () => parking });
    const api = createRef<DataGridApi<TreeRow>>();
    const screen = await render(<Harness mode={mode} server={server} api={api} />);
    await expect.poll(() => sampleGrid().rows.includes("root 5")).toBe(true);
    const before = sampleGrid();
    parking = true;
    let released = false;
    const samples = await recordAcross(
      () => {
        api.current!.actions.toggleGroup("r0");
        void (async () => {
          while (server.parked.length === 0) await nextFrame();
          await nextFrame();
          await nextFrame();
          released = true;
          server.release();
        })();
      },
      () => released && server.parked.length === 0 && sampleGrid().rows.includes("child 0.2"),
      { released: () => released },
    );
    const after = sampleGrid();
    expect(after.rows).toContain("child 0.0");
    expect(after.placeholders).toBe(0);
    const problems: string[] = [];
    let arrived = false;
    for (const [index, sample] of samples.entries()) {
      const where = `${sample.via} ${index}`;
      if (sample.empty) problems.push(`${where}: the empty state shows`);
      if (sample.rows === "") problems.push(`${where}: the body shows no loaded row`);
      if (sample.header !== before.header) problems.push(`${where}: the header changed to ${JSON.stringify(sample.header)}`);
      for (const root of ["root 0", "root 1", "root 5"]) if (!sample.rows.includes(root)) problems.push(`${where}: ${root} left the screen`);
      const children = sample.rows.includes("child 0.0");
      if (arrived && !children) problems.push(`${where}: the children left after they landed`);
      arrived ||= children;
    }
    expect(problems).toEqual([]);
    expect(samples.some((sample) => sample.placeholders > 0)).toBe(true);
    await screen.unmount();
  });
});

describe("a server tree parent whose later child block failed", () => {
  it("asks again through its labelled toggle and stays open", async () => {
    let failing = true;
    const server = fakeTreeServer(treeRowsOf(4, 25), { hold: (request) => failing && request.tree?.parentId === "r2" && request.start === 10 });
    const api = createRef<DataGridApi<TreeRow>>();
    const screen = await render(<Harness mode="scroll" server={server} api={api} extra={{ blockSize: 10, overscan: 40, defaultExpanded: { mode: "collapsed", ids: ["r2"] } }} />);
    await expect.poll(() => server.parked.length).toBe(1);
    server.release(new Error("down"));
    const retry = page.getByRole("button", { name: "Retry loading root 2" });
    await expect.element(retry).toBeInTheDocument();
    await expect.element(retry).toHaveAttribute("title", "Retry loading root 2");
    expect(retry.element().querySelector("[data-grid-load-failed]")).not.toBeNull();
    failing = false;
    await userEvent.click(retry);
    await expect.poll(() => api.current!.store.getState().data.some((row) => (row as TreeRow | undefined)?.id === "r2.c24")).toBe(true);
    expect(api.current!.store.getState().expanded.ids).toEqual(["r2"]);
    const collapse = page.getByRole("button", { name: "Collapse root 2" });
    await expect.element(collapse).toBeInTheDocument();
    await expect.element(collapse).not.toHaveAttribute("title");
    expect(collapse.element().querySelector("[data-grid-load-failed]")).toBeNull();
    await screen.unmount();
  });

  it("closes on ArrowLeft without a request", async () => {
    const server = fakeTreeServer(treeRowsOf(4, 25), { hold: (request) => request.tree?.parentId === "r2" && request.start === 10 });
    const api = createRef<DataGridApi<TreeRow>>();
    const screen = await render(<Harness mode="scroll" server={server} api={api} extra={{ blockSize: 10, overscan: 40, defaultExpanded: { mode: "collapsed", ids: ["r2"] } }} />);
    await expect.poll(() => server.parked.length).toBe(1);
    server.release(new Error("down"));
    await expect.element(page.getByRole("button", { name: "Retry loading root 2" })).toBeInTheDocument();
    await userEvent.click(page.getByText("root 2", { exact: true }));
    const asked = server.calls.length;
    await userEvent.keyboard("{ArrowLeft}");
    await expect.poll(() => api.current!.store.getState().expanded.ids).toEqual([]);
    expect(server.calls.length).toBe(asked);
    await expect.element(page.getByRole("button", { name: "Retry loading root 2" })).toBeInTheDocument();
    await screen.unmount();
  });
});
