import { cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, textCellType, useDataGridAllColumns, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType, type DateTimeOptions } from "../data-grid-date-time";

afterEach(cleanup);

type Row = { id: string; at: string };
const at = "2026-11-27T13:30:00.000Z";
const rows: Row[] = [{ id: "1", at }];
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "berlin", header: "Berlin", accessorKey: "at", type: "dateTime", options: { timeZone: "Europe/Berlin" } },
  { id: "bare", header: "Bare", accessorKey: "at", type: "dateTime" },
  { id: "own", header: "Own", accessorKey: "at", type: "dateTime", options: { locale: "en-GB" } },
];

let resolved: readonly ColumnDef<Row, unknown>[] = [];
const optionsOf = (id: string) => resolved.find((column) => column.id === id)!.options as DateTimeOptions | undefined;
const display = (id: string) => dateTimeCellType.toDisplayText!(at, optionsOf(id));
const dayLabel = (id: string) => dateTimeCellType.filter!.setValues!(at, optionsOf(id))[0]!.label;

function Probe() {
  resolved = useDataGridAllColumns<Row>() as readonly ColumnDef<Row, unknown>[];
  return <span>{resolved.map((column) => dateTimeCellType.toDisplayText!(at, column.options as DateTimeOptions | undefined)).join("|")}</span>;
}

const grid = (locale?: string) => (
  <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} cellTypes={{ dateTime: dateTimeCellType }} locale={locale}>
    <Probe />
  </DataGridProvider>
);

describe("dateTime and the grid locale", () => {
  it("shows the instant and the header filter days in the grid locale when the column sets no locale", () => {
    render(grid("de-DE"));
    expect(display("berlin")).toBe("27.11.2026, 14:30");
    expect(display("bare")).toBe("27.11.2026, 13:30");
    expect(dayLabel("bare")).toBe("27.11.2026");
  });

  it("keeps an explicit column locale over the grid locale", () => {
    render(grid("de-DE"));
    expect(display("own")).toBe("27 Nov 2026, 13:30");
    expect(dayLabel("own")).toBe("27 Nov 2026");
  });

  it("shows en-US without a grid locale", () => {
    render(grid());
    expect(display("bare")).toBe("Nov 27, 2026, 1:30 PM");
  });

  it("keeps the ISO copy text and the locale-free parse under a grid locale", () => {
    render(grid("de-DE"));
    expect(dateTimeCellType.toText(at, optionsOf("berlin"))).toBe(at);
    expect(dateTimeCellType.fromText("2026-11-27 14:30", optionsOf("berlin"))).toBe(at);
    expect(() => dateTimeCellType.fromText("27.11.2026, 14:30", optionsOf("berlin"))).toThrow();
  });

  it("re-resolves the columns on a locale change", () => {
    const { rerender } = render(grid("de-DE"));
    rerender(grid("en-US"));
    expect(display("bare")).toBe("Nov 27, 2026, 1:30 PM");
    rerender(grid("fr-FR"));
    expect(display("bare")).toBe(new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(Date.parse(at)));
  });

  it("follows the grid locale under another key and as a spread copy", () => {
    const typed = (type: string): readonly ColumnDef<Row, unknown>[] => [{ id: type, header: type, accessorKey: "at", type }];
    render(
      <DataGridProvider data={rows} columns={[...typed("when"), ...typed("shifted")]} getRowId={(row) => row.id} cellTypes={{ when: dateTimeCellType, shifted: { ...dateTimeCellType, align: "start" } }} locale="de-DE">
        <Probe />
      </DataGridProvider>,
    );
    expect(display("when")).toBe("27.11.2026, 13:30");
    expect(display("shifted")).toBe("27.11.2026, 13:30");
  });

  it("injects no locale into an own cell type registered as dateTime", () => {
    const own = { ...textCellType };
    const options = { zone: "UTC" };
    render(
      <DataGridProvider data={rows} columns={[{ id: "own", header: "Own", accessorKey: "at", type: "dateTime", options }]} getRowId={(row) => row.id} cellTypes={{ dateTime: own }} locale="de-DE">
        <Probe />
      </DataGridProvider>,
    );
    expect(optionsOf("own")).toBe(options);
  });

  it("re-resolves the columns when the cellTypes prop adds or replaces the type", () => {
    const own = { ...textCellType };
    const withTypes = (types: Record<string, unknown>) => (
      <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} cellTypes={types as never} locale="de-DE">
        <Probe />
      </DataGridProvider>
    );
    const { rerender } = render(withTypes({}));
    expect(optionsOf("bare")).toBeUndefined();
    rerender(withTypes({ dateTime: dateTimeCellType }));
    expect(display("bare")).toBe("27.11.2026, 13:30");
    rerender(withTypes({ dateTime: own }));
    expect(optionsOf("berlin")).toEqual({ timeZone: "Europe/Berlin" });
  });

  it("renders the same locale text in the server HTML and in the browser", () => {
    const server = /<span>([^<]*)<\/span>/.exec(renderToString(grid("de-DE")))?.[1];
    expect(server).toBe("27.11.2026, 14:30|27.11.2026, 13:30|27 Nov 2026, 13:30");
    expect(render(grid("de-DE")).container.textContent).toBe(server);
  });
});
