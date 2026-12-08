import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGrid, type ColumnDef } from "../data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "../store";

const load = vi.hoisted(() => ({ fail: true }));

vi.mock("../cell-types/select-editor", async (importOriginal) => {
  if (load.fail) throw new Error("chunk failed");
  return importOriginal();
});

type Row = { id: string; status: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 160, options: { choices: ["Open", "Done"] } }];

let store: StoreApi<DataGridStoreState> | null = null;
function StoreCapture() {
  store = useDataGridRawStore();
  return null;
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
});
afterEach(cleanup);

describe("select editor chunk", () => {
  it("ends the edit when the chunk fails to load, and loads it again on the next edit", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<DataGrid data={[{ id: "r0", status: "Open" }]} columns={columns} getRowId={(r) => r.id} plugins={[{ name: "capture", Mount: StoreCapture }]} />);
    act(() => store!.getState().actions.startEditingAt({ col: 0, row: 0 }));
    expect(store!.getState().editing).not.toBeNull();
    await vi.waitFor(() => expect(store!.getState().editing).toBeNull());
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("the select editor failed to load:"), expect.anything());

    load.fail = false;
    act(() => store!.getState().actions.startEditingAt({ col: 0, row: 0 }));
    await vi.waitFor(() => expect(document.querySelector('[data-grid-cell-editor]')).not.toBeNull());
    expect(store!.getState().editing).not.toBeNull();
    consoleError.mockRestore();
  });
});
