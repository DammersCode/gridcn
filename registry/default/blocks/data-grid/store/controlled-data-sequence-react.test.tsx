import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { StrictMode, startTransition, useDeferredValue, useLayoutEffect, useState, type ReactNode } from "react";
import { DataGridProvider, useDataGridRow, useDataGridStore, useDataGridStoreApi, useDataGridStoreProps } from "../store";
import type { DataChange } from "../types";
import type { DataGridStoreState } from "./types";

type Row = { id: string; a: number; b: number; c: number };
type Rows = readonly Row[];
const columns = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
  { id: "c", header: "C", accessorKey: "c" },
] as const;
const makeRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, a: 0, b: 0, c: 0 }));
const getRowId = (r: Row) => r.id;
let activity = 0;
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
/** Resolves once no render or commit has happened for six animation frames. */
async function settle(): Promise<void> {
  let quiet = 0;
  let seen = activity;
  while (quiet < 6) {
    await frame();
    if (activity === seen) quiet += 1;
    else [quiet, seen] = [0, activity];
  }
}
const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let saved: boolean | undefined;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  saved = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  actEnv.IS_REACT_ACT_ENVIRONMENT = saved;
});

type StoreApi = { getState: () => DataGridStoreState };
type SetRows = (update: (current: Rows) => Rows) => void;
type Probe = {
  store?: StoreApi;
  data?: Rows;
  shown?: Rows;
  setSearch?: (text: string) => void;
  onRender?: (shown: Rows) => void;
  onCommit?: (shown: Rows, store: StoreApi) => void;
};
type Opts = {
  transition?: boolean;
  deferred?: boolean;
  accept?: (next: Rows) => boolean;
  /** Replaces the default `setData(next)`. */
  receive?: (next: Rows, change: DataChange<Row>, set: SetRows) => void;
  slow?: number;
  renderCostMs?: number;
  subscribeRow?: number;
};

function Capture({ probe, shown, renderCostMs = 0 }: { probe: Probe; shown: Rows; renderCostMs?: number | undefined }): ReactNode {
  const store = useDataGridStoreApi() as unknown as StoreApi;
  probe.store = store;
  // Runs inside a render, so a queued microtask lands at the first yield of a time-sliced render.
  activity += 1;
  probe.onRender?.(shown);
  if (renderCostMs > 0) busy(renderCostMs);
  useLayoutEffect(() => {
    activity += 1;
    probe.onCommit?.(shown, store);
  });
  return null;
}
function RowSubscriber({ row }: { row: number }): null {
  // row is fixed per mount, so the hook order is stable.
  activity += 1;
  if (row >= 0) useDataGridRow(row);
  else useDataGridStore(() => 1);
  return null;
}
function Slow(): null {
  activity += 1;
  busy(6);
  return null;
}

function App({ probe, initial, opts }: { probe: Probe; initial: Row[]; opts: Opts }) {
  const [data, setData] = useState<Rows>(initial);
  const [search, setSearch] = useState("");
  const deferredData = useDeferredValue(data);
  const shown = opts.deferred ? deferredData : data;
  probe.data = data;
  probe.shown = shown;
  probe.setSearch = setSearch;
  const set: SetRows = (update) => (opts.transition ? startTransition(() => setData(update)) : setData(update));
  const onDataChange = (next: Rows, change: DataChange<Row>) => {
    if (opts.accept && !opts.accept(next)) return;
    if (opts.receive) opts.receive(next, change, set);
    else set(() => next);
  };
  return (
    <DataGridProvider data={shown as Row[]} onDataChange={onDataChange} columns={columns} getRowId={getRowId} searchText={search} onSearchTextChange={setSearch}>
      <Capture probe={probe} shown={shown} renderCostMs={opts.renderCostMs} />
      {opts.subscribeRow !== undefined && <RowSubscriber row={opts.subscribeRow} />}
      {Array.from({ length: opts.slow ?? 0 }, (_, i) => <Slow key={i} />)}
    </DataGridProvider>
  );
}

const write = (store: StoreApi, rowId: string, columnId: "a" | "b" | "c", value: number) =>
  store.getState().actions.updateCells([{ rowId, columnId, value }], { source: "stream" });
const rowOf = (data: readonly unknown[] | undefined, id: string) => (data as Row[] | undefined)?.find((r) => r.id === id);
const r0 = (probe: Probe) => ({ consumer: rowOf(probe.data, "r0"), grid: rowOf(probe.store!.getState().data, "r0") });

async function mount(opts: Opts, n = 2, wrap: (node: ReactNode) => ReactNode = (node) => node) {
  const probe: Probe = {};
  root.render(wrap(<App probe={probe} initial={makeRows(n)} opts={opts} />));
  await settle();
  return probe;
}

/** Write 2 lands after the commit of write 1 and before any later sync; write 3 after the commit of write 2. */
async function microtaskSequence(probe: Probe) {
  let step = 1;
  probe.onCommit = (shown, store) => {
    if (step === 1 && rowOf(shown, "r0")?.a === 1) { step = 2; queueMicrotask(() => write(store, "r0", "b", 2)); }
    else if (step === 2 && rowOf(shown, "r0")?.b === 2) { step = 3; queueMicrotask(() => write(store, "r0", "c", 3)); }
  };
  write(probe.store!, "r0", "a", 1);
  await settle();
  return { step, ...r0(probe) };
}
const allThree = { step: 3, consumer: { a: 1, b: 2, c: 3 }, grid: { a: 1, b: 2, c: 3 } };

describe("controlled data: writes between a render and its sync keep every patch", () => {
  for (const transition of [false, true]) {
    it(`a write from a child layout effect keeps patch 2 (transition=${transition})`, async () => {
      const probe = await mount({ transition });
      let step = 1;
      probe.onCommit = (shown, store) => {
        if (step === 1 && rowOf(shown, "r0")?.a === 1) { step = 2; write(store, "r0", "b", 2); }
        else if (step === 2 && rowOf(shown, "r0")?.b === 2) { step = 3; write(store, "r0", "c", 3); }
      };
      write(probe.store!, "r0", "a", 1);
      await settle();
      expect({ step, ...r0(probe) }).toMatchObject(allThree);
    });

    it(`a write in a microtask after the commit keeps patch 2 (transition=${transition})`, async () => {
      expect(await microtaskSequence(await mount({ transition }))).toMatchObject(allThree);
    });

    it(`a timer stream with a slow consumer render keeps every patch (transition=${transition})`, async () => {
      const n = 40;
      const probe = await mount({ transition, renderCostMs: 8 }, n);
      await new Promise<void>((resolve) => {
        let i = 0;
        const tick = () => {
          write(probe.store!, `r${i}`, "a", i + 1);
          i += 1;
          if (i < n) setTimeout(tick, 2);
          else resolve();
        };
        tick();
      });
      const lost = () => (probe.data as Row[]).filter((r, i) => r.a !== i + 1).map((r) => r.id);
      await vi.waitFor(() => expect(lost()).toEqual([]), { timeout: 3000 });
      expect(lost()).toEqual([]);
    });
  }

  for (const [label, opts] of [
    ["transition", { transition: true, slow: 3 }],
    ["transition, a mounted component subscribes to the patched row", { transition: true, slow: 3, subscribeRow: 0 }],
    ["transition, a mounted component subscribes to another row only", { transition: true, slow: 3, subscribeRow: 1 }],
    ["transition, a mounted component subscribes to a constant", { transition: true, slow: 3, subscribeRow: -1 }],
    ["default lane", { slow: 3 }],
  ] as const) {
    it(`write 2 during the render of write 1 and write 3 after its commit keep patch 2: ${label}`, async () => {
      const probe = await mount(opts);
      let step = 1;
      probe.onRender = (shown) => {
        // At the first yield of a time-sliced render, or after the commit when the render cannot yield.
        if (step === 1 && rowOf(shown, "r0")?.a === 1) { step = 2; queueMicrotask(() => write(probe.store!, "r0", "b", 2)); }
      };
      probe.onCommit = (shown, store) => {
        if (step === 2 && rowOf(shown, "r0")?.a === 1) { step = 3; queueMicrotask(() => write(store, "r0", "c", 3)); }
      };
      write(probe.store!, "r0", "a", 1);
      await settle();
      expect({ step, ...r0(probe) }).toMatchObject(allThree);
    });
  }

  it("StrictMode: the microtask sequence keeps patch 2", async () => {
    expect(await microtaskSequence(await mount({}, 2, (node) => <StrictMode>{node}</StrictMode>))).toMatchObject(allThree);
  });

  it("useDataGridStoreProps: the microtask sequence keeps patch 2", async () => {
    const probe: Probe = {};
    function StorePropsApp() {
      const [data, setData] = useState<Rows>(() => makeRows(2));
      probe.data = data;
      const { store } = useDataGridStoreProps<Row>({ data: data as Row[], onDataChange: (next) => setData(next), columns, getRowId });
      return (
        <DataGridProvider store={store}>
          <Capture probe={probe} shown={data} />
        </DataGridProvider>
      );
    }
    root.render(<StorePropsApp />);
    await settle();
    expect(await microtaskSequence(probe)).toMatchObject(allThree);
  });

  it("useDeferredValue on data: the grid shows the deferred prop, and a write between the urgent and the deferred commit keeps every patch", async () => {
    const probe = await mount({ deferred: true });
    let urgentCommitSeen = false;
    let gridAtUrgentCommit: Row | undefined;
    probe.onCommit = (shown, store) => {
      // Urgent commit: state holds A1, the deferred prop is still A0.
      if (!urgentCommitSeen && rowOf(probe.data, "r0")?.a === 1 && rowOf(shown, "r0")?.a === 0) {
        urgentCommitSeen = true;
        gridAtUrgentCommit = rowOf(store.getState().data, "r0");
        queueMicrotask(() => write(store, "r0", "b", 2));
      }
    };
    write(probe.store!, "r0", "a", 1);
    await settle();
    expect({ urgentCommitSeen, gridAtUrgentCommit, ...r0(probe), shownIsProp: probe.store!.getState().data === probe.shown }).toMatchObject({
      urgentCommitSeen: true,
      gridAtUrgentCommit: { a: 1 },
      consumer: { a: 1, b: 2 },
      grid: { a: 1, b: 2 },
      shownIsProp: true,
    });
  });
});

describe("controlled data: a deterministic 40-write stream", () => {
  async function stream(opts: Opts, urgentAt?: number) {
    const n = 40;
    const probe = await mount(opts, n);
    let next = 1;
    let urgent = false;
    const fire = (shown: Rows) => {
      if (next >= n || rowOf(shown, `r${next - 1}`)?.a !== next) return;
      const i = next++;
      queueMicrotask(() => write(probe.store!, `r${i}`, "a", i + 1));
    };
    if (opts.transition) probe.onRender = fire;
    else probe.onCommit = fire;
    if (urgentAt !== undefined) {
      const onCommit = probe.onCommit;
      probe.onCommit = (shown, store) => {
        onCommit?.(shown, store);
        // An urgent render between two transition commits syncs the committed array again.
        if (!urgent && rowOf(shown, `r${urgentAt}`)?.a === urgentAt + 1) { urgent = true; queueMicrotask(() => probe.setSearch!("x")); }
      };
    }
    write(probe.store!, "r0", "a", 1);
    await vi.waitFor(() => expect(next).toBe(n), { timeout: 2000 });
    await settle();
    return { next, urgent, lost: (probe.data as Row[]).filter((r, i) => r.a !== i + 1).length, gridLost: (probe.store!.getState().data as Row[]).filter((r, i) => r.a !== i + 1).length };
  }

  for (const [label, opts] of [
    ["default lane, next write in a microtask after each commit", {}],
    ["transition, next write at the first yield of each render", { transition: true, slow: 2 }],
  ] as const) {
    it(`keeps every patch in 20 runs: ${label}`, async () => {
      const lostPerRun: number[] = [];
      for (let run = 0; run < 20; run++) {
        root.unmount();
        root = createRoot(host);
        const result = await stream(opts);
        expect(result.next).toBe(40);
        lostPerRun.push(result.lost);
      }
      expect(lostPerRun).toEqual(Array(20).fill(0));
    }, 60_000);
  }

  it("keeps every patch when an urgent render mid-burst syncs the array the store kept out", async () => {
    expect(await stream({ transition: true, slow: 2 }, 20)).toEqual({ next: 40, urgent: true, lost: 0, gridLost: 0 });
  }, 20_000);
});

describe("controlled data: arrays the app does not take", () => {
  for (const transition of [false, true]) {
    it(`a refused write 2 right after an accepted write 1 stays in the grid; the app keeps write 1 (transition=${transition})`, async () => {
      const probe = await mount({ transition, accept: (next) => next.every((r) => r.b >= 0) });
      write(probe.store!, "r0", "a", 1);
      write(probe.store!, "r0", "b", -1);
      await settle();
      expect(r0(probe)).toMatchObject({ consumer: { a: 1, b: 0 }, grid: { a: 1, b: -1 } });
    });

    it(`a refused write 2 right after an accepted write 1 stays through a re-render, and the next accepted write carries it to the app (transition=${transition})`, async () => {
      const refusesB = (change: DataChange<Row>) => change.ops.some((op) => op.type === "update" && op.cells?.some((cell) => cell.columnId === "b"));
      const probe = await mount({ transition, receive: (next, change, set) => (refusesB(change) ? undefined : set(() => next)) });
      write(probe.store!, "r0", "a", 1);
      write(probe.store!, "r0", "b", -1);
      await settle();
      probe.setSearch!("x");
      await settle();
      const afterRender = r0(probe);
      write(probe.store!, "r0", "c", 3);
      await settle();
      expect({ afterRender, ...r0(probe) }).toMatchObject({ afterRender: { consumer: { a: 1, b: 0 }, grid: { a: 1, b: -1 } }, consumer: { a: 1, b: -1, c: 3 }, grid: { a: 1, b: -1, c: 3 } });
    });

    it(`a refused write 2 during the render of write 1 stays in the grid (transition=${transition})`, async () => {
      const probe = await mount({ transition, slow: 3, accept: (next) => next.every((r) => r.b >= 0) });
      let fired = false;
      probe.onRender = (shown) => {
        if (!fired && rowOf(shown, "r0")?.a === 1) { fired = true; queueMicrotask(() => write(probe.store!, "r0", "b", -1)); }
      };
      write(probe.store!, "r0", "a", 1);
      await settle();
      expect({ fired, ...r0(probe) }).toMatchObject({ fired: true, consumer: { a: 1, b: 0 }, grid: { a: 1, b: -1 } });
    });

    it(`a new array from onDataChange refuses a write, as in 2.1 (transition=${transition})`, async () => {
      const probe = await mount({ transition, receive: (next, _change, set) => set((current) => (next.every((r) => r.b >= 0) ? next : [...current])) });
      write(probe.store!, "r0", "a", 1);
      write(probe.store!, "r0", "b", -1);
      await settle();
      expect(r0(probe)).toMatchObject({ consumer: { a: 1, b: 0 }, grid: { a: 1, b: 0 } });
    });
  }

  it("an urgent render before a transition commits syncs the adopted array again and reverts the pending write, as in 2.1", async () => {
    const probe = await mount({ transition: true });
    write(probe.store!, "r0", "a", 1);
    await settle();
    let gridAtUrgentCommit: Row | undefined;
    probe.onCommit = (shown, store) => {
      if (gridAtUrgentCommit === undefined && store.getState().searchText === "x") {
        gridAtUrgentCommit = rowOf(store.getState().data, "r0");
        queueMicrotask(() => write(store, "r0", "c", 3));
      }
    };
    write(probe.store!, "r0", "b", 2);
    probe.setSearch!("x");
    await settle();
    expect({ gridAtUrgentCommit, ...r0(probe) }).toMatchObject({ gridAtUrgentCommit: { a: 1, b: 0 }, consumer: { a: 1, b: 0, c: 3 }, grid: { a: 1, b: 0, c: 3 } });
  });

  for (const unrelatedRender of [false, true]) {
    it(`a single write the app does not take stays until a re-render reverts it, as in 2.1 (re-render=${unrelatedRender})`, async () => {
      const emitted: Rows[] = [];
      const probe = await mount({ receive: (next) => emitted.push(next) });
      write(probe.store!, "r0", "a", 1);
      await settle();
      if (unrelatedRender) {
        probe.setSearch!("x");
        await settle();
      }
      const gridAfterEffects = rowOf(probe.store!.getState().data, "r0");
      write(probe.store!, "r0", "b", 2);
      await settle();
      expect({ consumer: rowOf(probe.data, "r0"), gridAfterEffects, nextEmitted: rowOf(emitted[1], "r0") }).toEqual({
        consumer: { id: "r0", a: 0, b: 0, c: 0 },
        gridAfterEffects: { id: "r0", a: unrelatedRender ? 0 : 1, b: 0, c: 0 },
        nextEmitted: { id: "r0", a: unrelatedRender ? 0 : 1, b: 2, c: 0 },
      });
    });
  }
});
