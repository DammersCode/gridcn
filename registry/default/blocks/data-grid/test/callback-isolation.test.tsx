import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef } from "../data-grid";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [{ id: "a", name: "A" }];

afterEach(() => vi.unstubAllGlobals());

describe("onRenderedRowsChange", () => {
  it("a throw goes to reportError and the grid keeps rendering", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const view = render(
      <div style={{ height: 300, width: 400 }}>
        <DataGrid columns={columns} data={rows} getRowId={(row) => row.id} onRenderedRowsChange={() => { throw new Error("range threw"); }} />
      </div>,
    );
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    expect(String(reportError.mock.calls[0]![0])).toContain("range threw");
    expect(view.container.querySelector('[role="grid"]')).not.toBeNull();
  });
});
