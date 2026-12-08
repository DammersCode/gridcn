import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { DataGridProvider, useDataGridStoreApi, type DataGridStoreState, type DataGridSyncProps } from ".";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { viewIndex, viewIndexes } from "@/registry/default/blocks/data-grid/types";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

const rows = (ids = ["a", "b", "c", "d", "e"]): Row[] => ids.map((id) => ({ id, name: id.toUpperCase() }));

type Gate = (payload: { rowIds: readonly string[]; hiddenCount: number }, ctx: { signal: AbortSignal }) => boolean | void | Promise<boolean | void>;

function mount(onBeforeDeleteRows: Gate | undefined, props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridStoreApi();
    return null;
  }
  const tree = (next: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={rows()} onBeforeDeleteRows={onBeforeDeleteRows} {...next}>
      <Probe />
    </DataGridProvider>
  );
  const view = render(tree(props));
  const state = () => api!.getState();
  return {
    state,
    store: () => api!,
    rerender: (next: Partial<DataGridSyncProps<Row>>) => view.rerender(tree(next)),
    dataIds: () => state().data.map((r) => (r as Row).id),
  };
}

function deferred() {
  let resolve!: (value: boolean) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<boolean>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => act(async () => {});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("onBeforeDeleteRows", () => {
  it("proceeds on any answer but false: undefined deletes at once, a promise of undefined after it settles", async () => {
    const sync = mount(() => undefined);
    act(() => sync.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(sync.dataIds()).toEqual(["b", "c", "d", "e"]);
    const later = mount(() => Promise.resolve(undefined));
    act(() => later.state().actions.deleteRowsAt(viewIndexes([0])));
    await flush();
    expect(later.dataIds()).toEqual(["b", "c", "d", "e"]);
    const no = mount(() => Promise.resolve(false));
    act(() => no.state().actions.deleteRowsAt(viewIndexes([0])));
    await flush();
    expect(no.dataIds()).toHaveLength(5);
  });

  it("without the prop a delete runs at once", () => {
    const m = mount(undefined);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(m.dataIds()).toEqual(["b", "c", "d", "e"]);
  });

  it("without the prop a delete that matches no row reports nothing-to-do", () => {
    const m = mount(undefined);
    const skipped = vi.fn();
    m.rerender({ onRowActionSkipped: skipped });
    const nothing = { ok: false, reason: "nothing-to-do" };
    expect(m.state().actions.deleteRows(["missing"])).toEqual(nothing);
    expect(m.state().actions.deleteRows([])).toEqual(nothing);
    expect(skipped).toHaveBeenCalledTimes(2);
    expect(m.dataIds()).toHaveLength(5);
  });

  it("gets the row ids that go and the hidden count, and a true result deletes synchronously", () => {
    const gate = vi.fn<Gate>(() => true);
    const m = mount(gate, { checkedRowsLifetime: "across-filters" });
    act(() => [0, 1, 3].forEach((r) => m.state().actions.setRowCheckedAt(viewIndex(r), true)));
    act(() => m.state().actions.setFilterState([{ filterId: "f", columnId: "name", operator: "equals", value: "D" }] as never));
    act(() => m.state().actions.deleteRowsAt(viewIndexes(m.state().selection.rows.toArray())));
    expect(gate).toHaveBeenCalledWith({ rowIds: ["d"], hiddenCount: 2 }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(m.dataIds()).toEqual(["a", "b", "c", "e"]);
  });

  it("false cancels the delete", () => {
    const m = mount(() => false);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(m.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("covers the keyboard action, the context-menu entry, and deleteRows", () => {
    const gate = vi.fn<Gate>(() => false);
    const m = mount(gate);
    act(() => m.state().actions.selectCellAt({ col: 0, row: 1 }));
    act(() =>
      dispatchGridAction({
        action: "deleteRows",
        actions: m.state().actions,
        storeApi: m.store(),
        scrollRef: { current: null },
        scrollCellIntoView: () => {},
        preventDefault: () => {},
      }),
    );
    act(() => m.state().actions.deleteRows(["c"]));
    expect(gate.mock.calls.map(([ctx]) => ctx.rowIds)).toEqual([["b"], ["c"]]);
    expect(m.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("an async true deletes after the promise settles; an async false cancels", async () => {
    const yes = deferred();
    const onDataChange = vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();
    const m = mount(() => yes.promise, { onDataChange });
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(m.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
    yes.resolve(true);
    await flush();
    expect(m.dataIds()).toEqual(["b", "c", "d", "e"]);
    expect(onDataChange).toHaveBeenCalledTimes(1);

    const no = deferred();
    m.rerender({ onBeforeDeleteRows: () => no.promise });
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    no.resolve(false);
    await flush();
    expect(m.dataIds()).toEqual(["b", "c", "d", "e"]);
  });

  it("a second delete supersedes the pending one", async () => {
    const pending = deferred();
    const gate = vi.fn<Gate>(() => pending.promise);
    const m = mount(gate);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    act(() => m.state().actions.deleteRowsAt(viewIndexes([1])));
    expect(gate).toHaveBeenCalledTimes(2);
    pending.resolve(true);
    await flush();
    expect(m.dataIds()).toEqual(["a", "c", "d", "e"]);
  });

  it("drops the result when readOnly turned on while the promise was pending", async () => {
    const pending = deferred();
    const gate = () => pending.promise;
    const m = mount(gate);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    m.rerender({ readOnly: true });
    pending.resolve(true);
    await flush();
    expect(m.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("drops the result when the row set changed while the promise was pending", async () => {
    const pending = deferred();
    const m = mount(() => pending.promise, { createRow: () => ({ id: "z", name: "Z" }) });
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    act(() => m.state().actions.insertRowsAt(0, 1, "above"));
    pending.resolve(true);
    await flush();
    expect(m.dataIds()).toEqual(["z", "a", "b", "c", "d", "e"]);
  });

  it("drops the result when the checked rows changed while the promise was pending", async () => {
    const pending = deferred();
    const m = mount(() => pending.promise, { checkedRowsLifetime: "until-cleared" });
    act(() => m.state().actions.setRowCheckedAt(viewIndex(0), true));
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    act(() => m.state().actions.setRowCheckedAt(viewIndex(1), true));
    pending.resolve(true);
    await flush();
    expect(m.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("treats a throw and a rejection as cancel and reports each to reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const throwing = mount(() => {
      throw new Error("boom");
    });
    act(() => throwing.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(throwing.dataIds()).toEqual(["a", "b", "c", "d", "e"]);

    const bad = deferred();
    const rejecting = mount(() => bad.promise);
    act(() => rejecting.state().actions.deleteRowsAt(viewIndexes([0])));
    bad.reject(new Error("nope"));
    await flush();
    expect(rejecting.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
    expect(reportError.mock.calls.map(([error]) => String(error))).toEqual(["Error: boom", "Error: nope"]);
    act(() => rejecting.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(rejecting.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("cancels the delete when the gate throws or rejects a value without a string form", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const throwing = mount(() => {
      throw Object.create(null);
    });
    expect(() => act(() => throwing.state().actions.deleteRows(["a"]))).not.toThrow();
    expect(throwing.dataIds()).toEqual(["a", "b", "c", "d", "e"]);

    const rejecting = mount(() => Promise.reject(Object.create(null)));
    act(() => rejecting.state().actions.deleteRows(["a"]));
    await flush();
    expect(rejecting.dataIds()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("returns the skip and logs a console error when onRowActionSkipped throws a value without a string form", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = mount(undefined, {
      readOnly: true,
      onRowActionSkipped: () => {
        throw Object.create(null);
      },
    });
    let result: unknown;
    expect(() => act(() => void (result = m.state().actions.deleteRows(["a"])))).not.toThrow();
    expect(result).toMatchObject({ ok: false, reason: "readOnly" });
    expect(error).toHaveBeenCalledWith("[data-grid] onRowActionSkipped threw:", expect.anything());
  });

  it("sends a throw and a rejection of onRowActionSkipped to reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    for (const onRowActionSkipped of [() => { throw new Error("thrown"); }, () => Promise.reject(new Error("rejected"))]) {
      const m = mount(undefined, { readOnly: true, onRowActionSkipped });
      act(() => void m.state().actions.deleteRows(["a"]));
    }
    await act(async () => {});
    expect(reportError.mock.calls.map((call) => String(call[0]))).toEqual(["Error: thrown", "Error: rejected"]);
    vi.unstubAllGlobals();
  });

  it("does not run for a readOnly grid", () => {
    const gate = vi.fn<Gate>(() => true);
    const m = mount(gate, { readOnly: true });
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(gate).not.toHaveBeenCalled();
  });

  it("does not run when no row resolves", () => {
    const gate = vi.fn<Gate>(() => true);
    const m = mount(gate);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([99])));
    act(() => m.state().actions.deleteRows(["zzz"]));
    expect(gate).not.toHaveBeenCalled();
  });

  it("hiddenCount leaves out hidden rows that are in rowIds", () => {
    const gate = vi.fn<Gate>(() => false);
    const m = mount(gate, { checkedRowsLifetime: "across-filters" });
    act(() => [0, 1].forEach((r) => m.state().actions.setRowCheckedAt(viewIndex(r), true)));
    act(() => m.state().actions.setFilterState([{ filterId: "f", columnId: "name", operator: "equals", value: "D" }] as never));
    act(() => m.state().actions.deleteRows(["a"]));
    expect(gate).toHaveBeenCalledWith({ rowIds: ["a"], hiddenCount: 1 }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("still hands the deprecated payload signal, the ctx signal, and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen: [AbortSignal, AbortSignal][] = [];
    const m = mount(((payload: { signal: AbortSignal }, ctx: { signal: AbortSignal }) => void seen.push([payload.signal, ctx.signal])) as unknown as Gate);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(seen).toHaveLength(2);
    expect(seen[0]![0]).toBe(seen[0]![1]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("onBeforeDeleteRows"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("reports each repeated throw, since each is a separate delete", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const m = mount(() => {
      throw new Error("boom");
    });
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    expect(reportError).toHaveBeenCalledTimes(2);
  });
});

describe("gateTimeoutMs and onGateAborted", () => {
  it("a gate that never settles is aborted after the timeout, reported, and the next delete runs", async () => {
    vi.useFakeTimers();
    try {
      const onGateAborted = vi.fn();
      let signal: AbortSignal | undefined;
      const gate = vi.fn<Gate>((_payload, ctx) => {
        signal = ctx.signal;
        return new Promise<boolean>(() => {});
      });
      const m = mount(gate, { gateTimeoutMs: 500, onGateAborted });
      act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
      expect(m.state().gatesPending.has("onBeforeDeleteRows")).toBe(true);
      await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
      expect(signal?.aborted).toBe(true);
      expect(m.state().gatesPending.has("onBeforeDeleteRows")).toBe(false);
      expect(onGateAborted).toHaveBeenCalledWith({ gate: "onBeforeDeleteRows", reason: "timeout" });
      act(() => m.state().actions.deleteRowsAt(viewIndexes([1])));
      expect(gate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("without gateTimeoutMs a pending gate waits, and a change reports reason changed", async () => {
    const onGateAborted = vi.fn();
    const d = deferred();
    const m = mount(() => d.promise, { onGateAborted });
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    await flush();
    expect(m.state().gatesPending.has("onBeforeDeleteRows")).toBe(true);
    m.rerender({ readOnly: true, onGateAborted });
    await flush();
    expect(onGateAborted).toHaveBeenCalledWith({ gate: "onBeforeDeleteRows", reason: "changed" });
  });
});

describe("row action results", () => {
  it("deleteRows says why it did nothing", async () => {
    const readOnly = mount(undefined, { readOnly: true });
    expect(readOnly.state().actions.deleteRowsAt(viewIndexes([0]))).toEqual({ ok: false, reason: "readOnly" });
    expect(readOnly.state().actions.deleteRowsAt(viewIndexes([99]))).toEqual({ ok: false, reason: "readOnly" });
    const declined = mount(() => false);
    expect(declined.state().actions.deleteRowsAt(viewIndexes([0]))).toEqual({ ok: false, reason: "gate-declined" });
    const open = mount(undefined);
    expect(open.state().actions.deleteRowsAt(viewIndexes([0]))).toEqual({ ok: true });
    const d = deferred();
    const pending = mount(() => d.promise);
    expect(pending.state().actions.deleteRowsAt(viewIndexes([0]))).toEqual({ ok: true });
    expect(pending.state().actions.deleteRowsAt(viewIndexes([1]))).toEqual({ ok: true });
    await flush();
  });

  it("insertRow and duplicateRows say when the factory prop is missing", () => {
    const m = mount(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(m.state().actions.insertRowsAt(0, 1, "below")).toEqual({ ok: false, reason: "no-factory" });
    expect(m.state().actions.duplicateRowsAt(viewIndexes([0]))).toEqual({ ok: false, reason: "no-factory" });
  });
});
