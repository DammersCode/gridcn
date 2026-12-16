import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef, type DataGridApi } from "../data-grid";
import { detailRows } from "../detail-rows";

type Row = { id: string; name: string };
const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", readOnly: true }];
const rows: Row[] = [{ id: "a", name: "Ada" }];

afterEach(cleanup);
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

describe("a declined command inside an open detail", () => {
  it.each(["toggleDetail", "cancel"] as const)("%s asks when and takes the detail's own path back to the row", (name) => {
    const run = vi.fn();
    const when = vi.fn(() => false);
    const ref = { current: null as DataGridApi<Row> | null };
    render(
      <DataGrid ref={ref} data={rows} columns={columns} getRowId={(r) => r.id} detail={detailRows} detailHeight={60} defaultDetailExpanded={{ mode: "collapsed", ids: ["a"] }} renderDetail={() => <input aria-label="Note" />} commands={{ [name]: { run, when } }} />,
    );
    const input = screen.getByRole("textbox", { name: "Note" });
    act(() => input.focus());
    act(() => void fireEvent.keyDown(input, name === "cancel" ? { key: "Escape" } : { key: "Enter", ctrlKey: true }));
    expect(when).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest('[role="grid"]')).not.toBeNull();
    expect(ref.current!.store.getState().detailExpanded).toEqual({ mode: "collapsed", ids: name === "toggleDetail" ? [] : ["a"] });
  });
});
