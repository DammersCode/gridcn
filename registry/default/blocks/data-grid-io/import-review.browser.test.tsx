import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGridProvider, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import IoDemo from "@/registry/default/examples/data-grid-io-demo";
import { DataGridImportButton } from "./data-grid-io";
import "@/app/global.css";

const LONG_HEADERS = Array.from({ length: 36 }, (_, i) => `Long descriptive header number ${i + 1}`);
const HEADERS = ["Customer name", "Contact email", "Quantity ordered", "Units per box", ...LONG_HEADERS];
const ROW_COUNT = 200;

const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** A wide export: BOM, long headers, German dates with a comma. */
function ordersCsv(): File {
  const lines = [HEADERS.join(",")];
  for (let i = 0; i < ROW_COUNT; i++) {
    const date = `${String((i % 28) + 1).padStart(2, "0")}.01.2024, 08:30`;
    const values = HEADERS.map((header, column) => {
      if (header === "Customer name") return `Customer ${i + 1}`;
      if (header === "Contact email") return `customer${i + 1}@example.com`;
      if (header === "Quantity ordered") return String(100 + i);
      if (header === "Units per box") return String(i % 9);
      return column % 3 === 0 ? date : String((i + column) % 9);
    });
    lines.push(values.map(csvCell).join(","));
  }
  return new File([`\uFEFF${lines.join("\n")}`], "orders.csv", { type: "text/csv" });
}

async function choose(header: string, option: string): Promise<void> {
  await userEvent.click(page.getByRole("combobox", { name: `Map "${header}" to grid column`, exact: false }));
  await userEvent.click(page.getByRole("option", { name: option, exact: true }));
}

async function upload(file: File): Promise<void> {
  await userEvent.click(page.getByRole("button", { name: "Import" }));
  await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, file);
  await expect.element(page.getByText("Showing", { exact: false })).toBeInTheDocument();
}

// a title or an sr-only span passes a text query, so check the painted box
function expectReadable(element: Element): void {
  const box = element.getBoundingClientRect();
  expect(box.width > 1 && box.height > 1 && element.scrollWidth <= element.clientWidth, element.textContent ?? "").toBe(true);
}

const headCell = (header: string) => [...document.querySelectorAll<HTMLElement>('table[data-slot="table"] th')].find((th) => th.querySelector(`[title="${header}"]`))!;

describe("import review of invalid values", () => {
  it("counts the values each mapped column rejects before the import, live with the mapping", async () => {
    await render(<IoDemo />);
    await upload(ordersCsv());
    await choose("Customer name", "Name");
    await choose("Contact email", "Email");
    await choose("Quantity ordered", "Role");
    await choose("Units per box", "Logins (30 days)");
    await expect.poll(() => headCell("Quantity ordered").textContent).toContain(`${ROW_COUNT} invalid`);
    expect(headCell("Units per box").textContent).not.toContain("invalid");
    const summary = page.getByText(`Role: ${ROW_COUNT} values are not valid and will be left empty (Not an option of Role).`);
    await expect.element(summary).toBeInTheDocument();
    expect(summary.element().closest('[role="status"]')).not.toBeNull();
    expectReadable(summary.element());
    const invalidCell = document.querySelector<HTMLElement>('td[data-invalid="true"]');
    expect(invalidCell?.textContent).toContain("100 — Not an option of Role");
    expect(invalidCell?.title).toBe("100 — Not an option of Role");
    expect(headCell("Quantity ordered").querySelector<HTMLElement>('[title^="Not an option"]')?.title).toBe("Not an option of Role");
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeEnabled();

    await userEvent.click(page.getByRole("button", { name: "Skip column Quantity ordered", exact: true }));
    await expect.poll(() => headCell("Quantity ordered").textContent).not.toContain("invalid");
    await expect.element(summary).not.toBeInTheDocument();
  });

  it("names the rows imported and the emptied columns after the import, with a Close button only", async () => {
    await render(<IoDemo />);
    await upload(ordersCsv());
    await choose("Customer name", "Name");
    await choose("Quantity ordered", "Role");
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    const done = page.getByRole("alert").filter({ hasText: `Imported ${ROW_COUNT} rows.` });
    await expect.element(done).toHaveTextContent(`Imported ${ROW_COUNT} rows. Role: ${ROW_COUNT} values were left empty.`);
    // the review describes the file before the import; the result line replaces it
    expect(headCell("Quantity ordered").textContent).not.toContain("invalid");
    expect(document.querySelector('td[data-invalid="true"]')).toBeNull();
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByRole("button", { name: "Import", exact: true })).not.toBeInTheDocument();
    await expect.element(dialog.getByRole("button", { name: "Close", exact: true }).last()).toBeEnabled();
    const { violations } = await axe.run(document.querySelector('[role="dialog"]')!, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});

describe("import result with processImportRows", () => {
  it("names the emptied columns after the import, though the review is off", async () => {
    const reasonColumns: ColumnDef<Row>[] = [{ id: "count", header: "Count", accessorKey: "count", type: "number" }];
    await render(
      <DataGridProvider defaultData={[]} columns={reasonColumns} getRowId={(row) => row.id}>
        <DataGridImportButton<Row> createRow={() => ({ id: crypto.randomUUID() })} processImportRows={({ rows }) => rows} onImport={() => {}} />
      </DataGridProvider>,
    );
    await upload(new File(["Count\nabc\n3"], "counts.csv", { type: "text/csv" }));
    expect(document.querySelector('td[data-invalid="true"]')).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByRole("alert")).toHaveTextContent("Imported 2 rows. Count: 1 value was left empty.");
  });
});

describe("import review reasons", () => {
  it("names the reason of each failure: unreadable text, and the validator's own message", async () => {
    const reasonColumns: ColumnDef<Row>[] = [
      { id: "count", header: "Count", accessorKey: "count", type: "number" },
      { id: "code", header: "Code", accessorKey: "code", type: "text", validate: (value) => (value === "bad" ? "Codes start with A" : null) },
    ];
    await render(
      <DataGridProvider defaultData={[]} columns={reasonColumns} getRowId={(row) => row.id}>
        <DataGridImportButton<Row> createRow={() => ({ id: crypto.randomUUID() })} onImport={() => {}} />
      </DataGridProvider>,
    );
    await upload(new File(["Count,Code\nabc,bad\n3,A1"], "codes.csv", { type: "text/csv" }));
    await expect.poll(() => document.querySelectorAll('td[data-invalid="true"]').length).toBe(2);
    const titles = [...document.querySelectorAll<HTMLElement>('td[data-invalid="true"]')].map((cell) => cell.title);
    expect(titles).toEqual(["abc — Could not read this value.", "bad — Codes start with A"]);
    const lines = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="status"] p')];
    expect(lines.map((line) => line.textContent)).toEqual([
      "Count: 1 value is not valid and will be left empty (Could not read this value).",
      "Code: 1 value is not valid and will be left empty (Codes start with A).",
    ]);
    for (const line of lines) expectReadable(line);
  });

  it("builds the hover titles of an invalid cell and badge from the io labels", async () => {
    const reasonColumns: ColumnDef<Row>[] = [{ id: "code", header: "Code", accessorKey: "code", type: "text", validate: (value) => (value === "bad" ? "Codes start with A" : value === "worse" ? "Codes are short" : null) }];
    const labels = { invalidCellTitle: (text: string, reason: string) => `${reason}: ${text}`, invalidReasonsTitle: (reasons: readonly string[]) => reasons.join(" | ") };
    await render(
      <DataGridProvider defaultData={[]} columns={reasonColumns} getRowId={(row) => row.id}>
        <DataGridImportButton<Row> createRow={() => ({ id: crypto.randomUUID() })} onImport={() => {}} labels={labels} />
      </DataGridProvider>,
    );
    await upload(new File(["Code\nbad\nworse"], "codes.csv", { type: "text/csv" }));
    await expect.poll(() => document.querySelectorAll('td[data-invalid="true"]').length).toBe(2);
    expect(document.querySelector<HTMLElement>('td[data-invalid="true"]')!.title).toBe("Codes start with A: bad");
    expect(headCell("Code").querySelector<HTMLElement>('[title^="Codes"]')?.title).toBe("Codes start with A | Codes are short");
  });
});

describe("import review timing", () => {
  function deferred() {
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  function SlowCheckGrid({ check, onImport }: { check: () => Promise<void>; onImport: () => Promise<void> }) {
    const slowColumns: ColumnDef<Row>[] = [
      { id: "name", header: "Name", accessorKey: "name", type: "text" },
      {
        id: "code",
        header: "Code",
        accessorKey: "code",
        type: "text",
        // an async schema: the review waits for its answer
        validate: {
          "~standard": {
            version: 1,
            vendor: "test",
            validate: async (value: unknown) => {
              await check();
              return value === "bad" ? { issues: [{ message: "Codes start with A" }] } : { value };
            },
          },
        },
      },
    ];
    return (
      <DataGridProvider defaultData={[]} columns={slowColumns} getRowId={(row) => row.id}>
        <DataGridImportButton<Row> createRow={() => ({ id: crypto.randomUUID() })} onImport={onImport} />
      </DataGridProvider>
    );
  }

  it("keeps the status line, marked busy, while the review of a new mapping runs", async () => {
    let gate = Promise.resolve();
    await render(<SlowCheckGrid check={() => gate} onImport={() => Promise.resolve()} />);
    await upload(new File(["Name,Code\nAda,bad"], "codes.csv", { type: "text/csv" }));
    const status = page.getByRole("status").filter({ hasText: "Code: 1 value is not valid" });
    await expect.element(status).not.toHaveAttribute("aria-busy", "true");
    const held = deferred();
    gate = held.promise;
    await userEvent.click(page.getByRole("button", { name: "Skip column Name", exact: true }));
    await expect.element(status).toHaveAttribute("aria-busy", "true");
    held.release();
    await expect.element(status).not.toHaveAttribute("aria-busy", "true");
  });

  it("runs no review while the import is in flight", async () => {
    let checks = 0;
    const importing = deferred();
    await render(
      <SlowCheckGrid
        check={async () => {
          checks++;
        }}
        onImport={() => importing.promise}
      />,
    );
    await upload(new File(["Name,Code\nAda,bad"], "codes.csv", { type: "text/csv" }));
    await expect.element(page.getByText("Code: 1 value is not valid", { exact: false })).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
    const checksAtImport = checks;
    await userEvent.click(page.getByRole("button", { name: "Skip column Name", exact: true }));
    await expect.element(page.getByRole("combobox", { name: 'Map "Name" to grid column Skipped', exact: true })).toBeInTheDocument();
    expect(checks).toBe(checksAtImport);
    importing.release();
  });

  it("keeps its review build when the parent renders again with inline props", async () => {
    const builds = new Set<AbortSignal>();
    const getRowId = (row: Row) => row.id;
    function Parent({ tick }: { tick: number }) {
      return (
        <DataGridProvider defaultData={[]} columns={columns} getRowId={getRowId}>
          <DataGridImportButton<Row>
            createRow={() => ({ id: `row-${tick}` })}
            onImport={() => {}}
            labels={{ skipColumn: "Skip" }}
            importLimits={{ maxRows: 1000 }}
            importDefaults={{ defaultHeaderRow: true }}
            processCellFromText={(text, ctx) => {
              builds.add(ctx.signal);
              return ctx.fromText(text);
            }}
          />
        </DataGridProvider>
      );
    }
    const screen = await render(<Parent tick={0} />);
    await upload(csv());
    await expect.poll(() => builds.size).toBeGreaterThan(0);
    const aborted = () => [...builds].filter((signal) => signal.aborted).length;
    const abortedBefore = aborted();
    for (let tick = 1; tick <= 5; tick++) await screen.rerender(<Parent tick={tick} />);
    expect(aborted()).toBe(abortedBefore);
  });
});

type Row = Record<string, unknown> & { id: string };
const columns: ColumnDef<Row>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "role", header: "Role", accessorKey: "role", type: "text" },
];

function MappingModeGrid({ mappingMode }: { mappingMode?: "auto" | "explicit" }) {
  return (
    <DataGridProvider defaultData={[]} columns={columns} getRowId={(row) => row.id}>
      <DataGridImportButton<Row> createRow={() => ({ id: crypto.randomUUID() })} mappingMode={mappingMode} onImport={() => {}} />
    </DataGridProvider>
  );
}

const csv = () => new File(["Name,Role,Extra\nAda,Admin,x"], "people.csv", { type: "text/csv" });

describe("mappingMode", () => {
  it("explicit starts every menu undecided, blocks Import until each is decided, and Skip unmapped fills only the undecided", async () => {
    await render(<MappingModeGrid mappingMode="explicit" />);
    await upload(csv());
    for (const header of ["Name", "Role", "Extra"]) {
      const select = page.getByRole("combobox", { name: `Map "${header}" to grid column Not mapped`, exact: true });
      await expect.element(select).toHaveTextContent("Choose…");
    }
    const importButton = page.getByRole("button", { name: "Import", exact: true });
    await expect.element(importButton).toBeDisabled();
    await expect.element(page.getByText("3 columns are not mapped yet.")).toBeInTheDocument();

    await choose("Name", "Name");
    await expect.element(page.getByText("2 columns are not mapped yet.")).toBeInTheDocument();
    const skipUnmapped = page.getByRole("button", { name: "Skip unmapped" });
    await userEvent.click(skipUnmapped);
    await expect.element(page.getByRole("combobox", { name: 'Map "Name" to grid column', exact: true })).toHaveTextContent("Name");
    await expect.element(page.getByRole("combobox", { name: 'Map "Role" to grid column Skipped', exact: true })).toBeInTheDocument();
    await expect.element(importButton).toBeEnabled();
    await expect.element(skipUnmapped).toBeDisabled();
    const { violations } = await axe.run(document.querySelector('[role="dialog"]')!, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("keeps the review and Import-hint live regions in the tree before they have text", async () => {
    await render(<MappingModeGrid />);
    await upload(csv());
    const regions = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="status"]')];
    expect(regions.length).toBeGreaterThanOrEqual(2);
    for (const region of regions) expect(getComputedStyle(region).display).not.toBe("none");
  });

  it("keeps the invalid and not-mapped badges inside their columns at 320px", async () => {
    await page.viewport(320, 800);
    const choiceColumns: ColumnDef<Row>[] = [
      { id: "name", header: "Name", accessorKey: "name", type: "text" },
      { id: "role", header: "Role", accessorKey: "role", type: "select", options: { choices: ["Admin", "User"] } },
    ];
    try {
      await render(
        <DataGridProvider defaultData={[]} columns={choiceColumns} getRowId={(row) => row.id}>
          <DataGridImportButton<Row> createRow={() => ({ id: crypto.randomUUID() })} mappingMode="explicit" onImport={() => {}} />
        </DataGridProvider>,
      );
      await upload(new File(["Name,Quantity ordered,Long descriptive header\nAda,999,x"], "wide.csv", { type: "text/csv" }));
      await choose("Quantity ordered", "Role");
      await expect.poll(() => headCell("Quantity ordered").textContent).toContain("1 invalid");
      for (const head of document.querySelectorAll<HTMLElement>('table[data-slot="table"] th')) {
        const box = head.getBoundingClientRect();
        for (const control of head.querySelectorAll<HTMLElement>("button, [data-mapping-label]")) {
          const rect = control.getBoundingClientRect();
          expect(rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5, control.textContent ?? "").toBe(true);
        }
      }
      expect(headCell("Name").textContent).toContain("Not mapped");
    } finally {
      await page.viewport(414, 896);
    }
  });

  it("auto matches headers as before and shows no Skip unmapped", async () => {
    await render(<MappingModeGrid />);
    await upload(csv());
    await expect.element(page.getByRole("combobox", { name: 'Map "Name" to grid column', exact: true })).toHaveTextContent("Name");
    await expect.element(page.getByRole("combobox", { name: 'Map "Role" to grid column', exact: true })).toHaveTextContent("Role");
    await expect.element(page.getByRole("combobox", { name: 'Map "Extra" to grid column Skipped', exact: true })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Skip unmapped");
    await expect.element(page.getByRole("button", { name: "Import", exact: true })).toBeEnabled();
  });
});
