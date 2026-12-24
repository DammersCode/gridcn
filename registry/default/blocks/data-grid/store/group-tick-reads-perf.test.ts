import { afterEach, expect, it, vi } from "vitest";
import { fastestRatio } from "../test/perf-budget.test-helper";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

afterEach(() => vi.unstubAllEnvs());

const ROW_COUNT = 100_000;
type Row = { id: string; city: string; team: string; qty: number };

const columns = [
  { id: "city", header: "City", accessorKey: "city", type: "text" },
  { id: "team", header: "Team", accessorKey: "team", type: "text" },
  ...(["sum", "avg", "max"] as const).map((aggregate) => ({ id: aggregate === "sum" ? "qty" : aggregate, header: aggregate, accessorKey: "qty", type: "number", aggregate })),
];

it("keeps a tick that touches every group of 100k rows well under one grouped build", () => {
  vi.stubEnv("NODE_ENV", "production");
  const data = Array.from({ length: ROW_COUNT }, (_, i): Row => ({ id: `r${i}`, city: `c${i % 8}`, team: `t${i % 5}`, qty: i % 100 }));
  const make = () => createDataGridStore({ defaultData: data, columns, getRowId: (row: Row) => row.id, defaultGroupBy: ["city", "team"] } as unknown as InternalSyncProps); // the test rows are erased at the store boundary
  const store = make();
  let turn = 0;
  const tick = () => {
    turn++;
    store.getState().actions.updateCells(Array.from({ length: 100 }, (_, i) => ({ rowId: `r${(i * 997 + turn) % ROW_COUNT}`, columnId: "qty", value: turn + i })), { source: "stream" });
  };
  tick();
  tick();
  const { ratio, subjectMs, referenceMs } = fastestRatio(tick, make, { warmup: 4, rounds: 9 });
  // Runs measured 0.19 and 0.20; a tick that reads every row of its groups measured 1.03.
  expect(ratio, `tick ${subjectMs.toFixed(2)} ms, build ${referenceMs.toFixed(2)} ms`).toBeLessThan(0.5);
}, 60_000);
