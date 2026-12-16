import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { defineColumns, DataGrid, type DataGridApi } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import "@/app/global.css";

type Row = { id: string; name: string; locked: boolean };

const rows: Row[] = [
  { id: "a", name: "Alpha", locked: false },
  { id: "b", name: "Beta", locked: true },
  { id: "c", name: "Gamma", locked: false },
];
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 150 }] as const);

const checkboxAt = (i: number) => [...document.querySelectorAll<HTMLElement>(gridAttrSelector("markerCell"))][i]!.querySelector<HTMLElement>('[role="checkbox"]')!;

describe("isRowSelectable", () => {
  it("disables the check box of a locked row, skips it on click and on select all, and stays accessible", async () => {
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(
      <main style={{ height: 300 }}>
        <DataGrid ref={apiRef} aria-label="Tasks" data={rows} columns={columns} getRowId={(row) => row.id} rowMarkers="checkbox" isRowSelectable={(row) => !row.locked} />
      </main>,
    );
    await expect.poll(() => apiRef.current).not.toBeNull();
    await expect.poll(() => checkboxAt(1).getAttribute("aria-disabled")).toBe("true");
    expect(checkboxAt(0).getAttribute("aria-disabled")).not.toBe("true");
    await userEvent.click(checkboxAt(1), { force: true });
    // a later click on row a lands after the disabled click, so the ids prove that click checked nothing
    await userEvent.click(checkboxAt(0));
    await expect.poll(() => apiRef.current!.getSelectedRows()).toMatchObject({ ids: ["a"] });
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"] [role="checkbox"]')!);
    await expect.poll(() => apiRef.current!.getSelectedRows()).toMatchObject({ ids: ["a", "c"] });
    await expect.poll(() => document.querySelector('[role="columnheader"] [role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("enableMultiRowSelection", () => {
  it("false hides the select-all box, and a check replaces the checked row", async () => {
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(
      <main style={{ height: 300 }}>
        <DataGrid ref={apiRef} aria-label="Tasks" data={rows} columns={columns} getRowId={(row) => row.id} rowMarkers="checkbox" enableMultiRowSelection={false} />
      </main>,
    );
    await expect.poll(() => apiRef.current).not.toBeNull();
    expect(document.querySelector('[role="columnheader"] [role="checkbox"]')).toBeNull();
    await userEvent.click(checkboxAt(0));
    await userEvent.click(checkboxAt(2));
    await expect.poll(() => apiRef.current!.getSelectedRows()).toMatchObject({ ids: ["c"] });
  });
});
