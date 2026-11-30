import { describe, expect, it } from "vitest";
import { cellTypes } from "@/registry/default/blocks/data-grid/cell-types/cell-types";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/data-grid-lookup";
import { multiSelectCellType } from "@/registry/default/blocks/data-grid-multi-select/data-grid-multi-select";
import type { CellType } from "@/registry/default/blocks/data-grid/types";

const types = { ...cellTypes, dateTime: dateTimeCellType, lookup: lookupCellType, multiSelect: multiSelectCellType } as Record<string, CellType>;

const nullProto = Object.create(null) as object;
const badToString = { toString: () => { throw new Error("toString"); } };
const DIRTY: unknown[] = [null, undefined, "", "x", 0, -1, Number.NaN, 12n, Symbol("s"), true, [], ["a", 1], {}, nullProto, badToString, new Date(Number.NaN), { value: "a" }];
const OPTIONS: unknown[] = [undefined, {}, { choices: [{ value: "a", label: "A" }] }];
const FILTERS = ["contains", "equals", "isAnyOf", "isBetween", "gt", "isEmpty"].map((operator) => ({ columnId: "c", operator, value: "a", values: ["a"], valueTo: "b" }));

function throwsOf(name: string, call: () => unknown): string[] {
  try {
    call();
    return [];
  } catch (error) {
    return [`${name}: ${(error as Error).message}`];
  }
}

// Dirty data reaches compare, isEqual, filter.match, filter.compare, and setValues from untyped rows, a server, or an import.
describe("built-in cell types on dirty data", () => {
  it("never throw from compare, isEqual, filter.match, filter.compare, or setValues", () => {
    const failures: string[] = [];
    for (const [key, type] of Object.entries(types)) {
      for (const options of OPTIONS) {
        for (const a of DIRTY) {
          failures.push(...throwsOf(`${key}.setValues`, () => type.filter?.setValues?.(a, options as never)));
          for (const filter of FILTERS) failures.push(...throwsOf(`${key}.filter.match ${filter.operator}`, () => type.filter?.match?.(a, filter as never, options as never)));
          for (const b of DIRTY) {
            failures.push(...throwsOf(`${key}.compare`, () => type.compare?.(a, b, options as never)));
            failures.push(...throwsOf(`${key}.isEqual`, () => type.isEqual?.(a, b, options as never)));
            failures.push(...throwsOf(`${key}.filter.compare`, () => type.filter?.compare?.(String(DIRTY.indexOf(a)), String(DIRTY.indexOf(b)))));
          }
        }
      }
    }
    expect([...new Set(failures)]).toEqual([]);
  });
});
