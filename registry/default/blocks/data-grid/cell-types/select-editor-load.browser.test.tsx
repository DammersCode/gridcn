import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

const load = vi.hoisted(() => ({ release: () => {} }));

vi.mock("@/registry/default/blocks/data-grid/cell-types/select-editor", async (importOriginal) => {
  await new Promise<void>((resolve) => (load.release = resolve));
  return importOriginal();
});

type Row = { id: string; status: string };
const columns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: [{ value: "o", label: "Open" }, "Done"] } }] as const);
const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="status"]')!;

async function mount() {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(<DataGrid ref={apiRef} defaultData={[{ id: "r0", status: "o" }]} columns={columns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
  return () => apiRef.current!.store.getState().editing;
}

describe("select editor load", () => {
  it("shows the label while the chunk loads, ends the edit on Escape, and opens the list on the next edit", async () => {
    const editing = await mount();
    await userEvent.dblClick(cellOf());
    await expect.poll(editing).not.toBeNull();
    expect(cellOf().textContent).toContain("Open");
    await userEvent.keyboard("{Escape}");
    await expect.poll(editing).toBeNull();
    load.release();
    await userEvent.dblClick(cellOf());
    await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
  });
});
