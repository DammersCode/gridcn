import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, cellTypes, defineColumns, type CellType, type ColumnDef, type GridErrorEvent } from "../data-grid";
import { DataGridExportButton, DataGridImportButton, DataGridPrintButton } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/lookup-cell-type";
import type { LookupOption } from "@/registry/default/blocks/data-grid-lookup/lookup-model";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridStoreApi, type DataGridStoreState } from "../store";
import { resetWarnDevOnce } from "../is-dev";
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
    expect(eventOf(onError)).toMatchObject({ code: "lookup-load-failed", message: "Could not load options.", columnId: "customer" });
    await expect.element(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("lookup-load-failed goes to the onError of the column options in place of the grid's", async () => {
    type LookupRow = { id: string; customer: LookupOption };
    const onError = vi.fn();
    const own = vi.fn();
    const lookupColumns: readonly ColumnDef<LookupRow, unknown>[] = [
      { id: "customer", header: "Customer", accessorKey: "customer", type: "lookup", options: { fetchOptions: () => Promise.reject(new Error("offline")), debounceMs: 0, onError: own }, width: 200 },
    ];
    await render(
      <div style={{ width: 400, height: 240 }}>
        <DataGrid aria-label="Rows" data={[{ id: "r1", customer: { value: "c1", label: "Acme" } }]} columns={lookupColumns} getRowId={(r) => r.id} cellTypes={{ lookup: lookupCellType }} onError={onError} />
      </div>,
    );
    await userEvent.dblClick(page.getByRole("gridcell").filter({ hasText: "Acme" }).first());
    await vi.waitFor(() => expect(own).toHaveBeenCalled());
    expect(eventOf(own)).toMatchObject({ code: "lookup-load-failed", columnId: "customer" });
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("io buttons: own callbacks, aborts, retries, and setup blocks", () => {
  const frames = async (count = 10) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  };
  function ExportGrid({ boom, onError, own, button = true }: { boom: boolean; onError?: (event: GridErrorEvent) => void; own?: (error: unknown) => void; button?: boolean }) {
    return (
      <DataGridProvider data={rows} columns={boom ? boomColumns : columns} cellTypes={{ ...cellTypes, boom: boomType }} getRowId={(r) => r.id} onError={onError}>
        {button && <DataGridExportButton formats={["csv"]} onError={own} />}
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  it("leaves an export failure to the onError of the button", async () => {
    const onError = vi.fn();
    const own = vi.fn();
    await render(<ExportGrid boom onError={onError} own={own} />);
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(own).toHaveBeenCalledTimes(1));
    expect(onError).not.toHaveBeenCalled();
  });

  it("runs a stored export retry with the current setup, and not after unmount", async () => {
    const onError = vi.fn();
    const view = await render(<ExportGrid boom onError={onError} />);
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    const first = (onError.mock.calls[0]![0] as GridErrorEvent).retry!;
    await view.rerender(<ExportGrid boom={false} onError={onError} />);
    first();
    await frames();
    expect(onError).toHaveBeenCalledTimes(1);
    await view.rerender(<ExportGrid boom onError={onError} />);
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
    const second = (onError.mock.calls[1]![0] as GridErrorEvent).retry!;
    await view.rerender(<ExportGrid boom onError={onError} button={false} />);
    second();
    await frames();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it("skips a stored export retry while another export runs", async () => {
    const onError = vi.fn();
    const output = vi.fn(() => new Promise<void>(() => {}));
    function Grid({ boom }: { boom: boolean }) {
      return (
        <DataGridProvider data={rows} columns={boom ? boomColumns : columns} cellTypes={{ ...cellTypes, boom: boomType }} getRowId={(r) => r.id} onError={onError}>
          <DataGridExportButton formats={["csv"]} options={{ output }} />
        </DataGridProvider>
      );
    }
    const view = await render(<Grid boom />);
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    const retry = (onError.mock.calls[0]![0] as GridErrorEvent).retry!;
    await view.rerender(<Grid boom={false} />);
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await vi.waitFor(() => expect(output).toHaveBeenCalledTimes(1));
    retry();
    await frames();
    expect(output).toHaveBeenCalledTimes(1);
  });

  it("treats a print aborted through options.signal as no failure", async () => {
    const onError = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} onError={onError}>
        <DataGridPrintButton options={{ signal: AbortSignal.abort(), source: () => Promise.reject(new Error("offline")) }} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Print" }));
    await frames();
    expect(onError).not.toHaveBeenCalled();
  });

  it("leaves an import failure to the onError of the button", async () => {
    const onError = vi.fn();
    const own = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} onError={onError}>
        <DataGridImportButton createRow={(): Row => ({ id: "i0", name: "" })} onImport={() => Promise.reject(new Error("offline"))} onError={own} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["Name\nBob"], "people.csv", { type: "text/csv" }));
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await vi.waitFor(() => expect(own).toHaveBeenCalledTimes(1));
    expect(eventOf(own)).toMatchObject({ code: "import-failed", message: "The import could not be completed. Try again." });
    expect(onError).not.toHaveBeenCalled();
  });

  it("still calls the deprecated onImportError, and warns once in development that it moved to onError", async () => {
    resetWarnDevOnce();
    const warn = warnSpy();
    const onError = vi.fn();
    const own = vi.fn();
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} onError={onError}>
        <DataGridImportButton createRow={(): Row => ({ id: "i0", name: "" })} onImport={() => Promise.reject(new Error("offline"))} onImportError={own} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["Name\nBob"], "people.csv", { type: "text/csv" }));
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await vi.waitFor(() => expect(own).toHaveBeenCalledTimes(1));
    expect(onError).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter(([text]) => String(text).includes("`onImportError` is deprecated"))).toHaveLength(1);
  });

  it("keeps a setup block of the default append in the dialog and out of onError", async () => {
    const onError = vi.fn();
    let store!: StoreApi<DataGridStoreState>;
    function Probe() {
      store = useDataGridStoreApi();
      return null;
    }
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} onError={onError}>
        <Probe />
        <DataGridImportButton createRow={(): Row => ({ id: "i0", name: "" })} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["Name\nBob"], "people.csv", { type: "text/csv" }));
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    const confirm = page.getByRole("button", { name: "Import", exact: true }).element() as HTMLButtonElement;
    // The block lands between the click and the default append, before the dialog can disable its button.
    confirm.click();
    store.setState({ readOnly: true });
    await expect.element(page.getByText("Import is not available: this grid is read-only.").first()).toBeInTheDocument();
    await frames();
    expect(onError).not.toHaveBeenCalled();
  });

  it("sends a throw of getRowId in the default append to the onError of the button", async () => {
    const onError = vi.fn();
    const own = vi.fn();
    const failure = new Error("no id");
    const getRowId = (r: Row) => {
      if (r.id === "i0") throw failure;
      return r.id;
    };
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={getRowId} onError={onError}>
        <DataGridImportButton createRow={(): Row => ({ id: "i0", name: "" })} onError={own} />
        <DataGridRoot aria-label="Rows" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["Name\nBob"], "people.csv", { type: "text/csv" }));
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await vi.waitFor(() => expect(own).toHaveBeenCalledTimes(1));
    expect(eventOf(own)).toMatchObject({ code: "import-failed", error: failure });
    expect(onError).not.toHaveBeenCalled();
  });
});
