import { describe, expect, it } from "vitest";
import { dateCellType, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { buildImportedRows } from "./build-imported-rows";

type Row = { id: string; day: string | null };
const columns: ColumnDef<Row, unknown>[] = [{ id: "day", type: "date", accessorKey: "day", header: "Day" } as never];
const cellTypes = { date: dateCellType } as unknown as Record<string, CellType<Row, unknown, unknown>>;

function build(unreadableMessage?: string) {
  return buildImportedRows<Row>({
    dataRows: [["not a date"]],
    mapping: [{ importColumnIndex: 0, gridColumnId: "day" }],
    columns,
    cellTypes,
    createRow: (index) => ({ id: String(index), day: null }),
    unreadableMessage,
  });
}

describe("import message for unreadable text", () => {
  it("reports the label text in place of the English built-in text", async () => {
    expect((await build("Wert nicht lesbar.")).rejected[0]?.message).toBe("Wert nicht lesbar.");
  });

  it("keeps the built-in text without a label", async () => {
    expect((await build()).rejected[0]?.message).toBe("The text could not be parsed");
  });
});
