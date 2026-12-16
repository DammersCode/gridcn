import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { AUTO_HEIGHT_ATTR } from "./auto-row-height";
import { detailRows } from "../detail-rows";

type Row = { id: string; a: string };
const rows: Row[] = Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, a: `a${i}` }));
const columns: ColumnDef<Row, unknown>[] = [{ id: "a", header: "A", accessorKey: "a" }];
const observed: [object, Element][] = [];
const unobserved: Element[] = [];

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
  vi.stubGlobal("ResizeObserver", class { observe(target: Element) { observed.push([this, target]); } unobserve(target: Element) { unobserved.push(target); } disconnect() {} });
});
afterEach(() => cleanup());

function Grid({ getRowHeight, detail }: { getRowHeight?: ((row: Row) => number | "auto") | undefined; detail?: boolean }) {
  return (
    <DataGridProvider defaultData={rows} columns={columns} getRowId={(row) => row.id} getRowHeight={getRowHeight} {...(detail ? { detail: detailRows, renderDetail: () => "d", defaultDetailExpanded: { mode: "collapsed" as const, ids: ["r0"] } } : {})}>
      <DataGridRoot>
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

const autoRows = (container: HTMLElement) => container.querySelectorAll(`[${AUTO_HEIGHT_ATTR}]`).length;

describe("AutoRowHeight", () => {
  it('follows a switch of getRowHeight between "auto" and a number, both ways', () => {
    const view = render(<Grid getRowHeight={() => "auto"} />);
    expect(autoRows(view.container)).toBe(3);
    act(() => view.rerender(<Grid getRowHeight={() => 50} />));
    expect(autoRows(view.container)).toBe(0);
    act(() => view.rerender(<Grid getRowHeight={() => "auto"} />));
    expect(autoRows(view.container)).toBe(3);
  });

  it("renders no measurer without getRowHeight, also with an open detail row", () => {
    const { container } = render(<Grid detail />);
    expect(container.querySelector("[data-grid-detail]")).not.toBeNull();
    expect(container.querySelector('[role="row"] > span[hidden]')).toBeNull();
    expect(autoRows(container)).toBe(0);
  });

  it("observes every auto row with one ResizeObserver per grid, and stops each on unmount", () => {
    observed.length = 0;
    unobserved.length = 0;
    const { container, unmount } = render(<Grid getRowHeight={() => "auto"} />);
    const rows = observed.filter(([, target]) => target.hasAttribute(AUTO_HEIGHT_ATTR));
    expect(autoRows(container)).toBe(3);
    expect(new Set(rows.map(([observer]) => observer)).size).toBe(1);
    unmount();
    expect(new Set(unobserved)).toEqual(new Set(rows.map(([, target]) => target)));
    expect(unobserved).toHaveLength(rows.length);
  });
});
