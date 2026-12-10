import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { numberCellType, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridImportPreview, type ImportBuildResult, type ImportTargetColumn } from "./use-data-grid-import";
import { buildImportedRows, IMPORT_CANCELLED_MESSAGE } from "./build-imported-rows";
import { translatesRejectedCells, useImportReview, type ReviewBuild } from "./import-review";

type Row = { id: string; name: string };

const textCellType: CellType<Row, string> = {
  Cell: () => null,
  Editor: () => null,
  toText: (value) => value ?? "",
  fromText: (text) => text,
  clearValue: () => "",
  isEmpty: (value) => value === "",
};
const cellTypes = { text: textCellType, number: numberCellType } as never;
const targets: ImportTargetColumn[] = [{ id: "name", header: "Name" }, { id: "notes", header: "Remarks" }];
const csv = (text: string) => new File([text], "people.csv", { type: "text/csv" });

describe("review aborts and resets", () => {
  it("an abort stops a small build from starting more async validations", async () => {
    let started = 0;
    // an async schema: the import runs it with the shared concurrency cap
    const slowSchema = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: async (value: unknown) => {
          started++;
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { value };
        },
      },
    };
    const asyncColumns = [{ id: "name", header: "Name", accessorKey: "name", type: "text", validate: slowSchema }] as unknown as ColumnDef<Row, unknown>[];
    const controller = new AbortController();
    vi.useFakeTimers();
    try {
      const run = buildImportedRows<Row>({
        dataRows: Array.from({ length: 200 }, (_, i) => [`n${i}`]),
        mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
        columns: asyncColumns,
        cellTypes,
        createRow: (index) => ({ id: String(index), name: "" }),
        signal: controller.signal,
      });
      const outcome = Promise.resolve(run).then(() => "resolved", (error: unknown) => error);
      expect(started).toBeGreaterThan(0);
      controller.abort();
      const atAbort = started;
      // far past every 5 ms validation, so a build that ignores the abort runs all 200
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(outcome).resolves.toMatchObject({ message: IMPORT_CANCELLED_MESSAGE });
      expect(started).toBe(atAbort);
      expect(started).toBeLessThan(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the last review once the rows change, before the new run answers", async () => {
    const answered = () => Promise.resolve({ rows: [], rejected: [{ rowIndex: 0, importColumnIndex: 0, gridColumnId: "name", message: "bad" }], flagged: [] });
    const pending = () => new Promise<never>(() => {});
    const reasonOf = () => "bad";
    const { result, rerender } = renderHook(({ build, options, rows }) => useImportReview(build as never, { options, reasonOf, rows }), {
      initialProps: { build: answered, options: { columns: [] }, rows: [["a"]] },
    });
    await act(async () => {});
    expect(result.current.review?.counts.get("name")).toBe(1);
    rerender({ build: pending, options: { columns: [] }, rows: [["b"]] });
    expect(result.current.review).toBeNull();
  });
});

describe("review on a mapping change", () => {
  type Answer = { resolve: (result: ImportBuildResult<never>) => void; reject: (error: Error) => void };
  const rejectedIn = (gridColumnId: string): ImportBuildResult<never> => ({ rows: [], rejected: [{ rowIndex: 0, importColumnIndex: 0, gridColumnId, message: "bad" }], flagged: [] });
  const setup = () => {
    // StrictMode runs each effect twice; the last run is the live one
    const answers: Answer[] = [];
    const build: ReviewBuild = () => new Promise((resolve, reject) => answers.push({ resolve, reject }));
    const rows = [["a"]];
    const hook = renderHook(({ options, paused }) => useImportReview(build, { options, reasonOf: () => "bad", rows, paused }), { initialProps: { options: {}, paused: false } });
    return { answers, ...hook };
  };

  it("keeps the last review, marked pending, until the run for the new mapping answers", async () => {
    const { answers, result, rerender } = setup();
    await act(async () => answers.at(-1)?.resolve(rejectedIn("name")));
    expect(result.current.pending).toBe(false);
    rerender({ options: {}, paused: false });
    expect(result.current.review?.counts.get("name")).toBe(1);
    expect(result.current.pending).toBe(true);
    await act(async () => answers.at(-1)?.resolve(rejectedIn("role")));
    expect([...(result.current.review?.counts.keys() ?? [])]).toEqual(["role"]);
    expect(result.current.pending).toBe(false);
  });

  it("drops the last review when the new run fails", async () => {
    const { answers, result, rerender } = setup();
    await act(async () => answers.at(-1)?.resolve(rejectedIn("name")));
    rerender({ options: {}, paused: false });
    await act(async () => answers.at(-1)?.reject(new Error("parse failed")));
    expect(result.current).toEqual({ review: null, pending: false });
  });

  it("starts no run while paused and keeps the last review", async () => {
    const { answers, result, rerender } = setup();
    await act(async () => answers.at(-1)?.resolve(rejectedIn("name")));
    const runs = answers.length;
    rerender({ options: {}, paused: true });
    expect(answers).toHaveLength(runs);
    expect(result.current).toEqual({ review: expect.objectContaining({ counts: new Map([["name", 1]]) }), pending: false });
  });

  it("keeps the import rows across a mapping change, so the review keeps its rows", async () => {
    const { result } = renderHook(() => useDataGridImportPreview());
    await act(async () => result.current.loadFile(csv("Name,Notes\nAlice,hi"), targets));
    const before = result.current.importRows;
    act(() => result.current.setMapping(1, null));
    expect(result.current.importRows).toBe(before);
  });
});

describe("translated importRejectedCells", () => {
  const english = (count: number, locale: string) => `${count.toLocaleString(locale)} cell failed validation and was left empty.`;
  it.each([
    ["the default in en-US", (count: number) => english(count, "en-US"), false],
    ["the default with Arabic digits", (count: number) => english(count, "ar-EG-u-nu-arab"), false],
    ["a translation", (count: number) => `${count} Zelle ist leer.`, true],
  ])("%s", (_, label, translated) => {
    expect(translatesRejectedCells(label)).toBe(translated);
  });
});
