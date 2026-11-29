import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, cellTypes, defineColumns, type CellType, type ColumnDef, type GridErrorEvent } from "../data-grid";
import { DataGridExportButton, DataGridImportButton, DataGridPrintButton } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/lookup-cell-type";
import type { LookupOption } from "@/registry/default/blocks/data-grid-lookup/lookup-model";
import "@/app/global.css";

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

afterEach(() => vi.restoreAllMocks());

const warnSpy = () => vi.spyOn(console, "warn");
const eventOf = (onError: ReturnType<typeof vi.fn>) => onError.mock.calls[0]![0] as GridErrorEvent;

describe("a throw in an io callback of the app goes to reportError", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("in the onError prop of the export button", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    await render(
      <DataGridProvider data={rows} columns={boomColumns} cellTypes={{ ...cellTypes, boom: boomType }} getRowId={(r) => r.id}>
        <DataGridExportButton
          formats={["csv"]}
          onError={() => {
            throw new Error("app failed");
          }}
        />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    expect(String(reportError.mock.calls[0]![0])).toContain("app failed");
  });

  it("in onImportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "i0", name: "" })}
          onImport={() => Promise.reject(new Error("offline"))}
          onImportError={() => {
            throw new Error("app failed");
          }}
        />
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
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    expect(String(reportError.mock.calls[0]![0])).toContain("app failed");
  });
});

describe("UI add-on failures reach the grid's onError", () => {
  it("export-failed replaces the dev warning, and retry exports again", async () => {
    const warn = warnSpy();
    const onError = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={boomColumns} cellTypes={{ ...cellTypes, boom: boomType }} getRowId={(r) => r.id} onError={onError}>
        <DataGridExportButton formats={["csv"]} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(eventOf(onError)).toMatchObject({ code: "export-failed", message: "Export failed" });
    eventOf(onError).retry!();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
    expect(warn.mock.calls.some((call) => String(call[0]).includes("export failed"))).toBe(false);
  });

  it("print-failed replaces the dev warning", async () => {
    const warn = warnSpy();
    const onError = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} onError={onError}>
        <DataGridPrintButton options={{ source: () => Promise.reject(new Error("offline")) }} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Print" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(eventOf(onError)).toMatchObject({ code: "print-failed", message: "Print failed" });
    expect(typeof eventOf(onError).retry).toBe("function");
    expect(warn.mock.calls.some((call) => String(call[0]).includes("print failed"))).toBe(false);
  });

  it("import-failed keeps the dialog message and replaces the dev warning", async () => {
    const warn = warnSpy();
    const onError = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} onError={onError}>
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
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(eventOf(onError)).toMatchObject({ code: "import-failed", message: "The import could not be completed. Try again." });
    await expect.element(page.getByText("Import file")).toBeInTheDocument();
    expect(warn.mock.calls.some((call) => String(call[0]).includes("onImport rejected"))).toBe(false);
  });

  it("lookup-load-failed names the column, and the editor keeps its Retry", async () => {
    type LookupRow = { id: string; customer: LookupOption };
    const onError = vi.fn();
    const lookupColumns: readonly ColumnDef<LookupRow, unknown>[] = [
      { id: "customer", header: "Customer", accessorKey: "customer", type: "lookup", options: { fetchOptions: () => Promise.reject(new Error("offline")), debounceMs: 0 }, width: 200 },
    ];
    await render(
      <div style={{ width: 400, height: 240 }}>
        <DataGrid aria-label="Rows" data={[{ id: "r1", customer: { value: "c1", label: "Acme" } }]} columns={lookupColumns} getRowId={(r) => r.id} cellTypes={{ lookup: lookupCellType }} onError={onError} />
      </div>,
    );
    await userEvent.dblClick(page.getByRole("gridcell").filter({ hasText: "Acme" }).first());
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(eventOf(onError)).toMatchObject({ code: "lookup-load-failed", message: "Could not load options", columnId: "customer" });
    await expect.element(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});
