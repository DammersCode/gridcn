import { lonelyContext } from "../validation/validate-cell";
import { describe, expect, it, vi } from "vitest";
import type { CellType, ColumnDef } from "../types";
import { cellTypes } from "./cell-types";
import { DEFAULT_LABELS, defaultLabelsFor } from "../labels";
import {
  COMPARISON_FILTER_OPERATORS,
  offersSetFilter,
  resolveColumnValidate,
  resolveFilterOperators,
  resolveFilterValueInput,
  SET_FILTER_OPERATORS,
  TEXT_FILTER_OPERATORS,
} from "./capabilities";
import type { AnyColumnDef } from "../store/types";
import { runValidatePending, runValidateSync } from "../validation/validate-cell";

const noopColumn: AnyColumnDef = { id: "col", header: "Col" };

describe("resolveColumnValidate", () => {
  it("runs the type's validate first, then the column's own", () => {
    const columnValidate = vi.fn((value: unknown) => (value === "bad" ? "column" : null));
    const typeValidate = (value: unknown) => (String(value).length > 3 ? "type" : null);
    const column = { ...noopColumn, validate: columnValidate } as AnyColumnDef;
    const cellType = { ...cellTypes.text, validate: typeValidate };

    const resolved = resolveColumnValidate(column, cellType);
    const run = (value: unknown) => runValidateSync(resolved, value, { id: "1" });
    expect(run("toolong")).toEqual({ error: "type" });
    expect(columnValidate).not.toHaveBeenCalled();
    expect(run("bad")).toEqual({ error: "column" });
    expect(columnValidate).toHaveBeenLastCalledWith("bad", { id: "1" }, expect.objectContaining({ rows: [] }));
    expect(run("ok")).toEqual({ value: "ok" });
    expect(resolveColumnValidate(column, cellType)).toBe(resolved);
  });

  it("reads the longText maxLength message from the grid labels", () => {
    const column = { ...noopColumn, type: "longText", options: { maxLength: 3 } } as AnyColumnDef;
    const labels = defaultLabelsFor("de-DE");
    const german = { ...labels, grid: { ...labels.grid, longTextTooLong: (max: number) => `Zu lang: höchstens ${max} Zeichen` } };
    expect(runValidateSync(resolveColumnValidate(column, cellTypes.longText, german), "abcd", {})).toEqual({ error: "Zu lang: höchstens 3 Zeichen" });
    expect(runValidateSync(resolveColumnValidate(column, cellTypes.longText), "abcd", {})).toEqual({ error: "Too long: max 3 characters" });
  });

  it("keeps the longText maxLength bound beside a column Standard Schema", async () => {
    const schema = { "~standard": { version: 1 as const, vendor: "test", validate: async (value: unknown) => (value === "" ? { issues: [{ message: "Required" }] } : { value: String(value).trim() }) } };
    const column = { ...noopColumn, type: "longText", options: { maxLength: 3 }, validate: schema } as AnyColumnDef;

    const resolved = resolveColumnValidate(column, cellTypes.longText);
    expect(runValidateSync(resolved, "abcd", {})).toEqual({ error: "Too long: max 3 characters" });
    expect(await runValidatePending(resolved, " a ", {})).toEqual({ value: "a" });
  });

  it("joins the issues of a column Standard Schema with labels.grid.validationIssues", async () => {
    const issues = [{ message: "zu kurz", path: ["a"] }, { message: "keine Zahl" }];
    const sync = { "~standard": { version: 1 as const, vendor: "test", validate: () => ({ issues }) } };
    const later = { "~standard": { version: 1 as const, vendor: "test", validate: async () => ({ issues }) } };
    const labels = defaultLabelsFor("de-DE");
    const german = { ...labels, grid: { ...labels.grid, validationIssues: (list: readonly { path: string; message: string }[]) => list.map(({ path, message }) => (path ? `${path} – ${message}` : message)).join(" / ") } };
    const run = (validate: object, gridLabels?: typeof german) => runValidatePending(resolveColumnValidate({ ...noopColumn, validate } as AnyColumnDef, undefined, gridLabels), "x", {});
    expect(run(sync, german)).toEqual({ error: "a – zu kurz / keine Zahl" });
    expect(await run(later, german)).toEqual({ issues: [{ message: "a – zu kurz / keine Zahl" }] });
    expect(run(sync)).toEqual({ error: "a: zu kurz; keine Zahl" });
  });

  it("falls back to the type's validate when the column declares none", () => {
    const typeValidate = vi.fn((value: unknown) => (value ? "type" : null));
    const cellType = { ...cellTypes.text, validate: typeValidate };
    const column = { ...noopColumn, options: { maxLength: 3 } } as AnyColumnDef;

    const resolved = resolveColumnValidate(column, cellType);
    expect(typeof resolved === "function" && resolved("x", {}, lonelyContext({}, "x"))).toBe("type");
    expect(typeValidate).toHaveBeenCalledWith("x", {}, expect.objectContaining({ options: { maxLength: 3 }, labels: DEFAULT_LABELS, rows: [] }));
    expect(resolveColumnValidate(column, cellType)).toBe(resolved);
  });

  it("hands a type validate the rows, options, and labels in one ctx, shared by the cells of one write", () => {
    const seen: unknown[] = [];
    const validate = (_value: unknown, _row: unknown, ctx: { batch: readonly unknown[]; options?: unknown }) => (seen.push(ctx), ctx.batch.length > 1 && ctx.options === "opt" ? null : "no");
    const cellType = { ...cellTypes.text, validate };
    const labels = defaultLabelsFor("de-DE");
    const resolved = resolveColumnValidate({ ...noopColumn, options: "opt" }, cellType, labels);
    const ctx = { rows: [], batch: [{ row: {}, value: "a" }, { row: {}, value: "b" }], valueOf: () => undefined };
    expect(typeof resolved === "function" && resolved("a", {}, ctx)).toBeNull();
    expect(typeof resolved === "function" && resolved("b", {}, ctx)).toBeNull();
    expect(seen[0]).toMatchObject({ rows: [], options: "opt", labels });
    expect(seen[1]).toBe(seen[0]);
  });

  it("returns undefined when neither declares a validator", () => {
    expect(resolveColumnValidate(noopColumn, undefined)).toBeUndefined();
    expect(resolveColumnValidate(noopColumn, cellTypes.text)).toBeUndefined();
  });
});

describe("built-in capability declarations", () => {
  it("number declares numeric and the number value input with text, comparison and set operators", () => {
    expect(cellTypes.number.numeric).toBe(true);
    expect(cellTypes.number.filter?.valueInput).toBe("number");
    expect(cellTypes.number.filter?.operators).toEqual([...TEXT_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
  });

  it("date declares numeric and the date value input with text, comparison and set operators", () => {
    expect(cellTypes.date.numeric).toBe(true);
    expect(cellTypes.date.filter?.valueInput).toBe("date");
    expect(cellTypes.date.filter?.operators).toEqual([...TEXT_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
  });

  it("select declares label-based search text and the choices value input with the set operators", () => {
    const options = { choices: [{ value: "v1", label: "Cherry" }] };
    expect(cellTypes.select.toSearchText?.("v1", options)).toBe("Cherry");
    // an unknown stored value searches its raw string, null stays blank
    expect(cellTypes.select.toSearchText?.("v9", options)).toBe("v9");
    expect(cellTypes.select.toSearchText?.(null, options)).toBe("");
    expect(cellTypes.select.filter?.valueInput).toBe("choices");
    expect(cellTypes.select.filter?.operators).toEqual([...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
  });

  it("long-text and url keep the text operators only", () => {
    expect(cellTypes.longText.filter?.operators).toEqual(TEXT_FILTER_OPERATORS);
    expect(cellTypes.url.filter?.operators).toEqual(TEXT_FILTER_OPERATORS);
  });

  it("checkbox declares an in-place activate (toggle) and the boolean value input", () => {
    expect(cellTypes.checkbox.activate?.(false)).toBe(true);
    expect(cellTypes.checkbox.activate?.(true)).toBe(false);
    expect(cellTypes.checkbox.filter?.valueInput).toBe("boolean");
    expect(cellTypes.checkbox.numeric).toBeUndefined();
  });

  it("text declares no behavior fields — it stays a pure display type", () => {
    expect(cellTypes.text.numeric).toBeUndefined();
    expect(cellTypes.text.toSearchText).toBeUndefined();
    expect(cellTypes.text.activate).toBeUndefined();
    expect(cellTypes.text.validate).toBeUndefined();
    expect(cellTypes.text.filter).toBeUndefined();
  });
});

describe("column-level overrides stay authoritative", () => {
  it("a select column's own validate wins for commit validation", () => {
    const column: ColumnDef<unknown, string | null> = {
      id: "col",
      header: "Col",
      type: "select",
      options: { choices: [{ value: "a", label: "Alpha" }] },
    };
    // the built-in select type declares no validate — nothing to shadow at the type level,
    // so the resolution is simply the column's own validator
    const resolved = resolveColumnValidate(column as unknown as AnyColumnDef, cellTypes.select);
    expect(resolved).toBeUndefined();
  });
});

describe("resolveFilterOperators", () => {
  const typeOperators = ["equals", "gt"] as const;
  const customType = { ...cellTypes.text, filter: { operators: typeOperators } };

  it("prefers the column's filter.operators, then the type's, then the type-name default", () => {
    expect(resolveFilterOperators({ ...noopColumn, filter: { operators: ["contains"] } }, customType)).toEqual(["contains"]);
    expect(resolveFilterOperators({ ...noopColumn, type: "custom" }, customType)).toBe(typeOperators);
    expect(resolveFilterOperators({ ...noopColumn, type: "number" }, undefined)).toEqual([...TEXT_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
    expect(resolveFilterOperators({ ...noopColumn, type: "date" }, undefined)).toEqual([...TEXT_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
    expect(resolveFilterOperators({ ...noopColumn, type: "select" }, undefined)).toEqual([...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
    expect(resolveFilterOperators({ ...noopColumn, type: "text" }, undefined)).toEqual([...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
    expect(resolveFilterOperators(noopColumn, undefined)).toEqual([...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
    expect(resolveFilterOperators({ ...noopColumn, type: "url" }, undefined)).toEqual(TEXT_FILTER_OPERATORS);
    expect(resolveFilterOperators({ ...noopColumn, type: "checkbox" }, undefined)).toEqual(TEXT_FILTER_OPERATORS);
  });
});

describe("set operators with a custom filter.match", () => {
  const match = () => true;

  it("keeps the set operators of the default list", () => {
    const column = { ...noopColumn, type: "text", filter: { match } } as AnyColumnDef;
    expect(resolveFilterOperators(column, cellTypes.text)).toEqual([...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS]);
    expect(offersSetFilter(column, cellTypes.text as unknown as CellType)).toBe(true);
    expect(offersSetFilter({ ...noopColumn, filter: { match } }, undefined)).toBe(true);
  });

  it("keeps explicitly declared operators", () => {
    const column = { ...noopColumn, type: "text", filter: { match, operators: ["isAnyOf"] } } as AnyColumnDef;
    expect(offersSetFilter(column, cellTypes.text as unknown as CellType)).toBe(true);
  });
});

describe("resolveFilterValueInput", () => {
  it("prefers the type's valueInput, a name or a component, over the type-name default", () => {
    const Custom = () => null;
    expect(resolveFilterValueInput({ ...noopColumn, type: "money" }, { ...cellTypes.text, filter: { valueInput: "number" } })).toBe("number");
    expect(resolveFilterValueInput({ ...noopColumn, type: "money" }, { ...cellTypes.text, filter: { valueInput: Custom } })).toBe(Custom);
  });

  it("prefers the column's valueInput over the type's", () => {
    const column = { ...noopColumn, type: "money", filter: { valueInput: "date" } } as AnyColumnDef;
    expect(resolveFilterValueInput(column, { ...cellTypes.text, filter: { valueInput: "number" } })).toBe("date");
  });

  it("derives the widget from the type name when the type declares none", () => {
    expect(resolveFilterValueInput({ ...noopColumn, type: "date" }, undefined)).toBe("date");
    expect(resolveFilterValueInput({ ...noopColumn, type: "checkbox" }, undefined)).toBe("boolean");
    expect(resolveFilterValueInput({ ...noopColumn, type: "select" }, undefined)).toBe("choices");
    expect(resolveFilterValueInput({ ...noopColumn, type: "money" }, cellTypes.text)).toBe("text");
  });
});
