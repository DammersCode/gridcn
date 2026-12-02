import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type AnyColumnDef, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { createDataGridStore } from "@/registry/default/blocks/data-grid/store/create-store";
import type { InternalSyncProps } from "@/registry/default/blocks/data-grid/store/types";
import { pasteText } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { emptySelection } from "@/registry/default/blocks/data-grid/selection/selection-ops";
import { buildFillCandidates } from "@/registry/default/blocks/data-grid-fill/use-fill-handle";
import { planReplace, type ReplaceState } from "@/registry/default/blocks/data-grid-find-replace/plan-replace";
import { buildImportedRows } from "@/registry/default/blocks/data-grid-io/build-imported-rows";
import { useDataGridHistory, type UseDataGridHistoryResult } from "@/registry/default/blocks/data-grid-history/use-data-grid-history";
import { dateTimeCellType, type DateTimeOptions } from "../data-grid-date-time";
import { parseDateTime } from "../date-time-model";

afterEach(cleanup);

type Row = { id: string; at: string | Date | null };

const ISO = "2026-11-27T13:30:00.000Z";
const types = { dateTime: dateTimeCellType } as unknown as Record<string, CellType>;
const SETTINGS: [string, DateTimeOptions, (value: unknown) => void][] = [
  ["string", {}, (value) => expect(value).toBe(ISO)],
  ["date", { valueType: "date" }, (value) => expect(value instanceof Date && value.toISOString()).toBe(ISO)],
];

const columnOf = (options: DateTimeOptions) => ({ id: "at", header: "At", accessorKey: "at", type: "dateTime", options }) as AnyColumnDef;
const storeOf = (options: DateTimeOptions, at: Row["at"] = null) =>
  createDataGridStore({ data: [{ id: "r0", at }, { id: "r1", at: null }], columns: [columnOf(options)], cellTypes: types, getRowId: (row: Row) => row.id } as unknown as InternalSyncProps);
const valueAt = (store: StoreApi<DataGridStoreState>, row = 0) => (store.getState().data[row] as Row).at;

describe.each(SETTINGS)("dateTime with valueType %s", (_, options, expectStored) => {
  it("reads text to the instant, and blank text to null", () => {
    expectStored(dateTimeCellType.fromText("2026-11-27 14:30+01:00", options));
    expect(dateTimeCellType.fromText("  ", options)).toBeNull();
  });

  it("commits the editor draft", () => {
    expectStored(parseDateTime("2026-11-27 14:30", { ...options, timeZone: "Europe/Berlin" }));
  });

  it("pastes", () => {
    const store = storeOf(options);
    store.getState().actions.selectCellAt({ col: 0, row: 0 });
    pasteText(store.getState(), store.getState().actions, ISO, undefined, store);
    expectStored(valueAt(store));
  });

  it("fills down", () => {
    const store = storeOf(options, options.valueType === "date" ? new Date(ISO) : ISO);
    const { candidates } = buildFillCandidates(store.getState(), { x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 1, width: 1, height: 1 });
    expectStored(candidates[0]!.value);
  });

  it("imports", async () => {
    const { rows } = await buildImportedRows<Row>({
      dataRows: [[ISO]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "at" }],
      columns: [columnOf(options) as ColumnDef<Row, unknown>],
      cellTypes: types as unknown as Record<string, CellType<Row, unknown, unknown>>,
      createRow: () => ({ id: "n", at: null }),
    });
    expectStored(rows[0]!.at);
  });

  it("replaces", () => {
    const state = { data: [{ id: "a", at: "2026-11-27T12:30:00.000Z" }], viewIndex: [0], visibleColumns: [columnOf(options)], cellTypes: types as unknown as ReplaceState["cellTypes"], getRowId: (row: unknown) => (row as Row).id, selection: emptySelection() };
    expectStored(planReplace(state, "12:30", "13:30").patches[0]!.value);
  });
});

describe("dateTime with valueType date", () => {
  it("keeps the bound of the years 0000 to 9999", () => {
    expect(() => dateTimeCellType.fromText("10000-01-01", { valueType: "date" })).toThrow();
    expect(() => dateTimeCellType.fromText("9999-12-31 23:00-05:00", { valueType: "date" })).toThrow("outside the years 0000 to 9999");
  });

  it("filters, sorts, compares, and copies Date values like their ISO text", () => {
    const later = new Date("2026-11-28T09:00:00.000Z");
    expect(dateTimeCellType.filter!.match!(new Date(ISO), { columnId: "at", operator: "equals", value: "2026-11-27" } as never, {})).toBe(true);
    expect(dateTimeCellType.filter!.setValues!(new Date(ISO), {})).toEqual([{ value: "2026-11-27", label: "Nov 27, 2026" }]);
    expect(dateTimeCellType.isEmpty!(new Date(ISO))).toBe(false);
    expect(dateTimeCellType.compare!(later, new Date(ISO))).toBeGreaterThan(0);
    expect(dateTimeCellType.isEqual!(new Date(ISO), ISO)).toBe(true);
    expect(dateTimeCellType.toText(later)).toBe("2026-11-28T09:00:00.000Z");
  });

  it("restores the Date on undo", () => {
    const original = new Date(ISO);
    let history!: UseDataGridHistoryResult<Row>;
    let store!: StoreApi<DataGridStoreState>;
    function Capture() {
      store = useDataGridStoreApi();
      return null;
    }
    function Harness() {
      history = useDataGridHistory<Row>();
      return (
        <DataGridProvider defaultData={[{ id: "r0", at: original }]} columns={[columnOf({ valueType: "date" }) as ColumnDef<Row, unknown>]} cellTypes={types} getRowId={(r: Row) => r.id} plugins={[history.plugin]}>
          <DataGridRoot>
            <Capture />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Harness />);
    act(() => {
      store.getState().actions.selectCellAt({ col: 0, row: 0 });
      pasteText(store.getState(), store.getState().actions, "2026-12-01T08:00:00.000Z", undefined, store);
    });
    expect((valueAt(store) as Date).toISOString()).toBe("2026-12-01T08:00:00.000Z");
    act(() => history.undo());
    expect(valueAt(store)).toBe(original);
  });

  it("warns once in development when a string column holds a Date, naming valueType", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    dateTimeCellType.toDisplayText!(new Date(ISO) as never, { valueType: "date" });
    dateTimeCellType.toDisplayText!(ISO, {});
    expect(warn).not.toHaveBeenCalled();
    dateTimeCellType.toDisplayText!(new Date(ISO) as never, {});
    dateTimeCellType.toDisplayText!(new Date(ISO) as never, undefined);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('valueType: "date"');
    warn.mockRestore();
  });
});
