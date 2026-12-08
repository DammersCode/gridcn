import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string; price: number };

const nonNegative = (value: unknown) => ((value as number) < 0 ? "must be >= 0" : null);

function makeStore(overrides: Partial<InternalSyncProps> = {}) {
  const onValidationError = vi.fn();
  const store = createDataGridStore({
    data: [{ id: "a", price: 10 }, { id: "b", price: 20 }],
    columns: [{ id: "price", header: "Price", accessorKey: "price", type: "number", validate: nonNegative }],
    getRowId: (row) => (row as Row).id,
    onValidationError,
    ...overrides,
  });
  return { store, onValidationError };
}

describe("readOnly write paths", () => {
  it("refuses updateCells without a source", () => {
    const { store } = makeStore({ readOnly: true });
    const verdict = store.getState().actions.updateCells([{ rowId: "a", columnId: "price", value: 5 }], undefined as never);
    expect(verdict.applied).toBe(0);
    expect(verdict.skipped).toEqual([{ patchIndex: 0, reason: "no-source" }]);
    expect((store.getState().data[0] as Row).price).toBe(10);
  });

  it("refuses updateRows without a source", () => {
    const { store } = makeStore({ readOnly: true });
    store.getState().actions.updateRows([{ rowId: "a", changes: { price: 5 } }], undefined as never);
    expect((store.getState().data[0] as Row).price).toBe(10);
  });

  it('writes on a readOnly grid when source is "stream"', () => {
    const { store } = makeStore({ readOnly: true });
    store.getState().actions.updateCells([{ rowId: "a", columnId: "price", value: 5 }], { source: "stream" });
    expect((store.getState().data[0] as Row).price).toBe(5);
  });
});

describe("applyCellUpdates validation", () => {
  it("rejects a value that fails the column validate when the caller passes no results", () => {
    const { store, onValidationError } = makeStore();
    store.getState().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "price", value: -1 }, { viewRowIndex: 1, columnId: "price", value: 7 }], { source: "paste" });
    expect((store.getState().data[0] as Row).price).toBe(10);
    expect((store.getState().data[1] as Row).price).toBe(7);
    expect(onValidationError).toHaveBeenCalledTimes(1);
  });
});

describe("applyCellUpdates options object", () => {
  it("takes source and rejected in one options object", () => {
    const { store, onValidationError } = makeStore();
    const rejected = [{ rowId: "a", columnId: "price", viewRowIndex: 0, value: -1, message: "no" }];
    store.getState().actions.applyCellUpdates([{ viewRowIndex: 1, columnId: "price", value: 7 }], { source: "fill", rejected });
    expect((store.getState().data[1] as Row).price).toBe(7);
    expect(onValidationError).toHaveBeenCalledWith(expect.objectContaining({ source: "fill" }));
  });

  it("does not throw on a missing source", () => {
    const { store } = makeStore({ readOnly: true });
    expect(() => store.getState().actions.applyCellUpdates([{ viewRowIndex: 1, columnId: "price", value: 7 }], undefined as never)).not.toThrow();
    expect((store.getState().data[1] as Row).price).toBe(20);
  });

  it("still takes the positional form and warns once that it is deprecated", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store } = makeStore();
    store.getState().actions.applyCellUpdates([{ viewRowIndex: 1, columnId: "price", value: 7 }], "paste");
    store.getState().actions.applyCellUpdates([{ viewRowIndex: 1, columnId: "price", value: 8 }], "paste");
    expect((store.getState().data[1] as Row).price).toBe(8);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("applyCellUpdates"))).toHaveLength(1);
    warn.mockRestore();
  });
});
