import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; status: string };

const pendingSchema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<never>(() => {}) } };

const columns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: ["Open", "Done"] }, validate: pendingSchema as never }] as const);

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="status"]')!;

describe("select editor", () => {
  it("closes on Escape while an async validation of a pick is pending and writes nothing", async () => {
    const changes: (readonly Row[])[] = [];
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(<DataGrid ref={apiRef} defaultData={[{ id: "r0", status: "Open" }]} onDataChange={(rows) => changes.push(rows)} columns={columns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
    await userEvent.dblClick(cellOf());
    await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: "Done" }));
    await expect.poll(() => document.querySelector('[role="listbox"]')).toBeNull();
    const before = apiRef.current!.store.getState();
    expect(before.editing?.columnId).toBe("status");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => apiRef.current?.store.getState().editing).toBeNull();
    const after = apiRef.current!.store.getState();
    expect({ activeCell: after.activeCell, selection: after.selection.current }).toEqual({ activeCell: before.activeCell, selection: before.selection.current });
    expect(changes).toHaveLength(0);
  });
});
