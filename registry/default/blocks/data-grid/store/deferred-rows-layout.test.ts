import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string; city: string };
let frames: (() => void)[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());

function mount(extra: Partial<InternalSyncProps> = {}) {
  const base = {
    defaultData: [{ id: "a", name: "a", city: "x" }, { id: "b", name: "b", city: "x" }, { id: "c", name: "c", city: "x" }],
    columns: [{ id: "name", header: "Name", accessorKey: "name" }, { id: "city", header: "City", accessorKey: "city" }],
    getRowId: (r: unknown) => (r as Row).id,
    defaultSortState: [{ columnId: "name", direction: "asc" }],
    ...extra,
  } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  const s = () => store.getState();
  const order = () => s().viewIndex.map((i) => (s().data[i] as Row).id);
  const flushFrames = () => {
    const due = frames;
    frames = [];
    for (const run of due) run();
  };
  return { s, order, flushFrames };
}

describe("deferred and frame reorders across a column layout change and a page change", () => {
  it("keeps a deferred row for reconcileView after a column is hidden", () => {
    const m = mount();
    m.s().actions.updateCells([{ rowId: "a", columnId: "name", value: "z" }], { source: "stream", reorder: "defer" });
    expect(m.order()).toEqual(["a", "b", "c"]);
    m.s().actions.setColumnHidden("city", true);
    m.s().actions.reconcileView();
    expect(m.order()).toEqual(["b", "c", "a"]);
  });

  it("keeps a pending frame reorder after a column is hidden", () => {
    const m = mount();
    m.s().actions.updateCells([{ rowId: "a", columnId: "name", value: "z" }], { source: "stream", reorder: "frame" });
    m.s().actions.setColumnHidden("city", true);
    m.flushFrames();
    expect(m.order()).toEqual(["b", "c", "a"]);
  });

  it("re-places a row of a pending frame reorder when the page size changes", () => {
    const m = mount({ defaultPageSize: 10 } as Partial<InternalSyncProps>);
    m.s().actions.updateCells([{ rowId: "a", columnId: "name", value: "z" }], { source: "stream", reorder: "frame" });
    m.s().actions.setPageSize(20);
    m.flushFrames();
    expect(m.order()).toEqual(["b", "c", "a"]);
  });
});
