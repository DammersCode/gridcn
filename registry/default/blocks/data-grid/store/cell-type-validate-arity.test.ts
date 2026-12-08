import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";
import { cellTypes } from "../cell-types/cell-types";

const legacyValidate = (value: unknown, _row: unknown, options: unknown, labels: unknown) => (value === "x" && options && labels ? "bad" : null);
const ctxValidate = (value: unknown, _row: unknown, ctx: unknown) => (value === "x" && ctx ? "bad" : null);

function mountWith(validate: (...args: never[]) => string | null) {
  const props = { data: [{ id: "a" }], columns: [{ id: "c", header: "C", type: "legacy" }], getRowId: (row: unknown) => String(Reflect.get(Object(row), "id")), cellTypes: { legacy: { ...cellTypes.text, validate } } } as unknown as InternalSyncProps; // a 2.1 validate shape the cell type types refuse
  const store = createDataGridStore(props);
  getInternalActions(store)._syncConfig(props);
  getInternalActions(store)._syncConfig(props);
}

afterEach(() => vi.restoreAllMocks());

describe("cell type validate in the 2.1 form", () => {
  it("warns once per grid when a cell type validate declares a fourth parameter", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mountWith(legacyValidate);
    mountWith(legacyValidate);
    const hits = warn.mock.calls.filter(([message]) => String(message).includes('the validate of cell type "legacy" declares a fourth parameter'));
    expect(hits).toHaveLength(2);
  });

  it("stays silent for the (value, row, ctx) form", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mountWith(ctxValidate);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("declares a fourth parameter"))).toHaveLength(0);
  });
});
