import { afterEach, expect, it, vi } from "vitest";
import { fastestRatio } from "../test/perf-budget.test-helper";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

afterEach(() => vi.unstubAllEnvs());

type Row = { id: string; t: string };

function sortedStore(data: Row[]) {
  const init = { defaultData: data, columns: [{ id: "t", header: "T", accessorKey: "t", type: "text" }], getRowId: (row: Row) => row.id } as unknown as InternalSyncProps; // the test rows are erased at the store boundary
  const store = createDataGridStore(init);
  getInternalActions(store)._armWrites();
  store.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]);
  return store;
}

it("deletes one of 100k rows sorted by distinct texts in a fraction of the first sort", () => {
  vi.stubEnv("NODE_ENV", "production"); // the dev check rebuilds kept keys on purpose
  const data = Array.from({ length: 100_000 }, (_, i): Row => ({ id: `r${i}`, t: `item-${(i * 7919) % 100_003}` }));
  const store = sortedStore(data);
  const deleteOne = () => store.getState().actions.deleteRowsAt([50_000]);
  const { ratio, subjectMs, referenceMs } = fastestRatio(deleteOne, () => sortedStore(data.slice()));
  // Runs measured 0.11 and 0.12; a delete that ranks every row again measured 0.75 and 0.81.
  expect(ratio, `delete ${subjectMs.toFixed(1)} ms, first sort ${referenceMs.toFixed(1)} ms`).toBeLessThan(0.35);
}, 60_000);
