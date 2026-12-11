import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useState } from "react";
import axe from "axe-core";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridImportButton, type ImportNewColumn } from "./data-grid-io";
import "@/app/global.css";

type Row = Record<string, unknown> & { id: string };

const LONG_NAME = "Customer billing address line one";
const LONG_REF = "Internal account reference number";
const baseColumns: ColumnDef<Row>[] = [
  { id: "name", header: LONG_NAME, accessorKey: "name", type: "text", width: 140 },
  { id: "ref", header: LONG_REF, accessorKey: "ref", type: "text", width: 140 },
];

let nextId = 0;
const createRow = (): Row => ({ id: `imported-${nextId++}` });

function Harness({ onAddColumns, addColumns = true }: { onAddColumns?: (columns: ImportNewColumn[]) => void; addColumns?: boolean }) {
  const [columns, setColumns] = useState(baseColumns);
  return (
    <DataGridProvider defaultData={[{ id: "seed", name: "Seed", ref: "seed-ref" }]} columns={columns} getRowId={(row) => row.id}>
      <DataGridImportButton<Row>
        createRow={createRow}
        onAddColumns={
          onAddColumns &&
          ((added) => {
            onAddColumns(added);
            if (addColumns) setColumns((prev) => [...prev, ...added.map(({ id, header, type }) => ({ id, header, accessorKey: id, type, width: 120 }))]);
          })
        }
      />
      <DataGridRoot aria-label="People" className="h-[240px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

async function openWithFile(csv: string): Promise<void> {
  await userEvent.click(page.getByRole("button", { name: "Import" }));
  await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File([csv], "people.csv", { type: "text/csv" }));
  await expect.element(page.getByText("Showing", { exact: false })).toBeInTheDocument();
}

async function choose(header: string, option: string): Promise<void> {
  await userEvent.click(page.getByRole("combobox", { name: `Map "${header}" to grid column`, exact: false }));
  await userEvent.click(page.getByRole("option", { name: option }));
}

afterEach(async () => {
  await page.viewport(414, 896);
});

const inside = (inner: DOMRect, outer: DOMRect) => inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5;

describe("import mapping step layout", () => {
  const LONG_EXTRA = "Extra notes column with a very long header name";
  for (const width of [320, 768, 1280]) {
    it(`keeps each header, select, and skip button inside its own column at ${width}px`, async () => {
      await page.viewport(width, 800);
      await render(<Harness onAddColumns={() => {}} />);
      await openWithFile(`${LONG_NAME},${LONG_REF},${LONG_EXTRA},Short\na,b,c,d`);
      const expectInsideColumns = () => {
        const heads = [...document.querySelectorAll<HTMLElement>('table[data-slot="table"] th')];
        expect(heads).toHaveLength(4);
        for (const head of heads) {
          const box = head.getBoundingClientRect();
          for (const control of head.querySelectorAll<HTMLElement>("button, [data-mapping-label]")) {
            expect(inside(control.getBoundingClientRect(), box), `${control.textContent} at ${width}px`).toBe(true);
          }
        }
      };
      expectInsideColumns();
      await choose("Short", "Add as new column");
      expectInsideColumns();
      const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!.getBoundingClientRect();
      expect(dialog.left).toBeGreaterThanOrEqual(0);
      expect(dialog.right).toBeLessThanOrEqual(window.innerWidth);
      const options = document.querySelector<HTMLElement>("[data-import-options]")!;
      expect(options.scrollWidth).toBeLessThanOrEqual(options.clientWidth + 1);
    });
  }
});

describe("import preview cells", () => {
  it("wraps a long value, so the whole value shows without a pointer hover", async () => {
    await page.viewport(1024, 800);
    const note = "A very long note that does not fit the preview column of the import dialog";
    await render(<Harness />);
    await openWithFile(`Customer billing address line one,Note\nAda,${note}`);
    const cell = page.getByRole("cell", { name: note }).element();
    expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth);
    expect(cell.getBoundingClientRect().height).toBeGreaterThan(parseFloat(getComputedStyle(cell).lineHeight) * 1.5);
  });

  it("stops a huge value after four lines", async () => {
    await page.viewport(1024, 800);
    const note = "very long note ".repeat(2000).trim();
    await render(<Harness />);
    await openWithFile(`Name,Note\nAda,${note}`);
    const cell = page.getByRole("cell", { name: note }).element();
    expect(cell.getBoundingClientRect().height).toBeLessThan(parseFloat(getComputedStyle(cell).lineHeight) * 5.5);
  });
});

describe("import mapping states", () => {
  it("marks a skipped and a new column in the header, the preview cells, and the select name", async () => {
    await render(<Harness onAddColumns={() => {}} />);
    await openWithFile(`${LONG_NAME},Extra,Notes\nAlice,x,hello`);
    await choose("Notes", "Add as new column");
    const heads = document.querySelectorAll<HTMLElement>('table[data-slot="table"] th');
    expect(heads[1]!.textContent).toContain("Skipped");
    expect(heads[2]!.textContent).toContain("New column");
    expect(heads[0]!.textContent).not.toMatch(/Skipped|New column/);
    await expect.element(page.getByRole("combobox", { name: 'Map "Extra" to grid column Skipped', exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("combobox", { name: 'Map "Notes" to grid column New column', exact: true })).toBeInTheDocument();
    const skippedCell = page.getByRole("cell", { name: "x", exact: true }).element();
    expect(getComputedStyle(skippedCell).textDecorationLine).toBe("line-through");
    const { violations } = await axe.run(document.querySelector('[role="dialog"]')!, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("offers no new column without onAddColumns", async () => {
    await render(<Harness />);
    await openWithFile("Notes\nhello");
    await userEvent.click(page.getByRole("combobox", { name: 'Map "Notes" to grid column', exact: false }));
    await expect.element(page.getByRole("option", { name: "Skip", exact: false })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Add as new column");
  });
});

describe("import as new columns", () => {
  it("calls onAddColumns once, then shows the new columns with their values", async () => {
    const onAddColumns = vi.fn();
    await render(<Harness onAddColumns={onAddColumns} />);
    await openWithFile(`${LONG_NAME},Notes,Score\nAlice,hello,3\nBob,world,4`);
    await choose("Notes", "Add as new column");
    await choose("Score", "Add as new column");
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(onAddColumns).toHaveBeenCalledTimes(1);
    expect(onAddColumns).toHaveBeenCalledWith([
      { id: "notes", header: "Notes", type: "text", importColumnIndex: 1 },
      { id: "score", header: "Score", type: "number", importColumnIndex: 2 },
    ]);
    const grid = page.getByRole("grid", { name: "People" });
    await expect.element(grid.getByRole("columnheader", { name: "Notes" })).toBeInTheDocument();
    await expect.element(grid.getByRole("gridcell", { name: "world" })).toBeInTheDocument();
    await expect.element(grid.getByRole("gridcell", { name: "4", exact: true })).toBeInTheDocument();
  });

  it("stops the import and names the columns the app did not add, at once", async () => {
    const onImport = vi.fn();
    function NoAdd() {
      return (
        <DataGridProvider defaultData={[]} columns={baseColumns} getRowId={(row) => row.id}>
          <DataGridImportButton<Row> createRow={createRow} onAddColumns={() => {}} onImport={onImport} />
        </DataGridProvider>
      );
    }
    await render(<NoAdd />);
    await openWithFile("Notes\nhello");
    await choose("Notes", "Add as new column");
    // frozen timers: the check must answer without a timeout
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
      await expect.element(page.getByText("The grid did not add the column Notes, so nothing was imported.", { exact: false })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
    expect(onImport).not.toHaveBeenCalled();
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeEnabled();
  });

  it("waits for an onAddColumns promise, however long, and imports the values", async () => {
    const onImport = vi.fn();
    let release = () => {};
    const appAnswer = new Promise<void>((resolve) => {
      release = resolve;
    });
    function SlowAdd() {
      const [columns, setColumns] = useState(baseColumns);
      return (
        <DataGridProvider defaultData={[]} columns={columns} getRowId={(row) => row.id}>
          <DataGridImportButton<Row>
            createRow={createRow}
            onImport={onImport}
            onAddColumns={async (added) => {
              await appAnswer;
              setColumns((prev) => [...prev, ...added.map(({ id, header, type }) => ({ id, header, accessorKey: id, type }))]);
            }}
          />
        </DataGridProvider>
      );
    }
    await render(<SlowAdd />);
    await openWithFile("Notes\nhello");
    await choose("Notes", "Add as new column");
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
    expect(onImport).not.toHaveBeenCalled();
    release();
    await expect.poll(() => onImport.mock.calls.length).toBe(1);
    expect(onImport.mock.calls[0]![0][0]).toHaveProperty("notes", "hello");
  });
});

describe("new columns with the check step and a retry", () => {
  function Checked({ onAddColumns, onImport, checkImport }: { onAddColumns: (columns: ImportNewColumn[]) => void; onImport: () => Promise<void>; checkImport?: () => { rejected: { rowIndex: number; message: string }[] } }) {
    const [columns, setColumns] = useState(baseColumns);
    return (
      <DataGridProvider defaultData={[]} columns={columns} getRowId={(row) => row.id}>
        <DataGridImportButton<Row>
          createRow={createRow}
          checkImport={checkImport}
          onImport={onImport}
          onAddColumns={(added) => {
            onAddColumns(added);
            setColumns((prev) => [...prev, ...added.map(({ id, header, type }) => ({ id, header, accessorKey: id, type }))]);
          }}
        />
      </DataGridProvider>
    );
  }

  it("adds no column on Back from the check step, and adds it once on Import anyway", async () => {
    const onAddColumns = vi.fn();
    const onImport = vi.fn(() => Promise.resolve());
    await render(<Checked onAddColumns={onAddColumns} onImport={onImport} checkImport={() => ({ rejected: [{ rowIndex: 0, message: "duplicate" }] })} />);
    await openWithFile("Notes\nhello");
    await choose("Notes", "Add as new column");
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Back" }));
    expect(onAddColumns).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Import anyway" }));
    await expect.poll(() => onImport.mock.calls.length).toBe(1);
    expect(onAddColumns).toHaveBeenCalledTimes(1);
  });

  it("adds the column once when onImport rejects and the user retries", async () => {
    const onAddColumns = vi.fn();
    const onImport = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
    await render(<Checked onAddColumns={onAddColumns} onImport={onImport} />);
    await openWithFile("Notes\nhello");
    await choose("Notes", "Add as new column");
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByText("The import failed: offline")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.poll(() => onImport.mock.calls.length).toBe(2);
    expect(onAddColumns).toHaveBeenCalledTimes(1);
  });
});
