import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; a: number; b: number; c: number };
const columns = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
  { id: "c", header: "C", accessorKey: "c" },
];
const rows = (): Row[] => [{ id: "r0", a: 0, b: 0, c: 0 }, { id: "r1", a: 0, b: 0, c: 0 }];

function mount() {
  const onDataChange = vi.fn();
  const base = { data: rows(), columns, getRowId: (r: unknown) => (r as Row).id, onDataChange } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  const write = (columnId: "a" | "b" | "c", value: number, source: "stream" | "edit" = "stream") =>
    store.getState().actions.updateCells([{ rowId: "r0", columnId, value }], { source });
  const emitted = (i: number) => onDataChange.mock.calls[i]![0] as Row[];
  const sync = (data: readonly Row[], extra: Partial<InternalSyncProps> = {}) => getInternalActions(store)._syncProps({ ...base, data, ...extra } as InternalSyncProps);
  const r0 = () => (store.getState().data as Row[])[0];
  return { store, write, emitted, sync, r0, base };
}

describe("controlled data: a late sync of an own array", () => {
  for (const source of ["stream", "edit"] as const) {
    it(`keeps patch 2 when the first emitted array syncs after write 2 (source ${source})`, () => {
      const { write, emitted, sync } = mount();
      write("a", 1, source);
      write("b", 2, source);
      sync(emitted(0));
      write("c", 3, source);
      expect(emitted(2)[0]).toMatchObject({ a: 1, b: 2, c: 3 });
    });
  }

  it("keeps the newer own array in the store", () => {
    const { write, emitted, sync, r0 } = mount();
    write("a", 1);
    write("b", 2);
    sync(emitted(0));
    expect(r0()).toMatchObject({ a: 1, b: 2 });
  });

  it("changes nothing when the same late sync runs twice (StrictMode)", () => {
    const { store, write, emitted, sync } = mount();
    write("a", 1);
    write("b", 2);
    sync(emitted(0));
    const after = store.getState();
    sync(emitted(0));
    expect(store.getState()).toBe(after);
    expect(after.data).toBe(emitted(1));
  });

  it("keeps the late echo out when an unrelated prop change syncs it again", () => {
    const { write, emitted, sync, r0 } = mount();
    write("a", 1);
    write("b", 2);
    sync(emitted(0));
    sync(emitted(0), { searchText: "x" });
    expect(r0()).toMatchObject({ a: 1, b: 2 });
  });
});

describe("controlled data: arrays the app chooses win", () => {
  it("a new array wins right after own emits, and the next write builds on it", () => {
    const { store, write, emitted, sync } = mount();
    write("a", 1);
    write("b", 2);
    const fresh = rows().map((r) => ({ ...r, c: 9 }));
    sync(fresh);
    expect(store.getState().data).toBe(fresh);
    write("a", 5);
    expect(emitted(2)[0]).toMatchObject({ a: 5, b: 0, c: 9 });
  });

  it("an older own array that a sync already adopted wins (app undo)", () => {
    const { store, write, emitted, sync } = mount();
    write("a", 1);
    sync(emitted(0));
    write("b", 2);
    sync(emitted(1));
    sync(emitted(0));
    expect(store.getState().data).toBe(emitted(0));
  });

  it("an adopted own array synced again after a write it did not take wins, as in 2.1", () => {
    const { store, write, emitted, sync } = mount();
    write("a", 1);
    sync(emitted(0));
    write("b", 2);
    sync(emitted(0), { searchText: "x" });
    expect(store.getState().data).toBe(emitted(0));
  });

  for (const resync of [false, true]) {
    it(`a single write the app does not take stays until a sync of the unchanged prop reverts it (re-sync=${resync})`, () => {
      const { write, emitted, sync, r0, base } = mount();
      write("a", 1);
      if (resync) sync(base.data as Row[], { searchText: "x" });
      const gridAfterSync = r0();
      write("b", 2);
      expect({ gridAfterSync, nextEmitted: emitted(1)[0] }).toEqual({
        gridAfterSync: { id: "r0", a: resync ? 0 : 1, b: 0, c: 0 },
        nextEmitted: { id: "r0", a: resync ? 0 : 1, b: 2, c: 0 },
      });
    });
  }
});
