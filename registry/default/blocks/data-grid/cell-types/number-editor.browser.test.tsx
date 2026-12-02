import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; amount: number | null };

const columns = defineColumns<Row>()([{ id: "amount", header: "Amount", accessorKey: "amount", type: "number", width: 140 }] as const);

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="amount"]')!;

const percentColumns = defineColumns<Row>()([
  { id: "amount", header: "Amount", accessorKey: "amount", type: "number", width: 140, options: { format: { style: "percent" }, editAsPercent: true, max: 1 } },
] as const);

async function startEdit(rows: Row[], onDataChange?: (rows: readonly Row[]) => void, gridColumns: typeof columns | typeof percentColumns = columns): Promise<HTMLInputElement> {
  await render(<DataGrid defaultData={rows} onDataChange={onDataChange} columns={gridColumns} getRowId={(r) => r.id} className="h-[200px] w-[400px]" />);
  await userEvent.click(cellOf());
  await userEvent.keyboard("{F2}");
  await expect.poll(() => cellOf().querySelector("input")).not.toBeNull();
  return cellOf().querySelector("input")!;
}

describe("number editor", () => {
  it("keeps the number end-aligned like the display cell", async () => {
    const input = await startEdit([{ id: "r0", amount: 1234 }]);
    expect(["right", "end"]).toContain(getComputedStyle(input).textAlign);
  });

  it("commits the typed number on Enter", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit([{ id: "r0", amount: 1 }], (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("12.5{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.amount).toBe(12.5);
  });

  it("opens a de-DE value that looks like a thousands group without a trailing zero", async () => {
    const german = defineColumns<Row>()([{ id: "amount", header: "Amount", accessorKey: "amount", type: "number", options: { locale: "de-DE" }, width: 140 }] as const);
    const input = await startEdit([{ id: "r0", amount: 1.234 }], undefined, german as unknown as typeof columns);
    expect(input.value).toBe("1.234");
  });

  it("reads an edited seed in the plain grammar on a de-DE column, and other text in the locale", async () => {
    const changes: (readonly Row[])[] = [];
    const german = defineColumns<Row>()([{ id: "amount", header: "Amount", accessorKey: "amount", type: "number", options: { locale: "de-DE" }, width: 140 }] as const);
    const input = await startEdit([{ id: "r0", amount: 12.5 }], (rows) => changes.push(rows), german as unknown as typeof columns);
    expect(input.value).toBe("12.5");
    await userEvent.keyboard("55{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.amount).toBe(12.555);
    await userEvent.keyboard("{F2}");
    await expect.poll(() => cellOf().querySelector("input")).not.toBeNull();
    cellOf().querySelector("input")!.select();
    await userEvent.keyboard("1.234,5{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.amount).toBe(1234.5);
  });

  it("shows unreadable typed text as the cell error and keeps the editor open", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit([{ id: "r0", amount: 1 }], (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("abc{Enter}");
    await expect.poll(() => cellOf().getAttribute("aria-invalid")).toBe("true");
    expect(cellOf().querySelector('[role="alert"]')?.textContent).toBe("Could not read this value.");
    expect(cellOf().querySelector("input")?.value).toBe("abc");
    expect(changes).toHaveLength(0);
  });

  it("drops the draft on Escape and keeps the value", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit([{ id: "r0", amount: 7 }], (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("99{Escape}");
    await expect.poll(() => cellOf().querySelector("input")).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("edits a percent column in percentage points with editAsPercent", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit([{ id: "r0", amount: 0.25 }], (rows) => changes.push(rows), percentColumns);
    expect(input.value).toBe("25");
    await userEvent.keyboard("{ArrowUp}");
    expect(input.value).toBe("26");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.amount).toBe(0.26);
    expect(cellOf().textContent).toBe("26%");
  });

  it("seeds a stored text that is not a number as it is, and steps nothing from it", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit([{ id: "r0", amount: "see note" as never }], (rows) => changes.push(rows), percentColumns);
    expect(input.value).toBe("see note");
    await userEvent.keyboard("{ArrowUp}");
    expect(input.value).toBe("see note");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => cellOf().querySelector("input")).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("steps nothing from a stored text that is not a number without editAsPercent", async () => {
    const input = await startEdit([{ id: "r0", amount: "see note" as never }]);
    expect(input.value).toBe("see note");
    await userEvent.keyboard("{ArrowUp}");
    expect(input.value).toBe("see note");
  });
});
