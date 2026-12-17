import { trackRenders } from "./render-counter.test-helper";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import type { ColumnDef } from "../types";
import "@/app/global.css";

type Row = { id: string; name: string };
const columns: ColumnDef<Row>[] = [{ id: "name", header: "Name", accessorKey: "name", width: 180 }];
const data: Row[] = Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, name: `Person ${i}` }));
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

describe("renders of the spare row during a scroll", () => {
  it("renders it on no scroll step of a 100k grid", async () => {
    const tracker = trackRenders();
    await render(<DataGrid data={data} columns={columns} getRowId={(r) => r.id} spareRow createRow={() => ({ id: "new", name: "" })} className="h-75 w-100" />);
    await vi.waitFor(() => expect(document.querySelector("[data-spare-row]")).toBeTruthy());
    await frames();
    expect(tracker.count("DataGridSpareRow")).toBeGreaterThan(0);
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    const windowStart = () => Number(document.querySelector<HTMLElement>("[data-grid-rows-canvas]")!.dataset["gridWindowStart"]);
    tracker.reset();
    for (let step = 1; step <= 10; step++) {
      scroller.scrollTop = step * 1_000;
      await frames();
    }
    await vi.waitFor(() => expect(windowStart()).toBeGreaterThan(200));
    expect(tracker.count("DataGridBody")).toBeGreaterThan(0);
    expect({ row: tracker.count("DataGridSpareRow"), cells: tracker.count("SpareCell") }).toEqual({ row: 0, cells: 0 });
  });
});
