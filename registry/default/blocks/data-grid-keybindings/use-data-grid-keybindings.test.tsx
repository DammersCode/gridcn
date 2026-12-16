import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataGridPlugin } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridKeybindings, type UseDataGridKeybindingsResult } from "./use-data-grid-keybindings";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [{ id: "r1", name: "a" }];

afterEach(cleanup);

describe("useDataGridKeybindings", () => {
  it("keeps the plugin and the open dialog when className changes, and the dialog takes the new class", () => {
    const plugins: DataGridPlugin<unknown>[] = [];
    let latest: UseDataGridKeybindingsResult | null = null;
    function Grid({ className }: { className: string }) {
      const keybindings = useDataGridKeybindings({ className });
      latest = keybindings;
      plugins.push(keybindings.plugin);
      return (
        <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id} plugins={[keybindings.plugin]}>
          <DataGridRoot />
        </DataGridProvider>
      );
    }
    const view = render(<Grid className="uppercase" />);
    act(() => latest!.open());
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("uppercase");

    view.rerender(<Grid className="lowercase" />);
    expect(new Set(plugins).size).toBe(1);
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(dialog).toHaveClass("lowercase");
  });
});
