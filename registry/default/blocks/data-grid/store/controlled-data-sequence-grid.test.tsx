import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { StrictMode, startTransition, useLayoutEffect, useState } from "react";
import { DataGrid } from "../data-grid";
import type { DataGridPlugin } from "../types";
import { useDataGridStoreApi } from ".";
import type { DataGridStoreState } from "./types";

type Row = { id: string; a: number; b: number; c: number };
type StoreApi = { getState: () => DataGridStoreState };
const columns = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
  { id: "c", header: "C", accessorKey: "c" },
] as const;
const ROWS = 300;
const makeRows = (): Row[] => Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, a: 0, b: 0, c: 0 }));
const frames = async (count = 3) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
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

type Probe = { store?: StoreApi; data?: readonly Row[]; onCommit?: (store: StoreApi) => void };

function mount(transition: boolean) {
  const probe: Probe = {};
  const plugin: DataGridPlugin = {
    name: "probe",
    Mount: function ProbeMount() {
      probe.store = useDataGridStoreApi() as unknown as StoreApi;
      return null;
    },
  };
  function App() {
    const [data, setData] = useState<readonly Row[]>(makeRows);
    probe.data = data;
    // The consumer re-renders on each data change, also when the React Compiler keeps the grid's children.
    useLayoutEffect(() => {
      if (probe.store) probe.onCommit?.(probe.store);
    });
    return (
      <DataGrid
        aria-label="Rows"
        data={data as Row[]}
        columns={columns}
        getRowId={(row) => row.id}
        plugins={[plugin]}
        onDataChange={(next) => (transition ? startTransition(() => setData(next)) : setData(next))}
      />
    );
  }
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  return probe;
}

const write = (store: StoreApi, rowId: string, columnId: "a" | "b" | "c", value: number) =>
  store.getState().actions.updateCells([{ rowId, columnId, value }], { source: "stream" });
const rowOf = (data: readonly unknown[] | undefined, id: string) => (data as Row[] | undefined)?.find((r) => r.id === id);

describe("controlled data in a full DataGrid under StrictMode", () => {
  for (const rowId of ["r0", `r${ROWS - 10}`]) {
    for (const transition of [false, true]) {
      it(`keeps patch 2 of row ${rowId} when write 2 lands after a commit and before the sync (transition=${transition})`, async () => {
        const probe = mount(transition);
        await vi.waitFor(() => expect(probe.store && host.querySelectorAll('[role="row"]').length > 1).toBeTruthy());
        await frames();
        const rendered = host.querySelectorAll('[role="row"]').length;
        expect(rendered).toBeGreaterThan(1);
        expect(rendered).toBeLessThan(ROWS / 2);
        let step = 1;
        probe.onCommit = (store) => {
          if (step === 1 && rowOf(probe.data, rowId)?.a === 1) { step = 2; queueMicrotask(() => write(store, rowId, "b", 2)); }
          else if (step === 2 && rowOf(probe.data, rowId)?.b === 2) { step = 3; queueMicrotask(() => write(store, rowId, "c", 3)); }
        };
        write(probe.store!, rowId, "a", 1);
        await vi.waitFor(() => expect(step).toBe(3));
        await frames(6);
        expect({ step, consumer: rowOf(probe.data, rowId), grid: rowOf(probe.store!.getState().data, rowId) }).toMatchObject({
          step: 3,
          consumer: { a: 1, b: 2, c: 3 },
          grid: { a: 1, b: 2, c: 3 },
        });
      });
    }
  }
});
