import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { numberCellType, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { IMPORT_CANCELLED_MESSAGE } from "./build-imported-rows";
import { useDataGridImportPreview, type ImportTargetColumn } from "./use-data-grid-import";

type Row = Record<string, unknown>;

let fromTextCalls = 0;
const countingText: CellType<Row, string> = {
  Cell: () => null,
  Editor: () => null,
  toText: (value) => value ?? "",
  fromText: (text) => {
    fromTextCalls++;
    return text;
  },
  clearValue: () => "",
  isEmpty: (value) => value === "",
};
const cellTypes = { text: countingText, number: numberCellType } as never;
const columns = [
  { id: "code", header: "Code", accessorKey: "code", type: "text" },
  { id: "count", header: "Count", accessorKey: "count", type: "number" },
] as unknown as ColumnDef<Row, unknown>[];
const targets: ImportTargetColumn[] = [{ id: "code", header: "Code" }, { id: "count", header: "Count" }];

async function loaded(rowCount: number) {
  const lines = ["Code,Count"];
  // every other count is unreadable, so half the cells are rejected
  for (let i = 0; i < rowCount; i++) lines.push(`C${i},${i % 2 === 0 ? i : "n/a"}`);
  const hook = renderHook(() => useDataGridImportPreview());
  await act(async () => hook.result.current.loadFile(new File([lines.join("\n")], "big.csv", { type: "text/csv" }), targets));
  return hook.result.current;
}

/** The review build: empty base rows, the grid's columns and cell types, a signal. */
const review = (preview: Awaited<ReturnType<typeof loaded>>, signal: AbortSignal) => preview.build<Row>({ columns, cellTypes, createRow: () => ({}), signal });

describe("import review at scale", () => {
  it("stops between chunks when a newer mapping aborts it", async () => {
    const preview = await loaded(100_000);
    const controller = new AbortController();
    fromTextCalls = 0;
    const run = review(preview, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(run).rejects.toThrow(IMPORT_CANCELLED_MESSAGE);
    expect(fromTextCalls).toBeLessThan(100_000);
  });

  it("never blocks the event loop longer than a few chunks of work, whatever the row count", async () => {
    const small = await loaded(2_000);
    let reference = Infinity;
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      await review(small, new AbortController().signal);
      reference = Math.min(reference, performance.now() - started);
    }
    const big = await loaded(100_000);
    const longestGapOfOneReview = async () => {
      let lastBeat = performance.now();
      let longestGap = 0;
      let beats = 0;
      let running = true;
      const beat = () => {
        const now = performance.now();
        longestGap = Math.max(longestGap, now - lastBeat);
        lastBeat = now;
        beats++;
        if (running) setTimeout(beat, 0);
      };
      setTimeout(beat, 0);
      const result = await review(big, new AbortController().signal);
      running = false;
      expect(result?.rejected).toHaveLength(50_000);
      expect(beats).toBeGreaterThan(10);
      return longestGap;
    };
    // a review without yields blocks for the whole build every time; one preempted beat under load does not repeat
    let longestGap = Infinity;
    for (let run = 0; run < 3 && longestGap >= reference * 8; run++) longestGap = Math.min(longestGap, await longestGapOfOneReview());
    // a chunk is 2,000 rows: the longest block stays near one 2,000-row build, not a 100,000-row one
    expect(longestGap).toBeLessThan(reference * 8);
  });
});
