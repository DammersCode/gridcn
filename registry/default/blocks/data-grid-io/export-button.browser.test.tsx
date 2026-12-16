import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, cellTypes, defineColumns, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridExportButton, type ExportErrorEvent } from "./data-grid-io";
// real stylesheet so Tailwind's `grid`/dropdown utilities actually apply
import "@/app/global.css";

type Row = { id: string; name: string; note: string };

function makeRows(): Row[] {
  return [
    { id: "r0", name: "Alice", note: "hello, world" },
    { id: "r1", name: "Bob", note: "plain" },
  ];
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "note", header: "Note", accessorKey: "note", type: "text", width: 200 },
] as const);

function renderGrid(formats?: readonly ("xlsx" | "csv")[]) {
  return render(
    <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
      <DataGridExportButton formats={formats} />
      <DataGridRoot className="h-[200px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

describe("DataGridExportButton (browser)", () => {
  it("names the single-format button Cancel export while a tracked export runs", async () => {
    let release!: () => void;
    const output = () => new Promise<void>((resolve) => (release = resolve));
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridExportButton formats={["csv"]} options={{ output }} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await expect.element(page.getByRole("button", { name: "Cancel export" })).toHaveAttribute("aria-busy", "true");
    release();
    await expect.element(page.getByRole("button", { name: "Export" })).not.toHaveAttribute("aria-busy");
  });
  it("formats={['csv']} exports on click without opening a menu", async () => {
    const createObjectURL = vi.fn(() => "blob:mock-url");
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await renderGrid(["csv"]);
      await page.getByRole("button", { name: /export/i }).click();
      await vi.waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
      expect(document.querySelector('[role="menuitem"]')).toBeNull();
    } finally {
      anchorClick.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it("csv export click triggers a DOM-attached download anchor with the right filename and RFC4180 content, revoke deferred", async () => {
    let capturedBlob: Blob | null = null;
    const createObjectURL = vi.fn((blob: Blob) => {
      capturedBlob = blob;
      return "blob:mock-url";
    });
    const revokeObjectURL = vi.fn();
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    let capturedAnchor: HTMLAnchorElement | null = null;
    let wasConnectedDuringClick = false;
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi
      .spyOn(document, "createElement")
      .mockImplementation((tagName: string, options?: ElementCreationOptions) => {
        const el = originalCreateElement(tagName, options);
        if (tagName === "a") {
          capturedAnchor = el as HTMLAnchorElement;
          el.click = vi.fn(() => {
            wasConnectedDuringClick = el.isConnected;
          });
        }
        return el;
      });

    await renderGrid();
    await expect.element(page.getByRole("button", { name: "Export" })).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await expect.element(page.getByText("Export as CSV")).toBeInTheDocument();
    await userEvent.click(page.getByText("Export as CSV"));

    expect(createObjectURL).toHaveBeenCalled();
    expect(capturedAnchor).not.toBeNull();
    expect(capturedAnchor!.download).toBe("export.csv");
    // appended to the DOM before click() (the other half of the Firefox download-triggering fix), then removed.
    expect(wasConnectedDuringClick).toBe(true);
    expect(capturedAnchor!.isConnected).toBe(false);
    // revoke is deferred past the click tick — not asserted synchronously here (see export-grid.test.ts
    // for the fake-timers version); a real 10s timer isn't worth holding this browser test open for.
    expect(revokeObjectURL).not.toHaveBeenCalled();

    const text = await capturedBlob!.text();
    expect(text).toBe('Name,Note\r\nAlice,"hello, world"\r\nBob,plain');

    createElementSpy.mockRestore();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });
});

// toText throws on export while the cell renders inert, isolating the failure to the export path.
const boomColumns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "note", header: "Note", accessorKey: "note", type: "boom", width: 200 },
];

const boomCellType: CellType<unknown, string> = {
  Cell: () => null,
  Editor: () => null,
  toText: () => {
    throw new Error("toText exploded");
  },
  fromText: (text) => text,
  clearValue: () => "",
  isEmpty: (value) => value === "",
};

describe("DataGridExportButton export failures (browser)", () => {
  /** Renders the button with the lazily-imported `hucre/xlsx` module mocked to fail on first use. */
  async function renderWithFailingXlsx(onError?: (event: ExportErrorEvent) => void): Promise<Error> {
    vi.resetModules();
    const loadError = new Error("xlsx failed to load");
    // the browser mocker rejects mock factories that throw, so the failure is placed on first use
    // (writeXlsx runs right after the import) — the rejection reaches the same exportGrid catch
    vi.doMock("hucre/xlsx", () => ({
      XlsxStreamWriter: class {},
      writeXlsx: () => {
        throw loadError;
      },
    }));
    const freshDataGrid = await import("@/registry/default/blocks/data-grid/data-grid");
    const freshIo = await import("./data-grid-io");
    await render(
      <freshDataGrid.DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <freshIo.DataGridExportButton onError={onError} />
        <freshDataGrid.DataGridRoot className="h-[200px]">
          <freshDataGrid.DataGridHeader />
          <freshDataGrid.DataGridBody />
        </freshDataGrid.DataGridRoot>
      </freshDataGrid.DataGridProvider>,
    );
    return loadError;
  }

  it("calls onError with an export-failed event that carries the format, and a retry from onError exports again", async () => {
    const onError = vi.fn((event: ExportErrorEvent) => {
      if (onError.mock.calls.length === 1) event.retry?.();
    });
    const loadError = await renderWithFailingXlsx(onError);

    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await userEvent.click(page.getByText("Export as Excel (.xlsx)"));

    // the failing xlsx path loads the writer through a dynamic import, which takes seconds under a full compiled run
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2), { timeout: 10_000 });
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "export-failed", message: "Export failed", error: loadError, format: "xlsx" });

    vi.doUnmock("hucre/xlsx");
  });

  it("logs a dev warning instead of invoking onError when none is provided", async () => {
    const warnSpy = vi.spyOn(console, "warn");
    try {
      await renderWithFailingXlsx();

      await userEvent.click(page.getByRole("button", { name: "Export" }));
      await userEvent.click(page.getByText("Export as Excel (.xlsx)"));

      await vi.waitFor(
        () => expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("xlsx export failed"), expect.any(Error)),
        { timeout: 10_000 },
      );
    } finally {
      warnSpy.mockRestore();
      vi.doUnmock("hucre/xlsx");
    }
  });

  it("calls onError with an event of format 'csv' when a cell type's toText throws", async () => {
    const onError = vi.fn();
    await render(
      <DataGridProvider data={makeRows()} columns={boomColumns} cellTypes={{ ...cellTypes, boom: boomCellType }} getRowId={(r) => r.id}>
        <DataGridExportButton onError={onError} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Export" }));
    await userEvent.click(page.getByText("Export as CSV"));

    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "export-failed", error: expect.any(Error), format: "csv" });
  });
});
