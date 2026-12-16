import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string };

function mount() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const schema = { "~standard": { version: 1, vendor: "test", validate: async (value: unknown) => (await gate, { value }) } };
  const base = {
    defaultData: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }],
    columns: [{ id: "name", header: "Name", accessorKey: "name", validate: schema }],
    getRowId: (r: unknown) => (r as Row).id,
  } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  const s = () => store.getState();
  const nameOf = (id: string) => (s().data as Row[]).find((row) => row.id === id)?.name;
  return { s, nameOf, release, settle: async () => { release(); for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } };
}

describe("applyCellUpdates held by an async schema", () => {
  it("writes the row it targeted when the rows move before the schema answers", async () => {
    const m = mount();
    m.s().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "name", value: "new" }], { source: "app" });
    expect(m.s().gatesPending.has("validate")).toBe(true);
    m.s().actions.moveRowsAt(0, 3);
    await m.settle();
    expect(m.nameOf("a")).toBe("new");
    expect(m.nameOf("b")).toBe("B");
    expect(m.s().gatesPending.size).toBe(0);
  });

  it("drops the write when its row is gone before the schema answers", async () => {
    const m = mount();
    m.s().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "name", value: "new" }], { source: "app" });
    m.s().actions.deleteRows(["a"]);
    await m.settle();
    expect((m.s().data as Row[]).map((row) => row.name)).toEqual(["B", "C"]);
  });
});
