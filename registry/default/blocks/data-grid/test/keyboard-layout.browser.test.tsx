import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type DataGridApi } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; name: string };

const rows: Row[] = Array.from({ length: 4 }, (_, i) => ({ id: `row-${i}`, name: `Person ${i}` }));
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 150 }] as const);

describe("keyboard layouts and binding hints", () => {
  it("Ctrl+A selects every row on a Cyrillic layout, where the key reports ф", async () => {
    const apiRef = { current: null as DataGridApi<Row> | null };
    await render(<DataGrid ref={apiRef} data={rows} columns={columns} getRowId={(r) => r.id} className="h-[300px]" aria-label="People" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(page.getByText("Person 1"));
    const cell = document.activeElement as HTMLElement;
    cell.dispatchEvent(new KeyboardEvent("keydown", { key: "ф", code: "KeyA", ctrlKey: true, bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(apiRef.current!.getSelection().range?.end.rowId).toBe("row-3"));
  });

  it("warns that the plus key cannot be bound", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await render(<DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[300px]" aria-label="People" keymap={{ selectAll: ["mod++"] }} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(warn.mock.calls.some((call) => String(call[0]).includes("the plus key cannot be bound"))).toBe(true);
    warn.mockRestore();
  });
});
