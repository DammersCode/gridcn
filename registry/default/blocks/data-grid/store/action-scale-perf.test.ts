import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { DataGridStoreState, InternalSyncProps } from "./types";

type Row = { id: string; name: string; qty: number };
const columns = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];
/** Idle runs measured 0.6x to 2.5x; an O(n) pass per action measures 20x or more. */
const MAX_RATIO = 8;
const STEPS = 40;

function mount(count: number) {
  const data: Row[] = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${(i * 7919) % count}`, qty: (i * 37) % 101 }));
  const props = {
    defaultData: data,
    columns,
    getRowId: (r: unknown) => (r as Row).id,
    sortState: [{ columnId: "qty", direction: "desc" }],
    filterState: [{ columnId: "qty", operator: "gt", value: "10" }],
  } as unknown as InternalSyncProps; // a test seed of the internal props
  const store = createDataGridStore(props);
  getInternalActions(store)._syncConfig(props);
  getInternalActions(store)._syncProps(props);
  getInternalActions(store)._armWrites();
  return store;
}

type Store = ReturnType<typeof mount>;
type Action = { run: (store: Store, step: number) => void; changed: (before: DataGridStoreState, after: DataGridStoreState) => boolean };

const ACTIONS: Record<string, Action> = {
  click: {
    run: (store, step) => store.getState().actions.selectCellAt({ row: (step * 13) % 500, col: step % 2 }),
    changed: (before, after) => after.activeCell !== before.activeCell,
  },
  arrow: {
    run: (store, step) => getInternalActions(store)._moveActiveCell({ dx: 0, dy: step % 2 ? -1 : 1 }),
    changed: (before, after) => after.activeCell !== before.activeCell,
  },
  "shift+arrow": {
    run: (store, step) => getInternalActions(store)._moveActiveCell({ dx: 0, dy: step % 4 < 2 ? 1 : -1 }, { extend: true }),
    changed: (before, after) => after.selection.current?.range !== before.selection.current?.range,
  },
};

/** The fastest of `rounds` runs of each function, run in turn so all see the same machine load. */
function fastest<K extends string>(fns: Record<K, () => void>, rounds = 15, warmup = 5): Record<K, number> {
  const names = Object.keys(fns) as K[];
  const best = Object.fromEntries(names.map((name) => [name, Number.POSITIVE_INFINITY])) as Record<K, number>;
  for (let round = 0; round < warmup + rounds; round++) {
    for (const name of names) {
      const start = performance.now();
      fns[name]();
      const ms = performance.now() - start;
      if (round >= warmup) best[name] = Math.min(best[name], ms);
    }
  }
  return best;
}

function batch(run: (store: Store, step: number) => void, store: Store): () => void {
  let round = 0;
  return () => {
    for (let step = 0; step < STEPS; step++) run(store, round * STEPS + step);
    round++;
  };
}

describe("store action cost does not grow with the row count", () => {
  let small: Store;
  let large: Store;
  beforeAll(() => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    small = mount(1_000);
    large = mount(100_000);
  });
  afterAll(() => vi.unstubAllGlobals());

  it.each(Object.keys(ACTIONS))(
    "%s at 100k rows costs about what it costs at 1k rows",
    (name) => {
      const { run, changed } = ACTIONS[name]!;
      for (const store of [small, large]) store.getState().actions.selectCellAt({ row: 0, col: 0 });
      const before = large.getState();
      const ms = fastest({ small: batch(run, small), large: batch(run, large) });
      expect(changed(before, large.getState()), `${name} changed nothing`).toBe(true);
      expect(ms.large / Math.max(ms.small, 0.02), `${name} 1k ${ms.small.toFixed(3)} ms, 100k ${ms.large.toFixed(3)} ms per ${STEPS} steps`).toBeLessThan(MAX_RATIO);
    },
    30_000,
  );

  it("a cell edit at 100k rows costs one copy of the rows on top of its cost at 1k rows", () => {
    const edit = (store: Store, step: number) => {
      const { actions } = store.getState();
      actions.startEditingAt({ row: (step * 13) % 500, col: 0 });
      actions.commitCellEdit(`e${step}`);
    };
    const before = large.getState().data;
    let sink = 0;
    // An uncontrolled commit copies the rows array once, by design.
    const copies = () => {
      for (let step = 0; step < STEPS; step++) sink ^= large.getState().data.slice().length;
    };
    const ms = fastest({ small: batch(edit, small), large: batch(edit, large), copies });
    expect(large.getState().data, "edit changed nothing").not.toBe(before);
    expect(sink).not.toBeNaN();
    // Idle runs measured about 1.2x; one scan of every row id per edit measured 4x, an id map 70x.
    expect(ms.large / (ms.small + ms.copies), `edit 1k ${ms.small.toFixed(3)} ms, 100k ${ms.large.toFixed(3)} ms, copies ${ms.copies.toFixed(3)} ms`).toBeLessThan(3);
  }, 30_000);
});
