import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { gridAttrSelector } from "../data-attributes";

type Row = { id: string; name: string };
const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const data: Row[] = [{ id: "r0", name: "Ada" }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

function mount() {
  const onSort = vi.fn();
  const view = render(
    <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} columnActions={{ rename() {} }} onSortStateChange={onSort}>
      <DataGridRoot aria-label="Rename">
        <DataGridHeader />
      </DataGridRoot>
    </DataGridProvider>,
  );
  const title = view.container.querySelector(gridAttrSelector("headerTitle"))!;
  const press = (type: "click" | "dblclick", detail: number) => act(() => void title.dispatchEvent(new MouseEvent(type, { bubbles: true, detail })));
  return { onSort, press, unmount: view.unmount };
}

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("the double-click wait of a renamable title", () => {
  it("sorts once, 300 ms after a single click", () => {
    const { onSort, press } = mount();
    press("click", 1);
    advance(299);
    expect(onSort).not.toHaveBeenCalled();
    advance(1);
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("never sorts after a double click, which opens the editor", () => {
    const { onSort, press } = mount();
    press("click", 1);
    advance(100);
    press("click", 2);
    press("dblclick", 2);
    expect(document.querySelector(gridAttrSelector("headerRenameInput"))).not.toBeNull();
    advance(300);
    expect(onSort).not.toHaveBeenCalled();
  });

  it("drops the pending sort and its timer on unmount", () => {
    const { onSort, press, unmount } = mount();
    const idle = vi.getTimerCount();
    press("click", 1);
    expect(vi.getTimerCount()).toBe(idle + 1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    advance(300);
    expect(onSort).not.toHaveBeenCalled();
  });
});
