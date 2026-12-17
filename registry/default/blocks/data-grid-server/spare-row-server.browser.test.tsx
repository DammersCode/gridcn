import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows, type ServerRowsAnswer, type ServerRowsRequest } from "./use-data-grid-server-rows";
import "@/app/global.css";

type Row = { id: string; name: string };
const COUNT = 100_000;
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 180 }] as const);

const fetchRows = ({ start, end }: ServerRowsRequest): Promise<ServerRowsAnswer<Row>> =>
  Promise.resolve({ rows: Array.from({ length: Math.max(0, Math.min(end, COUNT) - start) }, (_, i) => ({ id: `r${start + i}`, name: `Person ${start + i}` })), totalRowCount: COUNT });

function ServerGrid() {
  const server = useDataGridServerRows<Row>({ mode: "scroll", loadDelayMs: 0, getRowId: (row) => row.id, fetchRows, blockSize: 50, overscan: 5 });
  return (
    <div style={{ height: 300, width: 300 }}>
      <DataGridProvider {...server.providerProps} columns={columns} spareRow createRow={() => ({ id: "new", name: "" })}>
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}

describe("the spare row of a scroll source", () => {
  it("is absent at the top and renders inline after the last row once the end loads", async () => {
    const { container } = await render(<ServerGrid />);
    await expect.poll(() => container.querySelector("[role=row][aria-rowindex='2']")?.textContent).toContain("Person 0");
    expect(container.querySelector("[data-spare-row]")).toBeNull();
    const scroller = container.querySelector<HTMLElement>("[role=grid]")!;
    // before the styles apply, the grid is as tall as its content and cannot scroll
    await expect.poll(() => scroller.scrollHeight > scroller.clientHeight).toBe(true);
    scroller.scrollTop = scroller.scrollHeight;
    await expect.poll(() => container.querySelector("[data-spare-row]"), { timeout: 5000 }).not.toBeNull();
    await expect.poll(() => container.textContent).toContain(`Person ${COUNT - 1}`);
    const spare = container.querySelector<HTMLElement>("[data-spare-row]")!;
    const last = [...container.querySelectorAll<HTMLElement>("[role=row]")].find((row) => row.textContent?.includes(`Person ${COUNT - 1}`))!;
    expect(spare.getBoundingClientRect().top).toBeGreaterThanOrEqual(last.getBoundingClientRect().bottom - 1);
    expect(spare.getAttribute("aria-rowindex")).toBe(String(COUNT + 2));
  });
});
