import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { startTransition, useLayoutEffect, useState, type ReactNode } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type DataChange, type DataGridPlugin } from "@/registry/default/blocks/data-grid/data-grid";
import { groupIdOf, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { fakeServer, rowsOf, type Row } from "./group-fake-server.test-helper";
import { fakeTreeServer, treeRowsOf } from "./tree-fake-server.test-helper";
import type { ServerRowsRequest } from "./read-answer";
import { useDataGridServerRows } from "./use-data-grid-server-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

const flatColumns = defineColumns<Row>()([
  { id: "region", header: "Region", accessorKey: "region", type: "text" },
  { id: "city", header: "City", accessorKey: "city", type: "text" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
] as const);
const treeColumns = defineColumns<{ id: string; name: string; n: number }>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
] as const);
type StoreApi = { getState: () => DataGridStoreState };
type AnyRow = Record<string, unknown> & { id: string };
const frames = async (count = 3) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});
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

type Probe = {
  store?: StoreApi;
  shown?: readonly (AnyRow | undefined)[];
  emitted: (AnyRow | undefined)[][];
  saves: DataChange<AnyRow>[];
  history?: UseDataGridHistoryResult<AnyRow>;
  refresh?: () => void;
  setLocale?: (locale: string) => void;
  onCommit?: (shown: readonly (AnyRow | undefined)[], store: StoreApi) => void;
};

function Capture({ probe, shown }: { probe: Probe; shown: readonly (AnyRow | undefined)[] }): ReactNode {
  const store = useDataGridStoreApi() as unknown as StoreApi;
  probe.store = store;
  useLayoutEffect(() => probe.onCommit?.(shown, store));
  return null;
}

const rowOf = (data: readonly unknown[] | undefined, id: string) => (data as (AnyRow | undefined)[] | undefined)?.find((r) => r?.id === id);
const flatRow = (data: readonly unknown[] | undefined, id: string) => rowOf(data, id) as Row | undefined;

type Kind = "pages" | "scroll" | "grouped pages" | "grouped scroll" | "tree";
/** The row each burst writes, and the two columns it writes. */
const targetOf = (kind: Kind) => (kind === "tree" ? { rowId: "r1", a: "n", b: "name" } : { rowId: "A0", a: "qty", b: "city" });

async function mount(kind: Kind, { save = false } = {}) {
  // Each flat answer carries fresh row objects, as a real server does; `serverCity` is what the server holds for A0.
  const state = { serverCity: "A-c0" };
  const freshRows = () => rowsOf({ A: 4, B: 3 }).map((row) => (row.id === "A0" ? { ...row, city: state.serverCity } : row));
  const flat = fakeServer(rowsOf({ A: 4, B: 3 }), (request: ServerRowsRequest<never>) => (request.childKind ? undefined : { rows: freshRows().slice(request.start, request.end), totalRowCount: 7 }));
  const tree = fakeTreeServer(treeRowsOf(4));
  const grouped = kind.startsWith("grouped");
  const options =
    kind === "tree"
      ? { mode: "scroll", blockSize: 20, overscan: 0, loadDelayMs: 0, fetchRows: tree.fetchRows, getParentId: (row: { parent: string | null }) => row.parent, hasChildren: tree.hasChildren }
      : {
          ...(kind.endsWith("scroll") ? { mode: "scroll", blockSize: 20, overscan: 0, loadDelayMs: 0 } : null),
          fetchRows: flat.fetchRows,
          ...(grouped ? { defaultSpec: { groupBy: ["region"] } } : null),
        };
  const probe: Probe = { emitted: [], saves: [] };
  function Harness() {
    const [locale, setLocale] = useState("en-US");
    probe.setLocale = setLocale;
    const hook = useDataGridServerRows<AnyRow>({ ...options, ...(save ? { onSave: (change: DataChange<AnyRow>) => void probe.saves.push(change), refreshAfterSave: false } : null), onDataChange: (next: readonly AnyRow[]) => void probe.emitted.push(next as AnyRow[]) } as never) as unknown as {
      gridProps: { data: (AnyRow | undefined)[]; getRowId: (row: unknown, index: number) => string; plugins: DataGridPlugin[]; onRenderedRowsChange?: (range: { start: number; end: number }) => void } & Record<string, unknown>;
      refresh: () => void;
    };
    const history = useDataGridHistory<AnyRow>();
    probe.history = history;
    probe.shown = hook.gridProps.data;
    probe.refresh = hook.refresh;
    return (
      <DataGridProvider {...hook.gridProps} tree={treeData} plugins={[...hook.gridProps.plugins, history.plugin]} columns={(kind === "tree" ? treeColumns : flatColumns) as never} locale={locale}>
        <DataGridRoot aria-label="Sales">
          <DataGridHeader />
          <DataGridBody />
          <Capture probe={probe} shown={hook.gridProps.data} />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  root.render(<Harness />);
  const { rowId } = targetOf(kind);
  const ready = () => rowOf(probe.store?.getState().data, rowId) !== undefined;
  await vi.waitFor(() => expect(grouped ? (probe.store?.getState().groupLayout?.rows.length ?? 0) > 0 : ready()).toBe(true));
  if (grouped) probe.store!.getState().actions.setExpanded({ mode: "collapsed", ids: [groupIdOf([{ columnId: "region", key: "A" }])] });
  await vi.waitFor(() => expect(ready()).toBe(true));
  await frames();
  return { probe, state };
}

type Source = "edit" | "stream";
type Timing = "microtask" | "layout";

function writer(probe: Probe, rowId: string, source: Source, transition: boolean, timing: Timing) {
  const applied: number[] = [];
  const write = (columnId: string, value: unknown) => {
    const run = () => void applied.push(probe.store!.getState().actions.updateCells([{ rowId, columnId, value }], { source }).applied);
    const scheduled = () => (transition ? startTransition(run) : run());
    if (timing === "microtask") queueMicrotask(scheduled);
    else scheduled();
  };
  return { applied, write };
}
const outcome = (probe: Probe, rowId: string, step: number, applied: number[]) => ({
  step,
  applied,
  hook: rowOf(probe.shown, rowId),
  grid: rowOf(probe.store!.getState().data, rowId),
  emitted: rowOf(probe.emitted.at(-1), rowId),
});
// The default lane with a microtask write is left out: the sync runs before that write, so no window opens.
const windows = [[false, "layout"], [true, "microtask"], [true, "layout"]] as const;
const label = (transition: boolean, timing: Timing) => `next write in a ${timing === "layout" ? "layout effect" : "microtask after the commit"} (transition=${transition})`;

/** Write 2 lands after the commit of write 1 and before its sync; write 3, on the column of write 1, lands after the commit of write 2. */
async function threeWrites(kind: Kind, source: Source, transition: boolean, timing: Timing, urgent = false) {
  const { probe } = await mount(kind);
  const { rowId, a, b } = targetOf(kind);
  const { applied, write } = writer(probe, rowId, source, transition, timing);
  let step = 1;
  probe.onCommit = (shown) => {
    if (step === 1 && rowOf(shown, rowId)?.[a] === 5) {
      step = 2;
      write(b, "X");
      // An urgent render between two transition commits syncs the committed rows again.
      if (urgent) queueMicrotask(() => probe.setLocale!("en-GB"));
    } else if (step === 2 && rowOf(shown, rowId)?.[b] === "X") {
      step = 3;
      write(a, 6);
    }
  };
  write(a, 5);
  await vi.waitFor(() => expect(step).toBe(3));
  await frames(6);
  const all = { [a]: 6, [b]: "X" };
  return { result: outcome(probe, rowId, step, applied), expected: { step: 3, applied: [1, 1, 1], hook: all, grid: all, emitted: all } };
}

describe("useDataGridServerRows: a write between a render of the hook rows and its sync keeps every change", () => {
  for (const kind of ["pages", "scroll", "grouped pages", "grouped scroll", "tree"] as const) {
    for (const source of ["edit", "stream"] as const) {
      for (const [transition, timing] of windows) {
        it(`${kind}, ${source} writes, ${label(transition, timing)}`, async () => {
          const { result, expected } = await threeWrites(kind, source, transition, timing);
          expect(result).toMatchObject(expected);
        });
      }
      it(`${kind}, ${source} writes, an urgent render between two transition commits`, async () => {
        const { result, expected } = await threeWrites(kind, source, true, "microtask", true);
        expect(result).toMatchObject(expected);
      });
    }
  }

  it("scroll mode: a block that lands after a write leaves the array the grid emitted as it was", async () => {
    const { probe } = await mount("scroll");
    probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "qty", value: 5 }], { source: "edit" });
    await frames();
    const own = probe.store!.getState().data;
    const before = JSON.stringify(own);
    probe.refresh!();
    await vi.waitFor(() => expect(probe.store!.getState().data).not.toBe(own));
    await frames();
    expect({ sameArrayAfterWrite: own === probe.emitted.at(-1), content: JSON.stringify(own), landed: probe.store!.getState().data !== own }).toEqual({ sameArrayAfterWrite: true, content: before, landed: true });
  });
});

type Gesture = "edit" | "stream" | "paste" | "fill" | "clear" | "undo" | "redo";
/** Write 2 of the landed-page window: the city that it writes, and the setup it needs before the refresh. */
const gestures: Record<Gesture, { city: string; first?: Source; before?: (probe: Probe, state: { serverCity: string }) => Promise<void>; run: (probe: Probe) => void }> = {
  edit: { city: "X", run: (probe) => void probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "city", value: "X" }], { source: "edit" }) },
  stream: { city: "X", run: (probe) => void probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "city", value: "X" }], { source: "stream" }) },
  // The paste gesture writes through applyCellUpdates; A0 is view row 0.
  paste: { city: "X", run: (probe) => probe.store!.getState().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "city", value: "X" }], { source: "paste" }) },
  // The fill gesture writes through applyCellUpdates; A0 is view row 0.
  fill: { city: "X", run: (probe) => probe.store!.getState().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "city", value: "X" }], { source: "fill" }) },
  // A clear writes the empty value through the same path as a paste.
  clear: { city: "", run: (probe) => probe.store!.getState().actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "city", value: "" }], { source: "delete" }) },
  // Write 1 is a push here, so the history entry that undo and redo take is the city edit before the refresh.
  undo: {
    city: "A-c0",
    first: "stream",
    before: async (probe, state) => {
      probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "city", value: "C" }], { source: "edit" });
      state.serverCity = "C";
      await frames();
    },
    run: (probe) => probe.history!.undo(),
  },
  redo: {
    city: "C",
    first: "stream",
    before: async (probe) => {
      probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "city", value: "C" }], { source: "edit" });
      await frames();
      probe.history!.undo();
      await frames();
    },
    run: (probe) => probe.history!.redo(),
  },
};

// A landed page is not an array the grid emitted, so the grid takes it back and builds write 2 on a row without write 1.
// The hook writes only the cells of write 2 onto its newer row, so the rows keep write 1; the `next` of write 2 lacks it.
describe("useDataGridServerRows: a write between a landed page and its sync survives the next write on its row", () => {
  for (const mode of ["pages", "scroll"] as const) {
    for (const gesture of Object.keys(gestures) as Gesture[]) {
      for (const [transition, timing] of windows.slice(0, 2)) {
        it(`${mode} mode, ${gesture} as write 2, ${label(transition, timing)}; known limit: the next of write 2 lacks write 1`, async () => {
          const { probe, state } = await mount(mode);
          const { city, first = "edit", before, run } = gestures[gesture];
          await before?.(probe, state);
          const { write } = writer(probe, "A0", first, transition, timing);
          const landedA0 = flatRow(probe.shown, "A0");
          let step = 0;
          let gridLacksWrite1 = false;
          probe.onCommit = (shown, store) => {
            if (step === 0 && flatRow(shown, "A0") !== landedA0 && flatRow(shown, "A0")?.qty === 1) {
              step = 1;
              write("qty", 5);
            } else if (step === 1 && flatRow(shown, "A0")?.qty === 5) {
              step = 2;
              gridLacksWrite1 = flatRow(store.getState().data, "A0")?.qty !== 5;
              const second = () => (transition ? startTransition(() => run(probe)) : run(probe));
              if (timing === "layout") second();
              else queueMicrotask(second);
            }
          };
          probe.refresh!();
          await vi.waitFor(() => expect(step).toBe(2));
          await frames(6);
          const [hook, grid, emitted] = [probe.shown, probe.store!.getState().data, probe.emitted.at(-1)].map((data) => flatRow(data, "A0"));
          expect({ step, gridLacksWrite1, hook: [hook?.city, hook?.qty], grid: [grid?.city, grid?.qty], emitted: [emitted?.city, emitted?.qty] }).toEqual({ step: 2, gridLacksWrite1: true, hook: [city, 5], grid: [city, 5], emitted: [city, 1] });
        });
      }
    }
  }
});

describe("useDataGridServerRows: known limit, the save of write 2 in the landed-page window", () => {
  for (const mode of ["pages", "scroll"] as const) {
    it(`${mode} mode: op.row lacks write 1, and op.cells names only the cell of write 2`, async () => {
      const { probe } = await mount(mode, { save: true });
      const landedA0 = flatRow(probe.shown, "A0");
      let step = 0;
      probe.onCommit = (shown) => {
        const a0 = flatRow(shown, "A0");
        if (step === 0 && a0 !== landedA0 && a0?.qty === 1) {
          step = 1;
          probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "qty", value: 5 }], { source: "edit" });
        } else if (step === 1 && a0?.qty === 5) {
          step = 2;
          probe.store!.getState().actions.updateCells([{ rowId: "A0", columnId: "city", value: "X" }], { source: "edit" });
        }
      };
      probe.refresh!();
      await vi.waitFor(() => expect(step).toBe(2));
      await frames(6);
      const update = probe.saves.at(-1)?.ops[0] as Extract<DataChange<Row>["ops"][number], { type: "update" }> | undefined;
      expect({ step, saves: probe.saves.length, row: [update?.row.city, update?.row.qty], cells: update?.cells?.map((cell) => [cell.columnId, cell.value]) }).toEqual({ step: 2, saves: 2, row: ["X", 1], cells: [["city", "X"]] });
    });
  }
});
