// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a hook that throws in a server render", () => {
  it("prints one console error and never calls reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("boom");
    const props = { data: [{ id: "a" }, { id: "b" }], columns: [{ id: "id", header: "Id", accessorKey: "id" }], getRowId: (row: Row) => row.id, getRowHeight: () => { throw boom; } } as unknown as InternalSyncProps;
    createDataGridStore(props);
    await Promise.resolve();
    expect(reportError).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([["[data-grid] getRowHeight threw, so the row takes the grid row height:", boom]]);
  });
});
