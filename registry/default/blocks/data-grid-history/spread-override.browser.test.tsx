import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import { DataGrid, type ColumnDef, type DataGridPlugin } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "./data-grid-history";
import "@/app/global.css";

type Row = { id: string; name: string };

const rows: Row[] = [
  { id: "a", name: "Alice" },
  { id: "b", name: "Bob" },
];
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const extraPlugin: DataGridPlugin<Row> = { name: "extra" };

function firstCell(): HTMLElement {
  return document.querySelector<HTMLElement>('[role="gridcell"]')!;
}

function SpreadGrid({ onDataChange, plugins }: { onDataChange?: () => void; plugins?: readonly DataGridPlugin<Row>[] }) {
  const grid = useDataGridState(rows, { getRowId: (r) => r.id });
  const [, setTick] = useState(0);
  return (
    <div style={{ height: 300 }}>
      <button type="button" onClick={() => setTick((t) => t + 1)}>
        Rerender
      </button>
      <output>{grid.data[0]!.name}</output>
      <DataGrid {...grid} columns={columns} className="h-[280px]" {...(onDataChange && { onDataChange })} {...(plugins && { plugins })} />
    </div>
  );
}

async function editRerenderUndo() {
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await userEvent.click(firstCell());
  await userEvent.keyboard("Edited");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => firstCell().textContent).toBe("Edited");
  await userEvent.click(page.getByRole("button", { name: "Rerender" }));
  expect(firstCell().textContent).toBe("Edited");
  expect(document.querySelector("output")!.textContent).toBe("Edited");
  await userEvent.click(firstCell());
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.poll(() => firstCell().textContent).toBe("Alice");
  expect(document.querySelector("output")!.textContent).toBe("Alice");
}

describe("useDataGridState: a prop after the spread joins the hook", () => {
  it("an onDataChange prop runs next to the hook's handler: edit, rerender, undo", async () => {
    const spy = vi.fn();
    await render(<SpreadGrid onDataChange={spy} />);
    await editRerenderUndo();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("a plugins prop keeps the history plugin: edit, rerender, undo", async () => {
    await render(<SpreadGrid plugins={[extraPlugin]} />);
    await editRerenderUndo();
  });
});
