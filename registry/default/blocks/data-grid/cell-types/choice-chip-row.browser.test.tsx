import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, textCellType, type CellType, type ColumnDef, type DataGridApi } from "../data-grid";
import { CHOICE_CHIP_ROW_CLASS, ChoiceChip } from "./choice-chip";
import { readChipMetrics } from "../columns/measure-chips";
import "@/app/global.css";

type Row = { id: string; flags: string[] };

// An own chip type drawn as the docs say: only the row class around the chips.
const flagsCellType = {
  ...textCellType,
  Cell: ({ value }: { value: unknown }) => (
    <span className={CHOICE_CHIP_ROW_CLASS}>
      {(value as string[]).map((flag) => <ChoiceChip key={flag} label={flag} />)}
    </span>
  ),
  chips: (value: unknown) => ({ labels: value as string[] }),
} as unknown as CellType;

const frames = async () => {
  for (let frame = 0; frame < 4; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

describe("CHOICE_CHIP_ROW_CLASS", () => {
  it("alone lays out an own chip row with the gap that autosize measures, and autosize clips no chip", async () => {
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    const columns: ColumnDef<Row, unknown>[] = [{ id: "flags", header: "F", accessorKey: "flags", type: "flags", width: 60 }];
    await render(
      <div style={{ width: 800, height: 200 }}>
        <DataGrid ref={apiRef} defaultData={[{ id: "r1", flags: ["Urgent", "Billing", "Follow-up"] }]} columns={columns} getRowId={(r) => r.id} cellTypes={{ flags: flagsCellType }} />
      </div>,
    );
    await frames();
    const cell = document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="flags"]')!;
    const chips = [...cell.querySelectorAll<HTMLElement>('[data-slot="choice-chip"]')];
    const measuredGap = readChipMetrics(cell).gap;
    expect(measuredGap).toBeGreaterThan(0);
    expect(chips[1]!.getBoundingClientRect().left - chips[0]!.getBoundingClientRect().right).toBeCloseTo(measuredGap, 0);

    const widths = apiRef.current!.store.getState().actions.autosizeColumns({ columnIds: ["flags"] });
    await expect.poll(() => Math.round(cell.getBoundingClientRect().width)).toBe(Math.round(widths["flags"]!));
    await frames();
    const last = chips.at(-1)!.getBoundingClientRect();
    expect(last.top).toBe(chips[0]!.getBoundingClientRect().top);
    expect(cell.getBoundingClientRect().right - last.right).toBeGreaterThanOrEqual(0);
    expect(chips.map((chip) => chip.querySelector("bdi")!.scrollWidth > chip.querySelector("bdi")!.clientWidth)).toEqual([false, false, false]);
  });
});
