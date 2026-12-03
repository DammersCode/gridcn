import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnyColumnDef, CellType, ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { emptySelection } from "@/registry/default/blocks/data-grid/selection/selection-ops";
import { detectSeries } from "@/registry/default/blocks/data-grid-fill/detect-series";
import { planReplace, type ReplaceState } from "@/registry/default/blocks/data-grid-find-replace/plan-replace";
import { makeFilterPredicate, rowAccessorFor } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { buildImportedRows } from "@/registry/default/blocks/data-grid-io/build-imported-rows";
import { parseImportFile } from "@/registry/default/blocks/data-grid-io/parse-import-file";
import { workbookFile } from "@/registry/default/blocks/data-grid-io/xlsx-fixtures.test-helper";
import { createDataGridStore } from "@/registry/default/blocks/data-grid/store/create-store";
import type { InternalSyncProps } from "@/registry/default/blocks/data-grid/store/types";
import { parseInstant } from "../../data-grid-server-query/operands";
import { dateTimeCellType, type DateTimeOptions } from "../data-grid-date-time";
import { CASE_ROWS, CASE_ZONE, FILTER_CASES } from "./filter-cases.test-helper";

const berlin: DateTimeOptions = { timeZone: "Europe/Berlin" };
const fromText = (text: string, options?: DateTimeOptions) => dateTimeCellType.fromText(text, options);
const searchText = (value: string | null, options?: DateTimeOptions) => dateTimeCellType.toSearchText!(value, options);
const display = (value: unknown, options?: DateTimeOptions) => dateTimeCellType.toDisplayText!(value as string, options);
const types = { dateTime: dateTimeCellType } as unknown as Record<string, CellType>;

describe("dateTime min and max", () => {
  const range: DateTimeOptions = { timeZone: "Europe/Berlin", min: "2026-11-27 08:00", max: "2026-11-27 18:00" };

  it("accepts text inside the range and at the bounds", () => {
    expect(fromText("2026-11-27 08:00", range)).toBe("2026-11-27T07:00:00.000Z");
    expect(fromText("2026-11-27 12:00", range)).toBe("2026-11-27T11:00:00.000Z");
    expect(fromText("2026-11-27 18:00", range)).toBe("2026-11-27T17:00:00.000Z");
  });

  it("refuses text before min or after max", () => {
    expect(() => fromText("2026-11-27 07:59", range)).toThrow();
    expect(() => fromText("2026-11-27 18:01", range)).toThrow();
  });

  it("reads a date-only max as the whole day, as a date column does", () => {
    const day: DateTimeOptions = { timeZone: "Europe/Berlin", max: "2026-12-31" };
    expect(fromText("2026-12-31 10:00", day)).toBe("2026-12-31T09:00:00.000Z");
    expect(fromText("2026-12-31 23:59", day)).toBe("2026-12-31T22:59:00.000Z");
    expect(() => fromText("2027-01-01 00:00", day)).toThrow();
  });

  it("keeps the whole day for a date-only max in years 0050 and 9999", () => {
    expect(fromText("0050-06-30 12:00", { max: "0050-06-30" })).toBe("0050-06-30T12:00:00.000Z");
    expect(() => fromText("0050-07-01 00:00", { max: "0050-06-30" })).toThrow();
    expect(fromText("9999-12-31 23:00", { max: "9999-12-31" })).toBe("9999-12-31T23:00:00.000Z");
  });

  it("ignores a bound that does not read", () => {
    expect(fromText("2026-11-27 12:00", { ...range, min: "soon" })).toBe("2026-11-27T11:00:00.000Z");
  });
});

describe("dateTime fromText", () => {
  it.each([
    ["2026-11-27T13:30:00Z", undefined, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27t13:30z", undefined, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27 14:30+01:00", undefined, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27T19:00:00.5+0530", undefined, "2026-11-27T13:30:00.500Z"],
    ["2026-11-27T10:30-03", berlin, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27T13:30:00.123000Z", undefined, "2026-11-27T13:30:00.123Z"],
    ["  2026-11-27T13:30:00.000Z  ", undefined, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27 14:30", berlin, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27T14:30:15.25", berlin, "2026-11-27T13:30:15.250Z"],
    ["2026-11-27 13:30", undefined, "2026-11-27T13:30:00.000Z"],
    ["2026-11-27", berlin, "2026-11-26T23:00:00.000Z"],
    ["2026-03-29", berlin, "2026-03-28T23:00:00.000Z"],
    ["2026-03-29 02:30", berlin, "2026-03-29T01:30:00.000Z"],
    ["2026-10-25 02:30", berlin, "2026-10-25T00:30:00.000Z"],
    ["2026-03-08 02:30", { timeZone: "America/New_York" }, "2026-03-08T07:30:00.000Z"],
    ["2026-01-01 05:30", { timeZone: "+05:30" }, "2026-01-01T00:00:00.000Z"],
    ["0026-06-15 08:00", undefined, "0026-06-15T08:00:00.000Z"],
    ["2026-11-27T13:30Z", { timeZone: "Not/AZone" }, "2026-11-27T13:30:00.000Z"],
  ] as const)("reads %s", (text, options, expected) => {
    expect(fromText(text, options)).toBe(expected);
  });

  it("reads blank text as null", () => {
    expect(fromText("")).toBeNull();
    expect(fromText("   ")).toBeNull();
  });

  it.each([
    "2026-11-27 24:00",
    "2026-11-27 12:60",
    "2026-11-27 12:00:60",
    "2026-02-30",
    "2026-13-01 10:00",
    "2026-11-27T12:00+24:00",
    "2026-11-27T12:00+05:3",
    "Nov 27, 2026, 2:30 PM",
    "27.11.2026 14:30",
    "2026-11-27T13:30:00.000Z".padEnd(41, "0"),
    "0000-01-01T00:00+01:00",
    "9999-12-31T23:59-01:00",
    "1".repeat(100_000),
  ])("rejects %s", (text) => {
    expect(() => fromText(text, berlin)).toThrow();
  });

  it("rejects zone-less and date-only text in a zone Intl rejects", () => {
    expect(() => fromText("2026-11-27 13:30", { timeZone: "Not/AZone" })).toThrow();
    expect(() => fromText("2026-11-27", { timeZone: "Not/AZone" })).toThrow();
  });

  it("reads every zoned text to the instant parseInstant of data-grid-server-query reads", () => {
    for (const text of ["2026-11-27T13:30:00Z", "2026-11-27 14:30+01:00", "2026-11-27T19:00:00.5+0530", "2026-11-27T10:30-03", "2026-11-27T13:30:00.123000Z", "1969-12-31T23:59:59.999Z", "0026-06-15T08:00:00.000Z"]) {
      expect(fromText(text), text).toBe(parseInstant(text));
    }
  });
});

describe("dateTime microsecond text", () => {
  const utc: DateTimeOptions = { timeZone: "UTC" };

  it.each(["2024-01-01T10:00:00.123456Z", "2024-01-01T10:00:00.123456+00:00", "2024-01-01 10:00:00.1239+00", "2024-01-01T11:00:00.1234567+01:00"])("reads %s to the millisecond", (text) => {
    expect(fromText(text, utc)).toBe("2024-01-01T10:00:00.123Z");
    expect(display(text, utc)).toBe("Jan 1, 2024, 10:00 AM");
    expect(dateTimeCellType.filter!.setValues!(text, utc)).toEqual([{ value: "2024-01-01", label: "Jan 1, 2024" }]);
  });

  it("refuses a filter bound with a nonzero digit past the millisecond, as the query layer does", () => {
    const predicate = (value: string) => makeFilterPredicate(rowAccessorFor([{ id: "at", header: "At", accessorKey: "at", type: "dateTime", options: utc }] as never, [{ at: "2024-01-01T10:00:00.123Z" }], types as never), [{ columnId: "at", operator: "equals", value } as never])(0);
    expect(predicate("2024-01-01T10:00:00.123000Z")).toBe(true);
    expect(predicate("2024-01-01T10:00:00.123456Z")).toBe(false);
  });

  it("writes an updateCells value that differs past the millisecond", () => {
    const store = createDataGridStore({ data: [{ id: "r0", at: "2024-01-01T10:00:00.123456Z" }], columns: [{ id: "at", header: "At", accessorKey: "at", type: "dateTime", options: utc }], cellTypes: types, getRowId: (row: { id: string }) => row.id } as unknown as InternalSyncProps);
    store.getState().actions.updateCells([{ rowId: "r0", columnId: "at", value: "2024-01-01T10:00:00.123789Z" }], { source: "stream" });
    expect((store.getState().data[0] as { at: string }).at).toBe("2024-01-01T10:00:00.123789Z");
  });

  it("counts two values as equal only for the same instant with the same digits past the millisecond", () => {
    const isEqual = (a: unknown, b: unknown) => dateTimeCellType.isEqual?.(a as string, b as string, utc) ?? Object.is(a, b);
    const stored = "2024-01-01T10:00:00.123456Z";
    expect(isEqual(stored, "2024-01-01T10:00:00.123789Z")).toBe(false);
    expect(isEqual(stored, "2024-01-01T10:00:00.123Z")).toBe(false);
    expect(isEqual(stored, "2024-01-01T11:00:00.12345600+01:00")).toBe(true);
    expect(isEqual("2024-01-01T10:00:00.123Z", "2024-01-01T10:00:00.123000Z")).toBe(true);
    expect(isEqual("2024-01-01T10:00:00.000+05:00", "2024-01-01T05:00:00.000Z")).toBe(true);
    expect(isEqual(stored, "2024-01-01T10:00:00.124Z")).toBe(false);
    expect(isEqual(null, null)).toBe(true);
    expect(isEqual(null, stored)).toBe(false);
    expect(isEqual("not a time", "not a time")).toBe(true);
    expect(isEqual("not a time", "not a time either")).toBe(false);
  });

  it("orders readable values by instant, then text, and puts text without an instant last", () => {
    const values = ["not a time", "2024-01-01T10:00:00.000+05:00", null, "2024-01-01T06:00:00.000Z", "2024-01-01T05:00:00.000000Z", "2024-01-01T05:00:00.000Z"];
    expect([...values].sort(dateTimeCellType.compare!)).toEqual([null, "2024-01-01T05:00:00.000000Z", "2024-01-01T05:00:00.000Z", "2024-01-01T10:00:00.000+05:00", "2024-01-01T06:00:00.000Z", "not a time"]);
  });
});

describe("dateTime display and text forms", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the instant in the column zone and locale, the same on any host zone", () => {
    expect(display("2026-11-27T13:30:00.000Z")).toBe("Nov 27, 2026, 1:30 PM");
    expect(display("2026-11-27T13:30:00.000Z", { ...berlin, locale: "de-DE" })).toBe("27.11.2026, 14:30");
    expect(display("2026-11-27T13:30:00.000Z", { ...berlin, locale: "en-GB", displayFormat: { dateStyle: "long", timeStyle: "medium" } })).toBe("27 November 2026 at 14:30:00");
  });

  it("shows another ISO form and a Date like the canonical text, and other text as it is", () => {
    expect(display("2026-11-27T14:30:00+01:00", berlin)).toBe(display("2026-11-27T13:30:00.000Z", berlin));
    expect(display(new Date("2026-11-27T13:30:00.000Z"), berlin)).toBe(display("2026-11-27T13:30:00.000Z", berlin));
    expect(display("soon", berlin)).toBe("soon");
    expect(display(null, berlin)).toBe("");
  });

  // the warning is once per zone and module, so a retry or a repeat takes a zone of its own
  let badZoneRun = 0;

  it("shows the ISO text for an invalid zone and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const options = { timeZone: `Mars/Olympus-${++badZoneRun}` };
    expect(display("2026-11-27T13:30:00.000Z", options)).toBe("2026-11-27T13:30:00.000Z");
    expect(display("2026-11-28T13:30:00.000Z", options)).toBe("2026-11-28T13:30:00.000Z");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("[data-grid-date-time] invalid timeZone, locale, or displayFormat, showing the ISO text");
  });

  it("warns once about an invalid zone that refuses zone-less text, also on a column with no values", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const options = { timeZone: `Europe/Berln-${++badZoneRun}` };
    expect(() => dateTimeCellType.fromText!("2026-01-01 10:00", options)).toThrow("unknown time zone");
    expect(() => dateTimeCellType.fromText!("2026-01-02", options)).toThrow("unknown time zone");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("[data-grid-date-time] invalid timeZone");
  });

  it("copies the stored text and a Date as its ISO text", () => {
    expect(dateTimeCellType.toText("2026-11-27T13:30:00.000Z")).toBe("2026-11-27T13:30:00.000Z");
    expect(dateTimeCellType.toText(new Date("2026-11-27T13:30:00.000Z") as never)).toBe("2026-11-27T13:30:00.000Z");
    expect(dateTimeCellType.toText(null)).toBe("");
  });

  it("searches the wall time in the zone, with seconds and milliseconds only when set", () => {
    expect(searchText("2026-11-27T13:30:00.000Z", berlin)).toBe("2026-11-27 14:30");
    expect(searchText("2026-11-27T13:30:15.000Z", berlin)).toBe("2026-11-27 14:30:15");
    expect(searchText("2026-11-27T13:30:00.250Z", berlin)).toBe("2026-11-27 14:30:00.250");
    expect(searchText("0026-06-15T08:00:00.000Z")).toBe("0026-06-15 08:00");
  });

  it("reads its search text back to the same instant", () => {
    for (const value of ["2026-11-27T13:30:00.000Z", "2026-11-27T13:30:15.000Z", "2026-11-27T13:30:00.250Z", "2026-03-29T01:30:00.000Z", "2026-10-25T00:30:00.000Z", "1969-12-31T23:59:59.999Z"]) {
      expect(fromText(searchText(value, berlin), berlin), value).toBe(value);
    }
  });

  it("searches the ISO text when the wall time leaves the years 0000 to 9999", () => {
    expect(searchText("0000-01-01T00:00:00.000Z", { timeZone: "-05:00" })).toBe("0000-01-01T00:00:00.000Z");
    expect(searchText("9999-12-31T23:00:00.000Z", { timeZone: "+05:00" })).toBe("9999-12-31T23:00:00.000Z");
  });

  it("reads the later side of a repeated hour back to the earlier side", () => {
    expect(searchText("2026-10-25T01:30:00.000Z", berlin)).toBe("2026-10-25 02:30");
    expect(fromText("2026-10-25 02:30", berlin)).toBe("2026-10-25T00:30:00.000Z");
  });
});

describe("dateTime sort", () => {
  it("puts null first in the comparator and orders canonical instants by their text", () => {
    const values = ["2026-11-27T13:30:00.123Z", null, "1969-12-31T23:59:59.999Z", "2026-11-27T13:30:00.000Z", null];
    expect([...values].sort(dateTimeCellType.compare!)).toEqual([null, null, "1969-12-31T23:59:59.999Z", "2026-11-27T13:30:00.000Z", "2026-11-27T13:30:00.123Z"]);
    expect(dateTimeCellType.isEmpty!(null)).toBe(true);
    expect(dateTimeCellType.isEmpty!("2026-11-27T13:30:00.000Z")).toBe(false);
  });
});

describe("dateTime filter", () => {
  const column = { id: "at", header: "At", accessorKey: "at", type: "dateTime", options: { timeZone: CASE_ZONE } } as ColumnDef<unknown, unknown>;
  const keptIds = (operator: string, value: unknown) => {
    const accessor = rowAccessorFor([column] as never, CASE_ROWS, types as never);
    const keep = makeFilterPredicate(accessor, [{ columnId: "at", operator, value } as never]);
    return CASE_ROWS.filter((_, index) => keep(index)).map((row) => row.id);
  };

  it.each(FILTER_CASES.map((c) => [c.operator, JSON.stringify(c.value ?? null), c] as const))("%s %s keeps the rows of the shared case table", (_, __, c) => {
    expect(keptIds(c.operator, c.value)).toEqual(c.ids);
  });

  it("covers the last day of year 9999 as a day bound", () => {
    const rows = [{ id: 1, at: "9999-12-31T12:00:00.000Z" }, { id: 2, at: "9999-12-30T12:00:00.000Z" }];
    const accessor = rowAccessorFor([{ ...column, options: {} }] as never, rows, types as never);
    const kept = (operator: string) => {
      const keep = makeFilterPredicate(accessor, [{ columnId: "at", operator, value: "9999-12-31" } as never]);
      return rows.filter((_, index) => keep(index)).map((row) => row.id);
    };
    expect([kept("equals"), kept("lte"), kept("gt"), kept("lt")]).toEqual([[1], [1, 2], [], [2]]);
  });

  it("reads day bounds in the column zone", () => {
    const utc = { ...column, options: {} } as ColumnDef<unknown, unknown>;
    const accessor = rowAccessorFor([utc] as never, CASE_ROWS, types as never);
    const keep = makeFilterPredicate(accessor, [{ columnId: "at", operator: "equals", value: "2026-03-29" } as never]);
    expect(CASE_ROWS.filter((_, index) => keep(index)).map((row) => row.id)).toEqual([3, 4, 5]);
  });

  it("lists one set value per row: its day in the column zone, labelled in the column locale", () => {
    const setValues = dateTimeCellType.filter!.setValues!;
    expect(setValues("2026-03-28T23:30:00.000Z", { timeZone: CASE_ZONE })).toEqual([{ value: "2026-03-29", label: "Mar 29, 2026" }]);
    expect(setValues("2026-03-28T23:30:00.000Z", { locale: "de-DE" })).toEqual([{ value: "2026-03-28", label: "28.03.2026" }]);
    expect(setValues(null, {})).toEqual([]);
    expect(setValues("soon", {})).toEqual([]);
    expect(["2026-03-29", "2026-03-28", "2025-12-31"].sort(dateTimeCellType.filter!.compare!)).toEqual(["2025-12-31", "2026-03-28", "2026-03-29"]);
  });

  it("matches a value that the set list counts as blank as a blank in isAnyOf and isNoneOf", () => {
    const rows = [
      { id: 1, at: "2026-11-27T10:00:00.000Z" },
      { id: 2, at: "2026-11-28T10:00:00.000Z" },
      { id: 3, at: "2026-11-27T10:00:00.123456Z" },
      { id: 4, at: "9999-12-31T23:00:00.000Z" },
      { id: 5, at: null },
    ];
    const zoned = { ...column, options: { timeZone: "+05:00" } } as ColumnDef<unknown, unknown>;
    const accessor = rowAccessorFor([zoned] as never, rows, types as never);
    const kept = (operator: string, value: unknown) => {
      const keep = makeFilterPredicate(accessor, [{ columnId: "at", operator, value } as never]);
      return rows.filter((_, index) => keep(index)).map((row) => row.id);
    };
    expect(rows.map((row) => dateTimeCellType.filter!.setValues!(row.at, { timeZone: "+05:00" }).length)).toEqual([1, 1, 1, 0, 0]);
    expect(kept("isAnyOf", ["", "2026-11-27"])).toEqual([1, 3, 4, 5]);
    expect(kept("isAnyOf", [""])).toEqual([4, 5]);
    expect(kept("isNoneOf", [""])).toEqual([1, 2, 3]);
    expect(kept("isNoneOf", ["", "2026-11-27"])).toEqual([2]);
    expect(kept("isNoneOf", ["2026-11-27"])).toEqual([2, 4, 5]);
  });
});

describe("dateTime find and replace and fill", () => {
  it("replaces in the wall time of the column zone and stores the new instant", () => {
    const data = [{ id: "a", at: "2026-11-27T13:30:00.000Z" }];
    const column = { id: "at", header: "At", accessorKey: "at", type: "dateTime", options: berlin } as AnyColumnDef;
    const state = { data, viewIndex: [0], visibleColumns: [column], cellTypes: types as unknown as ReplaceState["cellTypes"], getRowId: (row: unknown) => (row as { id: string }).id, selection: emptySelection() };
    expect(planReplace(state, "14:30", "16:45").patches.map((patch) => patch.value)).toEqual(["2026-11-27T15:45:00.000Z"]);
  });

  it("repeats the source instants in a fill, also ones that differ only in their milliseconds", () => {
    expect(detectSeries(["2026-11-27T13:30:00.000Z", "2026-11-28T13:30:00.000Z"])).toBeNull();
    expect(detectSeries(["2026-11-27T13:30:00.000Z", "2026-11-27T13:30:00.500Z"])).toBeNull();
  });
});

type Row = Record<string, unknown>;

async function importInto(dataRows: string[][], options: DateTimeOptions, column = 0): Promise<{ values: unknown[]; rejected: number }> {
  const { rows, rejected } = await buildImportedRows<Row>({
    dataRows,
    mapping: [{ importColumnIndex: column, gridColumnId: "at" }],
    columns: [{ id: "at", accessorKey: "at", type: "dateTime", options } as ColumnDef<Row, unknown>],
    cellTypes: types as unknown as Record<string, CellType<Row, unknown, unknown>>,
    createRow: () => ({}),
  });
  return { values: rows.map((row) => row["at"]), rejected: rejected.length };
}

describe("dateTime import", () => {
  const timed = new Date(Date.UTC(2026, 10, 27, 14, 30));

  it("reads an XLSX date-time cell with an ISO number format as wall time in the column zone", async () => {
    const file = await workbookFile({ Sheet1: [[{ value: timed, style: { numFmt: "yyyy-mm-dd hh:mm" } }], ["2026-11-27T13:30:00.000Z"]] });
    expect(await importInto((await parseImportFile(file)).rows, berlin)).toEqual({ values: ["2026-11-27T13:30:00.000Z", "2026-11-27T13:30:00.000Z"], rejected: 0 });
  });

  it("reads the stored date and time of an XLSX cell in a date-only format as wall time in the column zone", async () => {
    const file = await workbookFile({ Sheet1: [[new Date(Date.UTC(2026, 2, 29))], [timed]] });
    expect(await importInto((await parseImportFile(file)).rows, berlin)).toEqual({ values: ["2026-03-28T23:00:00.000Z", "2026-11-27T13:30:00.000Z"], rejected: 0 });
  });

  it("reads a locale-formatted XLSX date-time cell by its stored value in both value modes", async () => {
    const file = await workbookFile({ Sheet1: [[{ value: timed, style: { numFmt: "m/d/yy h:mm" } }]] });
    expect(await importInto((await parseImportFile(file)).rows, berlin)).toEqual({ values: ["2026-11-27T13:30:00.000Z"], rejected: 0 });
    expect(await importInto((await parseImportFile(file, { valueMode: "raw" })).rows, berlin)).toEqual({ values: ["2026-11-27T13:30:00.000Z"], rejected: 0 });
  });

  it("imports the CSV text that copy and export write back to the same values", async () => {
    const values = ["2026-11-27T13:30:00.000Z", null, "1969-12-31T23:59:59.999Z"];
    const csv = ["id,at", ...values.map((value, index) => `${index},${dateTimeCellType.toText(value)}`)].join("\n");
    const parsed = await parseImportFile(new File([csv], "events.csv", { type: "text/csv" }));
    expect(await importInto(parsed.rows.slice(1), berlin, 1)).toEqual({ values, rejected: 0 });
  });
});

describe("header filter days outside the years 0000 to 9999", () => {
  it("lists no day for a wall year that no filter bound can read", () => {
    const setValues = dateTimeCellType.filter!.setValues!;
    expect(setValues("9999-12-31T23:00:00.000Z", { timeZone: "+05:00" })).toEqual([]);
    expect(setValues("0000-01-01T00:00:00.000Z", { timeZone: "-05:00" })).toEqual([]);
  });
});
