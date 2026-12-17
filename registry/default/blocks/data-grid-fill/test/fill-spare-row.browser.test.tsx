import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridFill } from "../data-grid-fill";
import "@/app/global.css";

type Row = { id: string; label: string; value: number | null };
const columns = [
  { id: "label", header: "Label", accessorKey: "label" as const, type: "text" as const, width: 120 },
  { id: "value", header: "Value", accessorKey: "value" as const, type: "number" as const, width: 100 },
];

function Harness({ changes, created }: { changes: DataChange<Row>[]; created: string[] }) {
  const { plugin } = useDataGridFill();
  const [data, setData] = useState<readonly Row[]>([
    { id: "r0", label: "L0", value: 2 },
    { id: "r1", label: "L1", value: 4 },
  ]);
  return (
    <DataGridProvider
      data={data}
      columns={columns}
      getRowId={(r) => r.id}
      plugins={[plugin]}
      spareRow
      createRow={(index, ctx) => {
        created.push(ctx.source ?? "");
        return { id: `n${index}`, label: "", value: null };
      }}
      onDataChange={(next, change) => {
        changes.push(change);
        setData(next);
      }}
    >
      <DataGridRoot className="h-75" aria-label="Fill into the spare row">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

const cellOf = (row: number, col: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][aria-colindex="${col + 1}"]`)!;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

describe("fill into the spare row", () => {
  it("continues the series into one new row, as one change", async () => {
    const changes: DataChange<Row>[] = [];
    const created: string[] = [];
    await render(<Harness changes={changes} created={created} />);
    await vi.waitFor(() => expect(cellOf(1, 1)).toBeTruthy());
    await userEvent.click(cellOf(0, 1));
    await cellOf(1, 1).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeTruthy());
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const target = document.querySelector<HTMLElement>("[data-spare-row]")!.querySelectorAll<HTMLElement>('[role="gridcell"][aria-colindex]')[1]!.getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, clientX: target.left + 5, clientY: target.top + 5 }));
    await frame();
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 2 }));
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(created).toEqual(["fill"]);
    expect(changes[0]!.source).toBe("fill");
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 2, row: { id: "n2", value: 6 } }]);
    await vi.waitFor(() => expect(cellOf(2, 1).textContent).toBe("6"));
    expect(document.querySelector("[data-spare-row]")).toBeTruthy();
  });
});
