import { page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, cellTypes, defineColumns, type CellType, type ColumnDef } from "../data-grid";
import { DataGridExportButton, DataGridImportButton, DataGridPrintButton } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/lookup-cell-type";
import type { LookupOption } from "@/registry/default/blocks/data-grid-lookup/lookup-model";
import "@/app/global.css";

// Without any handler, each operational failure of a UI add-on writes a development warning.

type Row = { id: string; name: string };
const rows: Row[] = [{ id: "r0", name: "Alice" }];

const boomType: CellType = {
  ...cellTypes.text,
  toText: () => {
    throw new Error("boom");
  },
} as CellType;
const boomColumns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "boom" as "text", width: 140 }] as const);
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 }] as const);

let reportError: ReturnType<typeof vi.fn>;
let consoleError: MockInstance;
let consoleWarn: MockInstance;

beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const warned = (text: string) => consoleWarn.mock.calls.some((call) => String(call[0]).includes(text));

describe("UI add-on failures without handlers", () => {
  it("export-failed: a failing csv export logs a dev warning", async () => {
    await render(
      <DataGridProvider data={rows} columns={boomColumns} cellTypes={{ ...cellTypes, boom: boomType }} getRowId={(r) => r.id}>
        <DataGridExportButton formats={["csv"]} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(warned("csv export failed")).toBe(true));
    expect(reportError).not.toHaveBeenCalled();
  });

  it("print-failed: a failing print logs a dev warning", async () => {
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridPrintButton options={{ source: () => Promise.reject(new Error("offline")) }} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Print" }));
    await vi.waitFor(() => expect(warned("print failed")).toBe(true));
    expect(reportError).not.toHaveBeenCalled();
  });

  it("import-failed: a rejected onImport keeps the dialog open and logs a dev warning", async () => {
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "i0", name: "" })} onImport={() => Promise.reject(new Error("offline"))} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(input!, new File(["Name\nBob"], "people.csv", { type: "text/csv" }));
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByText("Import file")).toBeInTheDocument();
    await vi.waitFor(() => expect(warned("onImport rejected")).toBe(true));
    expect(reportError).not.toHaveBeenCalled();
  });

  it("lookup-load-failed: a rejected fetchOptions shows Retry and logs a dev warning", async () => {
    type LookupRow = { id: string; customer: LookupOption };
    const lookupColumns: readonly ColumnDef<LookupRow, unknown>[] = [
      { id: "customer", header: "Customer", accessorKey: "customer", type: "lookup", options: { fetchOptions: () => Promise.reject(new Error("offline")), debounceMs: 0 }, width: 200 },
    ];
    await render(
      <div style={{ width: 400, height: 240 }}>
        <DataGrid aria-label="Rows" data={[{ id: "r1", customer: { value: "c1", label: "Acme" } }]} columns={lookupColumns} getRowId={(r) => r.id} cellTypes={{ lookup: lookupCellType }} />
      </div>,
    );
    await userEvent.dblClick(page.getByRole("gridcell").filter({ hasText: "Acme" }).first());
    await expect.element(page.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(reportError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(warned("[data-grid] lookup-load-failed:")).toBe(true));
  });
});
