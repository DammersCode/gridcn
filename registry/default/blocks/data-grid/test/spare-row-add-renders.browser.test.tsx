import { trackRenders } from "./render-counter.test-helper";
import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; name: string };
const columns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 180 }];
const start: Row[] = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, name: `Person ${i}` }));
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function Host() {
  const [data, setData] = useState<readonly Row[]>(start);
  return (
    <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} rowMarkers="number" spareRow createRow={() => ({ id: `new${data.length}`, name: "" })} onDataChange={(rows) => setData(rows)}>
      <DataGridRoot className="h-75 w-100" aria-label="Spare row renders">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

describe("renders of a click on the spare row", () => {
  it("renders the new row only, no existing data row", async () => {
    const tracker = trackRenders();
    await render(<Host />);
    const plus = () => document.querySelector<HTMLElement>("[data-spare-row] [data-grid-marker-cell] button");
    await vi.waitFor(() => expect(plus()).toBeTruthy());
    await frames();
    tracker.reset();
    await userEvent.click(plus()!);
    await vi.waitFor(() => expect(document.querySelectorAll('[data-grid-rows-canvas] [role="row"]:not([data-spare-row])')).toHaveLength(6));
    await frames();
    expect(tracker.count("DataGridRow")).toBe(1);
  });
});
