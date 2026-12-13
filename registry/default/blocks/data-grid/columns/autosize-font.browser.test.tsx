import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type ColumnDef, type DataGridApi } from "../data-grid";
import { measureTextWidths } from "./measure-column-text";
import "@/app/global.css";

type Row = { id: string; n: number; text: string };
const long = "A long text that needs a wide column to show whole";

it("autosizes a text column in the cell font when the first mounted cell is a number cell", async () => {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  const columns = [
    { id: "n", header: "N", accessorKey: "n", type: "number" },
    { id: "text", header: "T", accessorKey: "text", width: 80 },
  ] as unknown as readonly ColumnDef<Row, unknown>[];
  await render(
    <div style={{ width: 900, height: 200, fontSize: "20px" }}>
      <DataGrid ref={apiRef} defaultData={[{ id: "r", n: 1, text: long }]} columns={columns} getRowId={(r) => r.id} />
    </div>,
  );
  await expect.poll(() => document.querySelector('[role="gridcell"][data-column-id="text"]')).not.toBeNull();
  // a pass must set its own font: the shared canvas holds whatever the last measure used
  measureTextWidths(["x"], "5px serif");
  apiRef.current!.store.getState().actions.autosizeColumns({ columnIds: ["text"], includeHeader: false });
  const cell = document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="text"]')!;
  await expect.poll(() => cell.getBoundingClientRect().width).toBeGreaterThan(200);
  for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
  const span = [...cell.querySelectorAll<HTMLElement>("*")].find((el) => el.textContent === long && el.children.length === 0)!;
  // the text is an inline element, whose scrollWidth Chromium reads as 0, so its box is compared to the cell content edge
  expect(span.getBoundingClientRect().right).toBeLessThanOrEqual(cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight));
});
