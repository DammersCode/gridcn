import { server, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns, type FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { DataGridHeaderFilter } from "./data-grid-toolbar";
import "@/app/global.css";

type Row = { id: string; city: string; age: number; status: string };

const ROWS = 100_000;
const RUNS = 5;

const columns = defineColumns<Row>()([
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 160 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100 },
  { id: "status", header: "Status", accessorKey: "status", type: "text", width: 100 },
] as const);

const filters: FilterSpec[] = [
  { columnId: "age", operator: "gte", value: "10" },
  { columnId: "status", operator: "notEquals", value: "closed" },
];

const makeRows = (cardinality: number): Row[] =>
  Array.from({ length: ROWS }, (_, i) => ({ id: "r" + i, city: "City " + ((i * 7919) % cardinality), age: i % 100, status: i % 5 === 0 ? "closed" : "open" }));

/** Ms of one plain distinct count, timed over enough passes to last 20 ms: WebKit and Firefox clock whole ms. */
function plainDistinctMs(rows: Row[]): number {
  const pass = () => {
    const counts = new Map<string, number>();
    for (const row of rows) if (row.age >= 10 && row.status !== "closed") counts.set(row.city, (counts.get(row.city) ?? 0) + 1);
    return counts.size;
  };
  const passes = (count: number) => () => {
    for (let i = 0; i < count; i++) pass();
  };
  let count = 1;
  while (bestMs(passes(count), 1) < 20) count *= 2;
  return bestMs(passes(count)) / count;
}

const firstOption = () => document.querySelector(`${gridAttrSelector("headerFilterPopup")} [role="option"]`);

async function timeToFirstOption(): Promise<number> {
  const trigger = document.querySelector<HTMLElement>(`[data-column-id="city"] ${gridAttrSelector("headerFilterTrigger")}`)!;
  const start = performance.now();
  trigger.click();
  while (!firstOption()) await new Promise((r) => requestAnimationFrame(r));
  return performance.now() - start;
}

// 20 runs each, open at cardinality 10 / 10000: Chromium 26-30 / 63-66 ms, Firefox 40-60 / 77-89 ms, WebKit 46-64 / 94-143 ms.
describe("DataGridHeaderFilter open time", () => {
  it.for([
    [10, 150],
    [10_000, 400],
  ] as const)("opens to the first option over 100k rows and two other filters at cardinality %i within %i ms", { retry: 0 }, async ([cardinality, capMs], { annotate }) => {
    const rows = makeRows(cardinality);
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} defaultFilterState={filters}>
        <DataGridRoot className="h-75" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="city"]')).toBeTruthy());
    const times: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      times.push(await timeToFirstOption());
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("headerFilterPopup"))).toBeNull());
    }
    times.sort((a, b) => a - b);
    const median = times[RUNS >> 1]!;
    const reference = plainDistinctMs(rows);
    const summary = `median ${median.toFixed(1)} ms of runs ${times.map((t) => t.toFixed(1)).join(", ")}; reference ${reference.toFixed(1)}`;
    await annotate(summary);
    // CI runs the WebKit files next to each other: Linux medians span 56-154 ms at cardinality 10 and reach 483 ms at 10000, so no bound there tells a 2x regression from noise
    if (server.browser === "webkit") return;
    expect(median, summary).toBeLessThan(budget({ floor: capMs / 2, cap: capMs, k: 100, reference, ciFactor: 1 }));
  });
});
