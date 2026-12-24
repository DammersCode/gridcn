import { afterEach, expect, it, vi } from "vitest";
import { fastestRatio } from "../test/perf-budget.test-helper";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

afterEach(() => vi.unstubAllEnvs());

type Row = Record<string, string | number>;
const NUMBER_COLUMNS = ["a", "b", "c", "d"];

it.each(["filter", "highlight"] as const)("reads no number text for a word with letters over 50k rows (searchMode=%s)", (searchMode) => {
  vi.stubEnv("NODE_ENV", "production");
  const rows = Array.from({ length: 50_000 }, (_, i): Row => ({ id: `r${i}`, ...Object.fromEntries(NUMBER_COLUMNS.map((id, at) => [id, i * 1.37 + at])) }));
  const columns = NUMBER_COLUMNS.map((id) => ({ id, header: id, accessorKey: id, type: "number" }));
  const store = createDataGridStore({ defaultData: rows, columns, getRowId: (row: Row) => row["id"], searchMode } as unknown as InternalSyncProps); // the test rows are erased at the store boundary
  // No cell holds either word, and only the digits need every number as text. The grid keeps the views of recent words, so each search is new.
  let turn = 0;
  const search = (text: string) => () => {
    store.getState().actions.setSearchText("");
    store.getState().actions.setSearchText(`${text}${++turn}`);
  };
  const { ratio, subjectMs, referenceMs } = fastestRatio(search("meyer"), search("999999999"), { warmup: 2, rounds: 7 });
  // Runs measured 0.07 to 0.21; a search that reads every number measured 0.70 to 0.90.
  expect(ratio, `letters ${subjectMs.toFixed(1)} ms, digits ${referenceMs.toFixed(1)} ms`).toBeLessThan(0.45);
}, 60_000);
