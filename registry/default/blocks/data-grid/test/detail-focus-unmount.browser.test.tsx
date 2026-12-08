import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { settle } from "./scroll-origin.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

type Row = { id: string; parent: string | null; name: string; team: string };
const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, parent: i >= 10 && i < 14 ? "r1" : null, name: `Name ${i}`, team: `T${i % 3}` }));
const columns = [
  { id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 160 },
  { id: "team", header: "Team", accessorKey: "team" as const, type: "text" as const, width: 100 },
];
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

type Props = { data?: Row[]; detail?: boolean; tree?: boolean; group?: boolean; onActiveCellChange?: () => void };

function Grid({ data = rows, detail = true, tree = false, group = false, onActiveCellChange, apiRef }: Props & { apiRef: { current: DataGridApi<Row> | null } }) {
  return (
    <div style={{ height: 500, width: 700 }}>
      <DataGrid
        ref={apiRef}
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        tree={treeData} getParentId={tree ? (r) => r.parent : undefined}
        groupBy={group ? ["team"] : undefined}
        detailHeight={120}
        onActiveCellChange={onActiveCellChange}
        detail={detailRows} renderDetail={
          detail
            ? ({ rowId, close }) => (
                <div>
                  <input aria-label={`Note ${rowId}`} />
                  <button type="button" data-close={rowId} onClick={close}>
                    Close
                  </button>
                </div>
              )
            : undefined
        }
        className="h-125"
        aria-label="Orders"
      />
    </div>
  );
}

/** Where focus is: the text of a focused cell, the label of a control, or the body. */
const focusIn = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return "body";
  return el.getAttribute("role") === "gridcell" ? `cell ${el.textContent}` : (el.getAttribute("aria-label") ?? el.tagName);
};
const focusInGrid = () => document.querySelector('[role="grid"], [role="treegrid"]')?.contains(document.activeElement) === true;

async function mountWithFocusIn(target: string, props: Props = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  const screen = await render(<Grid {...props} apiRef={apiRef} />);
  await settle();
  const api = apiRef.current!;
  if (props.tree && target === "r11") api.actions.toggleGroup("r1");
  api.actions.toggleDetail(target);
  await frame();
  document.querySelector<HTMLElement>(`[aria-label="Note ${target}"]`)!.focus();
  expect(focusIn()).toBe(`Note ${target}`);
  const rerender = (next: Props) => screen.rerender(<Grid {...props} {...next} apiRef={apiRef} />);
  return { api, screen, rerender };
}

describe("detail rows: focus when a focused detail row unmounts", () => {
  it("moves focus to the cell of its row when the content closes it", async () => {
    await mountWithFocusIn("r2");
    await userEvent.click(document.querySelector<HTMLElement>('[data-close="r2"]')!);
    await frame();
    expect(focusIn()).toBe("cell Name 2");
  });

  it("moves focus to the cell of its row when renderDetail goes away", async () => {
    const { rerender } = await mountWithFocusIn("r2");
    await rerender({ detail: false });
    await frame();
    expect(focusIn()).toBe("cell Name 2");
  });

  it("moves focus to the cell of its row, not the old active cell, after a mouse open", async () => {
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(<Grid apiRef={apiRef} />);
    await settle();
    apiRef.current!.actions.selectCellAt({ row: 5, col: 1 });
    await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="2"] [data-grid-detail-toggle]')!);
    await frame();
    await userEvent.click(document.querySelector<HTMLElement>('[data-close="r2"]')!);
    await frame();
    expect(focusIn()).toBe("cell Name 2");
  });

  it.each([
    ["a delete of its row", async ({ api }: Ctx) => api.actions.deleteRows(["r2"])],
    ["a data prop without its row", async ({ rerender }: Ctx) => rerender({ data: rows.filter((r) => r.id !== "r2") })],
    ["a filter that hides its row", async ({ api }: Ctx) => api.actions.setFilterState([{ columnId: "name", operator: "equals", value: "Name 0" }])],
    ["a groupBy that folds its row away", async ({ rerender }: Ctx) => rerender({ group: true })],
  ])("moves focus to the grid root, which hands it to a cell, after %s", async (_, act) => {
    const ctx = await mountWithFocusIn("r2");
    await act(ctx);
    await frame();
    expect(focusInGrid()).toBe(true);
  });

  it("moves focus to the grid root when its tree parent closes", async () => {
    const { api } = await mountWithFocusIn("r11", { tree: true });
    api.actions.toggleGroup("r1");
    await frame();
    expect(focusInGrid()).toBe(true);
  });

  it("keeps the scroll position when the row of a focused detail row far down goes away", async () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ id: `r${i}`, parent: null, name: `Name ${i}`, team: `T${i % 3}` }));
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(<Grid data={many} apiRef={apiRef} />);
    await settle();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    grid.scrollTop = 500 * 36;
    await settle();
    apiRef.current!.actions.toggleDetail("r502");
    await frame();
    document.querySelector<HTMLElement>('[aria-label="Note r502"]')!.focus();
    const top = grid.scrollTop;
    apiRef.current!.actions.deleteRows(["r502"]);
    await frame();
    await settle();
    expect(focusInGrid()).toBe(true);
    expect(Math.abs(grid.scrollTop - top)).toBeLessThan(200);
  });

  it("moves no focus and no active cell when the whole grid unmounts", async () => {
    const onActiveCellChange = vi.fn();
    const { screen } = await mountWithFocusIn("r2", { onActiveCellChange });
    onActiveCellChange.mockClear();
    await screen.unmount();
    await frame();
    expect(focusIn()).toBe("body");
    expect(onActiveCellChange).not.toHaveBeenCalled();
  });
});

type Ctx = Awaited<ReturnType<typeof mountWithFocusIn>>;
