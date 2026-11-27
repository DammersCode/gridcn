import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; joined: string | null };

const columns = defineColumns<Row>()([{ id: "joined", header: "Joined", accessorKey: "joined", type: "date", width: 200 }] as const);

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="joined"]')!;
const editor = () => document.querySelector<HTMLElement>("[data-grid-cell-editor]");
const inputOf = () => editor()?.querySelector<HTMLInputElement>("input") ?? null;

async function startEdit(gridColumns: typeof columns, onDataChange?: (rows: readonly Row[]) => void): Promise<HTMLInputElement> {
  await render(<DataGrid defaultData={[{ id: "r0", joined: "2026-11-27" }]} onDataChange={onDataChange} columns={gridColumns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(inputOf).not.toBeNull();
  return inputOf()!;
}

describe("date editor", () => {
  it("keeps Tab and Shift+Tab inside the editor, wrapping at both ends", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit(columns, (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar'] button")).not.toBeNull();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(editor()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(input);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(input);
    expect(changes).toHaveLength(0);
  });

  it("closes on Escape while an async validation is pending and writes nothing", async () => {
    const changes: (readonly Row[])[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<never>(() => {}) } };
    const input = await startEdit([{ ...columns[0], validate: schema }] as unknown as typeof columns, (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-11-28{Enter}");
    await expect.poll(() => inputOf()?.readOnly).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });
});
