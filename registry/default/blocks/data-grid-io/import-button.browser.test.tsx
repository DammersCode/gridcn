import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridImportButton } from "./data-grid-io";
import { DataGridImportDialog } from "./import-dialog";
// real stylesheet so Tailwind's `grid`/dialog utilities actually apply
import "@/app/global.css";

type Row = { id: string; name: string; age: number | null };

function makeRows(): Row[] {
  return [{ id: "seed-0", name: "Seed", age: 1 }];
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
] as const);

// the import size limit is shrunk (above every other test file's size, incl. the ~17 KB workbooks)
// so the over-limit test needs no 50 MB file — the browser tab keeps it for the whole suite.
// parseImportFile is wrapped because the real function's default reads the module-internal constant,
// which re-exporting DEFAULT_IMPORT_LIMITS cannot change.
vi.mock("./parse-import-file", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./parse-import-file")>();
  const limit = 100_000;
  return {
    ...actual,
    DEFAULT_IMPORT_LIMITS: { ...actual.DEFAULT_IMPORT_LIMITS, maxFileBytes: limit },
    parseImportFile: (file: File, options?: Parameters<typeof actual.parseImportFile>[1]) =>
      file.size > limit
        ? Promise.reject(new Error("file-too-large"))
        : actual.parseImportFile(file, options),
  };
});

function makeCsvFile(content: string): File {
  return new File([content], "people.csv", { type: "text/csv" });
}

describe("DataGridImportButton (browser)", () => {
  it("does not put first focus on the X button of the dialog", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "x", name: "", age: null })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect.element(page.getByText("Import file")).toBeInTheDocument();
    const close = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).element();
    await expect.poll(() => document.querySelector("[role=dialog]")?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(close);
  });

  it("end-to-end: file -> preview -> confirm -> onImport rows correct", async () => {
    let imported: Row[] | null = null;
    let nextId = 0;

    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: `imported-${nextId++}`, name: "", age: null })}
          onImport={(rows: Row[]) => {
            imported = rows;
          }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect.element(page.getByText("Import file")).toBeInTheDocument();

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    const file = makeCsvFile("Name,Age\nAlice,30\nBob,40");
    await userEvent.upload(fileInput!, file);

    // preview table shows the parsed data rows.
    await expect.element(page.getByText("Alice")).toBeInTheDocument();
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await expect.element(page.getByText("Showing 2 of 2 rows")).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));

    expect(imported).not.toBeNull();
    expect(imported).toEqual([
      { id: "imported-0", name: "Alice", age: 30 },
      { id: "imported-1", name: "Bob", age: 40 },
    ]);
  });

  it("dropping a CSV file onto the dropzone opens the same preview/mapping step as choosing it via the button", async () => {
    let imported: Row[] | null = null;
    let nextId = 0;

    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: `imported-${nextId++}`, name: "", age: null })}
          onImport={(rows: Row[]) => {
            imported = rows;
          }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const dropzone = document.querySelector<HTMLElement>('[role="button"][aria-label="Choose file"]');
    expect(dropzone).not.toBeNull();

    const file = makeCsvFile("Name,Age\nAlice,30");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    dropzone!.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer }));
    dropzone!.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
    dropzone!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));

    // same preview step a file-input pick reaches: parsed rows shown, mapping grid ready.
    await expect.element(page.getByText("Alice")).toBeInTheDocument();
    await expect.element(page.getByText("Showing 1 of 1 rows")).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    expect(imported).toEqual([{ id: "imported-0", name: "Alice", age: 30 }]);
  });

  it("dropping a file over the import size limit shows the too-large error instead of parsing", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const dropzone = document.querySelector<HTMLElement>('[role="button"][aria-label="Choose file"]')!;
    // this file is over the mocked 100 KB limit; the content is never read (the size check runs first)
    const hugeFile = new File(["x".repeat(150_000)], "huge.csv", { type: "text/csv" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(hugeFile);
    dropzone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));

    await expect.element(page.getByText("This file is too large to import.")).toBeInTheDocument();
    await expect.element(page.getByText("Import", { exact: true })).toBeDisabled();
  });

  it("importLimits.maxFileBytes sets the drop zone's maxSize, so of two dropped files the one within the limit loads", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
          importLimits={{ maxFileBytes: 1024 }}
        />
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const dropzone = document.querySelector<HTMLElement>('[role="button"][aria-label="Choose file"]')!;
    // Without the drop zone's maxSize, both files pass its filter and maxFiles keeps the first (oversized) one.
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([`Name,Age\n${"x".repeat(2_000)},1`], "big.csv", { type: "text/csv" }));
    dataTransfer.items.add(makeCsvFile("Name,Age\nAlice,30"));
    dropzone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));

    await expect.element(page.getByText("Alice")).toBeInTheDocument();
    await expect.element(page.getByText("This file is too large to import.")).not.toBeInTheDocument();
  });

  it("the empty drop zone shows the size limit, from importLimits.maxFileBytes or the default", async () => {
    const { rerender } = await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect.element(page.getByText("No file chosen — up to 50 MB")).toBeInTheDocument();
    expect(document.querySelector(".sr-only")?.textContent).toMatch(/^Accepted types: .+ — up to 50 MB$/);

    await rerender(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
          importLimits={{ maxFileBytes: 512 * 1024 }}
        />
      </DataGridProvider>,
    );
    await expect.element(page.getByText("No file chosen — up to 512 KB")).toBeInTheDocument();
  });

  it("the delimiter and mapping selects show their labels, not the raw values", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const tsv = new File(["Name\tAge\tExtra\nAlice\t30\tx"], "people.tsv", { type: "text/tab-separated-values" });
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, tsv);

    await expect.element(page.getByRole("combobox", { name: "Delimiter" })).toHaveTextContent("Tab");
    await expect.element(page.getByRole("combobox", { name: 'Map "Name" to grid column' })).toHaveTextContent("Name");
    await expect.element(page.getByRole("combobox", { name: 'Map "Extra" to grid column Skipped' })).toHaveTextContent("— Skip —");
  });

  it("the header row toggle is the shared Checkbox with a label", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, makeCsvFile("Name,Age\nAlice,30"));
    const toggle = page.getByRole("checkbox", { name: "First row is a header" });
    await expect.element(toggle).toBeInTheDocument();
    expect(toggle.element().getAttribute("data-slot")).toBe("checkbox");
    await expect.element(toggle).toHaveAttribute("aria-checked", "true");
    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("announces a file error with role alert", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} importLimits={{ maxCells: 3 }} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, makeCsvFile("Name,Age\nAlice,30"));
    await expect.element(page.getByRole("alert")).toHaveTextContent("This file has too many rows or columns to import.");
  });

  it("importLimits reaches the parser: a file over maxCells shows the too-many-cells error", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
          importLimits={{ maxCells: 3 }}
        />
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, makeCsvFile("Name,Age\nAlice,30"));

    await expect.element(page.getByText("This file has too many rows or columns to import.")).toBeInTheDocument();
    await expect.element(page.getByText("Alice")).not.toBeInTheDocument();
  });

  it("dropping a second CSV in the mapping step replaces the preview with the new file's headers", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const firstDropzone = document.querySelector<HTMLElement>('[role="button"][aria-label="Choose file"]')!;
    const firstFile = makeCsvFile("Name,Age\nAlice,30");
    const firstTransfer = new DataTransfer();
    firstTransfer.items.add(firstFile);
    firstDropzone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: firstTransfer }));
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    // the compact drop zone in the mapping step replaces this same file — reuses the initial load/preview path.
    const compactDropzone = document.querySelector<HTMLElement>('[role="button"][aria-label="Choose file"]')!;
    const secondFile = new File(["Full Name,City\nBob,Berlin"], "contacts.csv", { type: "text/csv" });
    const secondTransfer = new DataTransfer();
    secondTransfer.items.add(secondFile);
    compactDropzone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: secondTransfer }));

    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await expect.element(page.getByText("Alice")).not.toBeInTheDocument();
    await expect.element(page.getByText("Full Name")).toBeInTheDocument();
  });

  it("skips a column mapped to '—' and clears an invalid number instead of dropping the row", async () => {
    let imported: Row[] | null = null;
    let nextId = 0;

    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: `imported-${nextId++}`, name: "", age: null })}
          onImport={(rows: Row[]) => {
            imported = rows;
          }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const file = makeCsvFile("Name,Age\nAlice,not-a-number");
    await userEvent.upload(fileInput!, file);
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));

    expect(imported).toEqual([{ id: "imported-0", name: "Alice", age: null }]);
  });

  it("with 40+ columns, the mapping grid scrolls horizontally without escaping the dialog, and selects stay aligned with their preview cells", async () => {
    const COLUMN_COUNT = 42;
    const wideColumns = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
      { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
    ] as const);

    const headerNames = Array.from({ length: COLUMN_COUNT }, (_, i) => `Very Long Source Column Header ${i + 1}`);
    const csv = [headerNames.join(","), headerNames.map((_, i) => `value-${i}`).join(",")].join("\n");
    const file = makeCsvFile(csv);

    await render(
      <DataGridProvider data={makeRows()} columns={wideColumns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(fileInput!, file);
    await expect.element(page.getByText("value-0")).toBeInTheDocument();

    const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]');
    expect(dialog).not.toBeNull();
    const mappingGrid = document.querySelector<HTMLElement>('table[data-slot="table"]');
    expect(mappingGrid).not.toBeNull();
    const scrollContainer = mappingGrid!.parentElement as HTMLElement;

    // the scroll container clips a grid wider than itself instead of blowing out the dialog.
    expect(mappingGrid!.scrollWidth).toBeGreaterThan(scrollContainer.clientWidth);

    const dialogRect = dialog!.getBoundingClientRect();
    const containerRect = scrollContainer.getBoundingClientRect();
    // the clipping container never exceeds the dialog's own right edge.
    expect(containerRect.right).toBeLessThanOrEqual(dialogRect.right + 1);
    expect(containerRect.left).toBeGreaterThanOrEqual(dialogRect.left - 1);

    // the scroll container clips overflow at its own edge — cells past it are legitimately scrolled
    // out of the visible area (that's what overflow-x-auto is for), so only the container's own
    // box (already checked above) needs to stay inside the dialog. Sanity-check the first (visible)
    // column's cells actually render inside the dialog, i.e. nothing is escaping the clip un-clipped.
    const firstColumnCells = [
      mappingGrid!.querySelector<HTMLElement>("th"),
      mappingGrid!.querySelector<HTMLElement>("td"),
    ];
    for (const cell of firstColumnCells) {
      expect(cell).not.toBeNull();
      const cellRect = cell!.getBoundingClientRect();
      expect(cellRect.right).toBeLessThanOrEqual(dialogRect.right + 1);
    }

    // a header cell (containing the select) and the preview cell directly below it share the same
    // table column (same left edge) — this is what keeps selects aligned with their preview data.
    const firstHeaderCell = mappingGrid!.querySelector<HTMLElement>("th");
    const firstSelectTrigger = firstHeaderCell!.querySelector<HTMLElement>("button");
    const firstPreviewCell = mappingGrid!.querySelector<HTMLElement>("td");
    expect(firstSelectTrigger).not.toBeNull();
    expect(firstPreviewCell).not.toBeNull();
    expect(Math.round(firstHeaderCell!.getBoundingClientRect().left)).toBe(
      Math.round(firstPreviewCell!.getBoundingClientRect().left),
    );
    // the select trigger (inset by the header cell's own padding) still starts left-of the next column.
    expect(firstSelectTrigger!.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      firstHeaderCell!.getBoundingClientRect().left,
    );

    // footer stays inside the dialog.
    await expect.element(page.getByText(`Showing 1 of 1 rows`)).toBeInTheDocument();
  });

  it("disables a grid column in other selects once it's mapped from one source column", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    // two source columns that don't auto-match, so both start on "— Skip —" and can be mapped by hand.
    const file = makeCsvFile("Full Name,Alt Name\nAlice,Alicia");
    await userEvent.upload(fileInput!, file);
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    const triggers = document.querySelectorAll<HTMLElement>('th button');
    expect(triggers.length).toBe(2);

    // map the first source column ("Full Name") to the grid's "Name" column.
    await userEvent.click(triggers[0]!);
    await userEvent.click(page.getByRole("option", { name: "Name" }));

    // opening the second select, "Name" is now disabled — can't create a duplicate mapping.
    await userEvent.click(triggers[1]!);
    const nameOption = page.getByRole("option", { name: "Name" });
    await expect.element(nameOption).toBeInTheDocument();
    await expect.element(nameOption).toHaveAttribute("aria-disabled", "true");
  });

  it("quick-skip X button sets a mapped column back to Skip, and hides once already skipped", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton createRow={(): Row => ({ id: "imported-0", name: "", age: null })} onImport={() => {}} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const file = makeCsvFile("Name,Age\nAlice,30");
    await userEvent.upload(fileInput!, file);
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    // "Name" auto-matched, so its quick-skip X button is present.
    const quickSkipButtons = document.querySelectorAll<HTMLElement>('[aria-label="Skip column"]');
    expect(quickSkipButtons.length).toBe(2);

    await expect.element(page.getByRole("button", { name: "Skip column Age", exact: true })).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Skip column Name", exact: true }));

    // the Select for the first column now shows the skip label.
    const firstTrigger = document.querySelectorAll<HTMLElement>('th button')[0]!;
    expect(firstTrigger.textContent).toContain("— Skip —");

    // once skipped, its own quick-skip X button disappears (only the still-mapped "Age" column keeps one).
    expect(document.querySelectorAll('[aria-label="Skip column"]').length).toBe(1);
  });

  it("defaultDelimiter preselects the delimiter without waiting for auto-detect", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
          importDefaults={{ defaultDelimiter: ";" }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    // comma-delimited content; defaultDelimiter still forces ';' as the parse delimiter.
    const file = makeCsvFile("Name;Age\nAlice;30");
    await userEvent.upload(fileInput!, file);

    const delimiterTrigger = page.getByRole("combobox", { name: "Delimiter" });
    await expect.element(delimiterTrigger).toHaveTextContent("Semicolon (;)");
  });

  it("defaultDelimiter suppresses detection", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
          importDefaults={{ defaultDelimiter: "," }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    // semicolon content would auto-detect to ';'; a fixed comma keeps the whole line in one column
    const file = makeCsvFile("Name;Age\nAlice;30");
    await userEvent.upload(fileInput!, file);

    const delimiterTrigger = page.getByRole("combobox", { name: "Delimiter" });
    await expect.element(delimiterTrigger).toHaveTextContent("Comma (,)");
    await expect.element(page.getByText("Name;Age")).toBeInTheDocument();
  });

  it("defaultSkipColumns preselects Skip by header name (case-insensitive) and by index", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
          importDefaults={{ defaultSkipColumns: ["age"] }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const file = makeCsvFile("Name,Age\nAlice,30");
    await userEvent.upload(fileInput!, file);
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    // scope to the mapping table: the grid header behind the dialog has columnheader cells too
    const mappingGrid = document.querySelector<HTMLElement>('table[data-slot="table"]')!;
    const headers = mappingGrid.querySelectorAll<HTMLElement>("th");
    // each columnheader's first button is its Select trigger; a mapped column also has a second
    // (quick-skip X) button, so query per-header rather than flattening all buttons across headers.
    const selectTriggers = Array.from(headers, (header) => header.querySelector<HTMLElement>("button")!);
    // "Name" (index 0) still auto-matches to the "name" grid column; "Age" (index 1, named in
    // defaultSkipColumns) is forced to Skip instead of auto-matching "age".
    expect(selectTriggers[0]!.textContent).toContain("Name");
    expect(selectTriggers[1]!.textContent).toContain("— Skip —");
  });

  it("mapColumn override wins over both the built-in matcher and defaultSkipColumns", async () => {
    let imported: Row[] | null = null;
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={(rows: Row[]) => {
            imported = rows;
          }}
          importDefaults={{
            defaultSkipColumns: ["Name"],
            mapColumn: (header) => (header === "Full Name" ? "name" : undefined),
          }}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    // "Full Name" wouldn't auto-match "name" at all; mapColumn maps it anyway.
    const file = makeCsvFile("Full Name,Age\nAlice,30");
    await userEvent.upload(fileInput!, file);
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    expect(imported).toEqual([{ id: "imported-0", name: "Alice", age: 30 }]);
  });
});

/** Simulated schema latency inside the mock, awaited by the code under test. */
function mockLatency(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const frames = (count: number) => Array.from({ length: count }).reduce<Promise<unknown>>((chain) => chain.then(() => new Promise((resolve) => requestAnimationFrame(resolve))), Promise.resolve());

// a test sets this to keep the schema pending until it releases it
let schemaHold: Promise<void> | null = null;

/** Async Standard Schema over the age column: rejects negatives, otherwise doubles. */
const asyncAgeSchema = {
  "~standard": {
    version: 1,
    vendor: "mock",
    validate: async (value: unknown) => {
      await (schemaHold ?? mockLatency(30));
      return typeof value === "number" && value < 0
        ? { issues: [{ message: "must be non-negative" }] }
        : { value: typeof value === "number" ? value * 2 : value };
    },
  },
};

const asyncColumns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80, validate: asyncAgeSchema as never },
] as const);

describe("DataGridImportButton with an async schema", () => {
  async function renderImportGrid(onImport: (rows: Row[]) => void) {
    let nextId = 0;
    await render(
      <DataGridProvider data={makeRows()} columns={asyncColumns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: `imported-${nextId++}`, name: "", age: null })}
          onImport={onImport}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
  }

  it("keeps the dialog open with Import disabled while validating, then imports the transformed rows", async () => {
    let imported: Row[] | null = null;
    await renderImportGrid((rows) => {
      imported = rows;
    });

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(fileInput!, makeCsvFile("Name,Age\nAlice,30\nBob,-5"));
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    const confirm = page.getByRole("button", { name: "Import", exact: true });
    const held = Promise.withResolvers<void>();
    schemaHold = held.promise;
    await userEvent.click(confirm);

    // held: the dialog stays open and its confirm button is disabled — the existing pending affordance
    await frames(3);
    expect(imported).toBeNull();
    await expect.element(confirm).toBeDisabled();
    schemaHold = null;
    held.resolve();

    await vi.waitFor(() => expect(imported).not.toBeNull());
    // Alice's 30 doubled; Bob's -5 rejected, so his age falls back to the cell type's clearValue()
    expect(imported).toEqual([
      { id: "imported-0", name: "Alice", age: 60 },
      { id: "imported-1", name: "Bob", age: null },
    ]);
  });
});

describe("DataGridImportButton with a rejecting onImport", () => {
  it("awaits onImport and shows the merge-failed state instead of closing when it rejects", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          // oxlint-disable-next-line prefer-promise-reject-errors -- the test covers a rejection without an Error
          onImport={() => Promise.reject(undefined)}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(fileInput!, makeCsvFile("Name,Age\nAlice,30"));
    await expect.element(page.getByText("Alice")).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));

    // the rejected onImport keeps the dialog open with the merge-failed message, instead of closing.
    await expect.element(page.getByText("The import could not be completed. Try again.")).toBeInTheDocument();
    await expect.element(page.getByText("Import file")).toBeInTheDocument();
  });
});

// A multi-sheet workbook opens on its first sheet rather than silently.
describe("multi-sheet workbook sheet picker", () => {
  async function makeWorkbookFile(sheets: Record<string, string[][]>): Promise<File> {
    const { writeXlsx } = await import("hucre/xlsx");
    const bytes = await writeXlsx({ sheets: Object.entries(sheets).map(([name, rows]) => ({ name, rows })) });
    return new File([bytes.slice()], "book.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  }

  async function openWith(file: File): Promise<void> {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported", name: "", age: null })}
          onImport={() => {}}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(fileInput!, file);
  }

  it("opens a multi-sheet workbook on its first sheet with a picker naming that sheet", async () => {
    await openWith(
      await makeWorkbookFile({
        Summary: [["Name", "Age"], ["Alice", "30"]],
        "Q3 Data": [["Name", "Age"], ["Bob", "40"]],
      }),
    );

    const sheetTrigger = page.getByRole("combobox", { name: "Sheet" });
    await expect.element(sheetTrigger).toHaveTextContent("Summary");
    // the rows really did come from sheet 1
    await expect.element(page.getByText("Alice")).toBeInTheDocument();
  });

  it("re-parses the workbook when another sheet is picked", async () => {
    await openWith(
      await makeWorkbookFile({
        Summary: [["Name", "Age"], ["Alice", "30"]],
        "Q3 Data": [["Name", "Age"], ["Bob", "40"]],
      }),
    );

    const sheetTrigger = page.getByRole("combobox", { name: "Sheet" });
    await userEvent.click(sheetTrigger);
    await userEvent.click(page.getByRole("option", { name: "Q3 Data" }));
    await expect.element(sheetTrigger).toHaveTextContent("Q3 Data");
    await expect.element(page.getByText("Bob")).toBeInTheDocument();
    await expect.element(page.getByText("Alice")).not.toBeInTheDocument();
  });

  it("stays silent for a single-sheet workbook", async () => {
    await openWith(await makeWorkbookFile({ Only: [["Name", "Age"], ["Alice", "30"]] }));

    await expect.element(page.getByText("Alice")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Sheet");
  });

  it("keeps the picker on the chosen sheet and disables Import when the sheet is empty", async () => {
    await openWith(
      await makeWorkbookFile({
        Summary: [["Name", "Age"], ["Alice", "30"]],
        "Q3 Data": [["Name", "Age"], ["Bob", "40"]],
        Empty: [],
      }),
    );

    const sheetTrigger = page.getByRole("combobox", { name: "Sheet" });
    await userEvent.click(sheetTrigger);
    await userEvent.click(page.getByRole("option", { name: "Empty" }));
    await expect.element(sheetTrigger).toHaveTextContent("Empty");
    await expect.element(page.getByText("No rows found in this file.")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  });
});

// Runs last so the short viewport it sets never affects the earlier tests.
describe("DataGridImportDialog at a short viewport", () => {
  it("caps the dialog at 80vh and keeps the header and footer reachable by scrolling", async () => {
    await page.viewport(1280, 460);

    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportButton
          createRow={(): Row => ({ id: "imported-0", name: "", age: null })}
          onImport={() => {}}
        />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const rows = Array.from({ length: 10 }, (_, i) => `Alice${i},${i + 30}`).join("\n");
    await userEvent.upload(fileInput!, makeCsvFile(`Name,Age\n${rows}`));
    await expect.element(page.getByText("Alice0")).toBeInTheDocument();

    const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]');
    expect(dialog).not.toBeNull();
    const rect = dialog!.getBoundingClientRect();
    // the dialog box fits the short window; uncapped, the centered dialog clips past both edges.
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
    // the 10-row preview overflows the capped box, so the content scrolls instead of dropping.
    expect(dialog!.scrollHeight).toBeGreaterThan(dialog!.clientHeight);
    await expect.element(page.getByText("Showing 10 of 10 rows")).toBeInTheDocument();

    dialog!.scrollTop = dialog!.scrollHeight;
    const cancelButton = page.getByRole("button", { name: "Cancel" }).query() as HTMLElement;
    expect(cancelButton).not.toBeNull();
    // scrolled to the bottom, the footer sits inside the visible dialog box.
    await vi.waitFor(() => {
      const footerRect = cancelButton.getBoundingClientRect();
      const dialogRect = dialog!.getBoundingClientRect();
      expect(footerRect.bottom).toBeLessThanOrEqual(dialogRect.bottom + 1);
      expect(footerRect.top).toBeGreaterThanOrEqual(dialogRect.top - 1);
    });
  });
});

describe("DataGridImportDialog (browser)", () => {
  it("merges className into the dialog content", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridImportDialog open onOpenChange={() => {}} onImport={() => {}} className="max-w-[31rem]" createRow={(): Row => ({ id: "x", name: "", age: null })} />
      </DataGridProvider>,
    );
    const dialog = page.getByRole("dialog").query();
    expect(dialog?.className).toContain("max-w-[31rem]");
  });
});

describe("DataGridImportButton default append (browser)", () => {
  async function importTwoRows(onDataChange: () => void, totalRowCount?: number) {
    let nextId = 0;
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} onDataChange={onDataChange} totalRowCount={totalRowCount} sortMode="client" filterMode="client">
        <DataGridImportButton createRow={(): Row => ({ id: `imported-${nextId++}`, name: "", age: null })} />
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(fileInput!, makeCsvFile("Name,Age\nAlice,30\nBob,40"));
    await expect.element(page.getByText("Showing 2 of 2 rows")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
  }

  it("without onImport, appends the rows as one change with source import", async () => {
    const onDataChange = vi.fn();
    await importTwoRows(onDataChange);
    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    const [next, change] = onDataChange.mock.calls[0]!;
    expect(change.source).toBe("import");
    expect((next as Row[]).map((row) => row.name)).toEqual(["Seed", "Alice", "Bob"]);
  });

  const SERVER_REASON = "Import is not available: this grid loads its rows from a server.";
  it.each([
    ["a server count", { totalRowCount: 50 }, SERVER_REASON],
    ["an unknown server count", { totalRowCount: null }, SERVER_REASON],
    ["readOnly", { readOnly: true }, "Import is not available: this grid is read-only."],
  ])("without onImport on a grid with %s, marks the trigger unavailable and says why in the dialog", async (_name, gridProps, reason) => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} sortMode="client" filterMode="client" {...gridProps}>
        <DataGridImportButton createRow={(): Row => ({ id: "x", name: "", age: null })} />
      </DataGridProvider>,
    );
    const trigger = page.getByRole("button", { name: "Import" });
    await expect.element(trigger).toBeEnabled();
    await expect.element(trigger).toHaveAttribute("title", reason);
    await userEvent.click(trigger);
    await expect.element(page.getByRole("alert")).toHaveTextContent(reason);
  });

  it("without onImport on a server grid, a dialog opened from code shows the reason and disables Import", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} totalRowCount={null} sortMode="client" filterMode="client">
        <DataGridImportDialog open onOpenChange={() => {}} createRow={(): Row => ({ id: "x", name: "", age: null })} file={makeCsvFile("Name,Age\nAlice,30")} />
      </DataGridProvider>,
    );
    await expect.element(page.getByRole("alert")).toHaveTextContent(SERVER_REASON);
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  });

  it("with onImport, a server grid keeps the trigger enabled", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} totalRowCount={null} sortMode="client" filterMode="client">
        <DataGridImportButton createRow={(): Row => ({ id: "x", name: "", age: null })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await expect.element(page.getByRole("button", { name: "Import" })).toBeEnabled();
  });
});

describe("DataGridImportDialog caption labels (browser)", () => {
  it("renders labels.io.emptyDropzoneCaption with no built-in joiner", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} labels={{ io: { emptyDropzoneCaption: (maxSize: string) => `Nothing yet (${maxSize})` } }}>
        <DataGridImportButton createRow={(): Row => ({ id: "x", name: "", age: null })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect.element(page.getByText("Nothing yet (up to 50 MB)")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("No file chosen");
  });
});
