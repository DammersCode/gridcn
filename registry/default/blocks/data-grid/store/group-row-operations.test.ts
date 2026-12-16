import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { recordKeyAt } from "./view-rows";
import type { InternalSyncProps } from "./types";

type Row = { id: string; city: string };
const columns = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "city", header: "City", accessorKey: "city" },
];

function mount(extra: Partial<InternalSyncProps> = {}) {
  const data: Row[] = [
    { id: "a", city: "Oslo" },
    { id: "b", city: "Rome" },
    { id: "c", city: "Oslo" },
    { id: "d", city: "Rome" },
  ];
  let next = 0;
  const base = {
    defaultData: data,
    columns,
    getRowId: (r: unknown) => (r as Row).id,
    groupBy: ["city"],
    defaultExpanded: { mode: "expanded", ids: [] },
    createRow: () => ({ id: `n${next++}`, city: "Rome" }),
    duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy`, city: "Rome" }),
    ...extra,
  } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  const s = () => store.getState();
  const viewRowOf = (id: string) => s().viewIndex.findIndex((dataIndex) => dataIndex >= 0 && (s().data[dataIndex] as Row).id === id);
  const checkedIds = () => s().selection.rows.toArray().map((viewRow) => recordKeyAt(s().viewIndex, viewRow)).map((key) => (typeof key === "number" ? (s().data[key] as Row).id : key));
  const ids = () => s().data.map((row) => (row as Row).id);
  return { s, viewRowOf, checkedIds, ids };
}

describe("row operations under a client groupBy", () => {
  it("refuses a row move, because the groups own the row order", () => {
    const onRowActionSkipped = vi.fn();
    const m = mount({ onRowActionSkipped });
    const before = m.ids();
    expect(m.s().actions.moveRowsAt(m.viewRowOf("a"), m.viewRowOf("d"))).toMatchObject({ ok: false });
    expect(m.s().actions.moveRowsBy([m.viewRowOf("c")], 1)).toMatchObject({ ok: false });
    expect(m.ids()).toEqual(before);
    expect(onRowActionSkipped).toHaveBeenCalledWith(expect.objectContaining({ action: "moveRows", reason: "view-ordered" }));
  });

  it("keeps the checked rows on their records after an insert", () => {
    const m = mount();
    m.s().actions.setRowCheckedAt(m.viewRowOf("c"), true);
    m.s().actions.setRowCheckedAt(m.viewRowOf("d"), true);
    m.s().actions.insertRowsAt(m.viewRowOf("a"), 1, "above");
    expect(m.ids()).toHaveLength(5);
    expect(m.checkedIds().sort()).toEqual(["c", "d"]);
  });

  it("keeps the checked rows on their records after a duplicate", () => {
    const m = mount();
    m.s().actions.setRowCheckedAt(m.viewRowOf("c"), true);
    m.s().actions.duplicateRowsAt([m.viewRowOf("a")]);
    expect(m.ids()).toContain("a-copy");
    expect(m.checkedIds()).toEqual(["c"]);
  });

  it("announces the checked data rows, not the group rows", () => {
    const m = mount();
    m.s().actions.setAllRowsChecked(true);
    expect(m.s().liveAnnouncement).toMatchObject({ kind: "rowsChecked", count: 4 });
  });

  it("keeps an active cell on a group row on that group after an insert", () => {
    const m = mount();
    const romeGroup = recordKeyAt(m.s().viewIndex, m.viewRowOf("b") - 1);
    expect(typeof romeGroup).toBe("string");
    m.s().actions.selectCellAt({ row: m.viewRowOf("b") - 1, col: 0 });
    m.s().actions.insertRowsAt(m.viewRowOf("a"), 1, "above");
    expect(recordKeyAt(m.s().viewIndex, m.s().activeCell!.row)).toBe(romeGroup);
  });
});
