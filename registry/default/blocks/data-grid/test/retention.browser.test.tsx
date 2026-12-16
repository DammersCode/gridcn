import { cdp } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { render } from "vitest-browser-react";
import type { StoreApi } from "zustand/vanilla";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot } from "../data-grid";
import type { DataGridStoreState } from "../data-grid-sdk";
import { columns, makeRows, type Row } from "./perf-probe.test-helper";
import { StoreProbe } from "./store-probe.test-helper";
import "@/app/global.css";
import { hasCdp } from "./engine.test-helper";

const ROUNDS = 10;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

async function collectGarbage(): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await frame();
    await cdp().send("HeapProfiler.collectGarbage");
  }
}

type Held = { store: WeakRef<object>; data: WeakRef<object>; grid: WeakRef<object> };

/** Mounts 100k rows, scrolls, edits a cell, and unmounts; only weak references leave this scope. */
async function mountScrollEditUnmount(): Promise<Held> {
  const probe: { api: StoreApi<DataGridStoreState> | null } = { api: null };
  const data = makeRows(100_000);
  const screen = await render(
    <div style={{ height: 600, width: 1200 }}>
      <DataGridProvider defaultData={data} columns={columns} getRowId={(r: Row) => r.id}>
        <StoreProbe onReady={(api) => (probe.api = api)} />
        <DataGridRoot className="h-150 w-300">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>,
  );
  // Polls the DOM: a locator keeps its last matched element alive.
  const grid = await vi.waitFor(() => document.querySelector<HTMLElement>('[role="grid"]') ?? Promise.reject(new Error("no grid")));
  grid.scrollTop = 200_000;
  grid.dispatchEvent(new Event("scroll"));
  await frame();
  const api = probe.api;
  if (!api) throw new Error("store api never published");
  api.getState().actions.startEditingAt({ row: 5000, col: 1 });
  await frame();
  api.getState().actions.commitEditing("edited");
  await frame();
  expect(api.getState().data).not.toBe(data);
  const held = { store: new WeakRef(api), data: new WeakRef(data), grid: new WeakRef(grid) };
  await screen.unmount();
  return held;
}

/** A commit with passive effects: React holds the last root with pending passive effects until the next one. */
function Settle() {
  const [settled, setSettled] = useState(false);
  useEffect(() => setSettled(true), []);
  return <p>{String(settled)}</p>;
}

// forced gc goes through CDP, which only Chromium has
describe.skipIf(!hasCdp)("retained memory after unmount", () => {
  it("keeps no store, rows, or grid element of 10 unmounted 100k-row grids", { timeout: 120_000 }, async () => {
    const held: Held[] = [];
    for (let round = 0; round < ROUNDS; round++) held.push(await mountScrollEditUnmount());
    const settle = await render(<Settle />);
    await frame();
    await settle.unmount();
    // Controls: a dropped object goes, and a held one stays, so the forced collection is real.
    const kept = { rows: makeRows(1000) };
    const dropped = new WeakRef({ rows: makeRows(1000) });
    const keptRef = new WeakRef(kept);
    await collectGarbage();
    expect(dropped.deref(), "the forced collection freed nothing").toBeUndefined();
    expect(keptRef.deref()).toBe(kept);
    const alive = held.flatMap((refs, round) => Object.entries(refs).flatMap(([name, ref]) => (ref.deref() === undefined ? [] : [`round ${round} ${name}`])));
    expect(alive).toEqual([]);
  });
});
