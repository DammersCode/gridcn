import { describe, expect, it } from "vitest";
import { distinctColumnValues } from "@/registry/default/blocks/data-grid-toolbar/distinct-values";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { CASE_ROWS, CASE_ZONE, FILTER_CASES } from "@/registry/default/blocks/data-grid-date-time/test/filter-cases.test-helper";
import { mountMode, type MountOptions } from "./modes";

const setup: MountOptions = {
  rows: CASE_ROWS.map((row) => ({ id: `r${row.id}`, name: row.at as string, n: row.id })),
  props: {
    columns: [{ id: "at", header: "At", accessorKey: "name", type: "dateTime", options: { timeZone: CASE_ZONE } }],
    cellTypes: { dateTime: dateTimeCellType },
  },
};

// The client modes evaluate the dateTime filter in the browser; the server modes send it to data-grid-server-query.
const clientModes = {
  L: () => mountMode("L", setup),
  PC: () => mountMode("PC", setup),
  C: () => mountMode("C", setup),
};

const idOf = (rowId: string) => Number(rowId.slice(1));

describe.each(Object.entries(clientModes))("dateTime cell in mode %s", (_mode, mount) => {
  it("filters every case of the shared table to the rows data-grid-server-query keeps", async () => {
    const grid = await mount();
    for (const c of FILTER_CASES) {
      grid.setFilters([{ filterId: "f", columnId: "at", operator: c.operator, value: c.value } as never]);
      await grid.settle();
      expect(grid.fullViewIds().map(idOf).sort((a, b) => a - b), `${c.operator} ${JSON.stringify(c.value)}`).toEqual(c.ids);
    }
  });

  it("sorts by instant with empty cells last", async () => {
    const grid = await mount();
    grid.setSorts([{ columnId: "at", direction: "desc" }]);
    await grid.settle();
    expect(grid.fullViewIds().map(idOf)).toEqual([10, 8, 7, 6, 5, 4, 3, 2, 1, 9]);
  });

  it("lists the days of the column zone in the header filter", async () => {
    const grid = await mount();
    const { values } = distinctColumnValues(grid.state(), "at");
    expect(values.map((value) => [value.key, value.label, value.count])).toEqual([
      ["", expect.any(String), 1],
      ["2026-03-28", "Mar 28, 2026", 1],
      ["2026-03-29", "Mar 29, 2026", 3],
      ["2026-03-30", "Mar 30, 2026", 1],
      ["2026-10-25", "Oct 25, 2026", 2],
      ["2026-11-27", "Nov 27, 2026", 2],
    ]);
  });
});

