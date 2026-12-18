import { useState } from "react";
import { userEvent } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, textCellType } from "@/registry/default/blocks/data-grid/data-grid";
import type { CellType } from "@/registry/default/blocks/data-grid/types";
import "@/app/global.css";

type Row = { id: string; name: string };
const boom = new Error("editor boom");

function DraftThrowsOnX({ value, onChange }: { value: unknown; onChange(v: unknown): void }) {
  const [text, setText] = useState(String(value));
  if (text.includes("x")) throw boom;
  return (
    <input
      autoFocus
      aria-label="editor"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(event.target.value);
      }}
    />
  );
}

const throwingType = { ...textCellType, Editor: DraftThrowsOnX } as unknown as CellType;
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "boom" as "text" }]);
const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="name"]')!;

let reportError: ReturnType<typeof vi.fn>;
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("an Editor that throws while the user types", () => {
  it("ends the edit, keeps the old value, and returns the focus to the cell", async () => {
    const onDataChange = vi.fn();
    const onEditEnd = vi.fn();
    await render(<DataGrid aria-label="Rows" defaultData={[{ id: "r0", name: "N0" }]} onDataChange={onDataChange} onEditEnd={onEditEnd} columns={columns} cellTypes={{ boom: throwingType }} getRowId={(r) => r.id} className="h-[200px] w-[400px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("editor");
    await userEvent.keyboard("x");
    await expect.poll(() => cellOf().textContent).toBe("N0");
    expect(cellOf().querySelector("input")).toBeNull();
    await expect.poll(() => document.activeElement).toBe(cellOf());
    expect(onDataChange).not.toHaveBeenCalled();
    expect(reportError.mock.calls).toEqual([[boom]]);
    expect(onEditEnd.mock.calls.map(([event]) => event.reason)).toEqual(["error"]);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("editor");
  });
});
