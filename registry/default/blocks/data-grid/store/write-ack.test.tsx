import { useState } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { DataGridProvider, useDataGridRowSaveStatus, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import type { SaveAck, SaveRejection } from "./write-ack";
import { viewIndex, viewIndexes } from "@/registry/default/blocks/data-grid/types";

type Row = { id: string; name: string; note: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "note", header: "Note", accessorKey: "note" },
];

const initial = (): Row[] => [
  { id: "a", name: "A", note: "a" },
  { id: "b", name: "B", note: "b" },
  { id: "c", name: "C", note: "c" },
];

type Handler = (next: readonly Row[], change: DataChange<Row>) => void | Promise<SaveAck>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mount(onDataChange: Handler, props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const tree = (next: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={initial()} onSave={((change: DataChange<Row>) => onDataChange([] as never, change)) as never} {...next}>
      <Probe />
    </DataGridProvider>
  );
  const view = render(tree(props));
  const state = () => api!.getState();
  return {
    state,
    rerender: (next: Partial<DataGridSyncProps<Row>>) => view.rerender(tree(next)),
    unmount: () => view.unmount(),
    edit: (rowId: string, columnId: string, value: unknown) => act(() => state().actions.commitCellValue({ rowId, columnId }, value)),
    value: (rowId: string, field: "name" | "note") => (state().data as Row[]).find((r) => r.id === rowId)![field],
    status: (rowId: string) => state().saveStatus.get(rowId),
  };
}

const flush = () => act(async () => {});

afterEach(() => vi.restoreAllMocks());

describe("save acknowledgement", () => {
  it("a void onDataChange behaves as before: no status, no pending count", () => {
    const m = mount(() => {});
    m.edit("a", "name", "X");
    expect(m.value("a", "name")).toBe("X");
    expect(m.state().saveStatus.size).toBe(0);
    expect(m.state().pendingSaveCount).toBe(0);
  });

  it("marks the row saving while the promise is pending, and clears it on success", async () => {
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise);
    m.edit("a", "name", "X");
    expect(m.status("a")).toBe("saving");
    expect(m.state().pendingSaveCount).toBe(1);
    d.resolve(undefined);
    await flush();
    expect(m.status("a")).toBeUndefined();
    expect(m.state().pendingSaveCount).toBe(0);
    expect(m.value("a", "name")).toBe("X");
  });

  it("a partial rejection reverts only the named row and marks it failed", async () => {
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    act(() =>
      m.state().actions.updateCells([
        { rowId: "a", columnId: "name", value: "X" },
        { rowId: "b", columnId: "name", value: "Y" },
      ], { source: "replace" }),
    );
    d.resolve({ rejected: [{ rowId: "b", message: "taken" }] });
    await flush();
    expect(m.value("a", "name")).toBe("X");
    expect(m.value("b", "name")).toBe("B");
    expect(m.status("a")).toBeUndefined();
    expect(m.status("b")).toBe("failed");
    expect(onSaveRejected).toHaveBeenCalledTimes(1);
    expect(onSaveRejected.mock.calls[0]![0].rejected).toEqual([{ rowId: "b", message: "taken" }]);
  });

  it("a cell-level rejection reverts only that column", async () => {
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise);
    act(() =>
      m.state().actions.updateCells([
        { rowId: "a", columnId: "name", value: "X" },
        { rowId: "a", columnId: "note", value: "N" },
      ], { source: "replace" }),
    );
    d.resolve({ rejected: [{ rowId: "a", columnId: "note" }] });
    await flush();
    expect(m.value("a", "name")).toBe("X");
    expect(m.value("a", "note")).toBe("a");
  });

  it("a rejected promise refuses the whole change and passes the error message", async () => {
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    act(() =>
      m.state().actions.updateCells([
        { rowId: "a", columnId: "name", value: "X" },
        { rowId: "b", columnId: "name", value: "Y" },
      ], { source: "replace" }),
    );
    d.reject(new Error("offline"));
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(m.value("b", "name")).toBe("B");
    const rejected = onSaveRejected.mock.calls[0]![0].rejected as SaveRejection[];
    expect(rejected.map((r) => r.rowId).sort()).toEqual(["a", "b"]);
    expect(rejected[0]!.message).toBe("offline");
  });

  it("a newer write to the same cell while pending supersedes the earlier verdict", async () => {
    const first = deferred<SaveAck>();
    const second = deferred<SaveAck>();
    const queue = [first, second];
    const m = mount(() => queue.shift()!.promise);
    m.edit("a", "name", "X");
    m.edit("a", "name", "Z");
    first.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("Z");
    expect(m.status("a")).toBe("saving");
    second.resolve(undefined);
    await flush();
    expect(m.status("a")).toBeUndefined();
  });

  it("keeps a row saving until every pending change of it settles", async () => {
    const first = deferred<SaveAck>();
    const second = deferred<SaveAck>();
    const queue = [first, second];
    const m = mount(() => queue.shift()!.promise);
    m.edit("a", "name", "X");
    m.edit("a", "note", "N");
    first.resolve(undefined);
    await flush();
    expect(m.status("a")).toBe("saving");
    expect(m.state().pendingSaveCount).toBe(1);
    second.resolve(undefined);
    await flush();
    expect(m.status("a")).toBeUndefined();
  });

  it("a revert is one rollback change that onSave never receives", async () => {
    const d = deferred<SaveAck>();
    const changes: DataChange<Row>[] = [];
    const saved: DataChange<Row>[] = [];
    const m = mount(
      (_next, change) => {
        saved.push(change);
        return d.promise;
      },
      { onDataChange: (_next: readonly Row[], change: DataChange<Row>) => void changes.push(change) },
    );
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    const rollbacks = changes.filter((c) => c.source === "rollback");
    expect(rollbacks).toHaveLength(1);
    expect(rollbacks[0]!.reverts).toBe(changes[0]);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.source).toBe("edit");
    expect(m.state().pendingSaveCount).toBe(0);
    expect(m.value("a", "name")).toBe("A");
  });

  it("a rejected row insert is removed again, a rejected delete comes back", async () => {
    const insert = deferred<SaveAck>();
    const m = mount(() => insert.promise, { createRow: () => ({ id: "n", name: "N", note: "n" }) });
    act(() => m.state().actions.insertRowsAt(0, 1, "below"));
    expect(m.state().data).toHaveLength(4);
    insert.resolve({ rejected: [{ rowId: "n" }] });
    await flush();
    expect(m.state().data).toHaveLength(3);

    const del = deferred<SaveAck>();
    const m2 = mount(() => del.promise);
    act(() => m2.state().actions.deleteRowsAt(viewIndexes([1])));
    expect(m2.state().data).toHaveLength(2);
    del.resolve({ rejected: [{ rowId: "b" }] });
    await flush();
    expect((m2.state().data as Row[]).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("clears the cell errors of a reverted cell in the same step", async () => {
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise);
    m.edit("a", "name", "X");
    act(() => m.state().actions.setCellErrors([{ rowId: "a", columnId: "name", message: "bad" }] as never));
    d.resolve({ rejected: [{ rowId: "a", columnId: "name" }] });
    await flush();
    expect(m.state().cellErrors.size).toBe(0);
  });

  it("reverts on a readOnly grid and marks the row failed", async () => {
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise);
    m.edit("a", "name", "X");
    m.rerender({ readOnly: true });
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(m.status("a")).toBe("failed");
  });

  it("a throwing onSaveRejected does not break the settle", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise, {
      onSaveRejected: () => {
        throw new Error("toast failed");
      },
    });
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(m.status("a")).toBe("failed");
  });

  it("a new write to a failed row clears its failed mark", async () => {
    const first = deferred<SaveAck>();
    const m = mount(() => first.promise);
    m.edit("a", "name", "X");
    first.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.status("a")).toBe("failed");
    const next = deferred<SaveAck>();
    const m2 = mount(() => next.promise);
    m2.edit("a", "name", "Q");
    expect(m2.status("a")).toBe("saving");
  });

  it("clearSaveStatus drops the failed marks and keeps saving ones", async () => {
    const first = deferred<SaveAck>();
    const second = deferred<SaveAck>();
    const queue = [first, second];
    const m = mount((_next, change) => (change.source === "rollback" ? undefined : queue.shift()!.promise));
    m.edit("a", "name", "X");
    m.edit("b", "name", "Y");
    first.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    act(() => m.state().actions.clearSaveStatus());
    expect(m.status("a")).toBeUndefined();
    expect(m.status("b")).toBe("saving");
  });

  it("refuses the whole change when the rejections pass the bound, and warns once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    m.edit("a", "name", "X");
    d.resolve({ rejected: Array.from({ length: 10_050 }, (_, i) => ({ rowId: i === 10_020 ? "a" : `ghost${i}` })) });
    await flush();
    expect(onSaveRejected.mock.calls[0]![0].rejected).toEqual([{ rowId: "a" }]);
    expect(m.status("a")).toBe("failed");
    expect(warn.mock.calls.filter(([message]) => String(message).includes("10000 rejections"))).toHaveLength(1);
  });
});

describe("save acknowledgement: refusals in sequence", () => {
  it("two refused writes to one cell end at the original value", async () => {
    const first = deferred<SaveAck>();
    const second = deferred<SaveAck>();
    const queue = [first, second];
    const m = mount((_next, change) => (change.source === "rollback" ? undefined : queue.shift()!.promise));
    m.edit("a", "name", "X");
    m.edit("a", "name", "Z");
    first.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    second.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
  });

  it("a refusal after an accepted write does not revert past it", async () => {
    const w1 = deferred<SaveAck>();
    const w2 = deferred<SaveAck>();
    const w3 = deferred<SaveAck>();
    const queue = [w1, w2, w3];
    const m = mount((_next, change) => (change.source === "rollback" ? undefined : queue.shift()!.promise));
    m.edit("a", "name", "X");
    w1.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
    m.edit("a", "name", "X");
    w2.resolve(undefined);
    await flush();
    m.edit("a", "name", "Q");
    w3.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("X");
  });

  it("an accepted write to another cell does not end the chain of a pending cell", async () => {
    const a = deferred<SaveAck>();
    const b = deferred<SaveAck>();
    const c = deferred<SaveAck>();
    const queue = [a, b, c];
    const m = mount((_next, change) => (change.source === "rollback" ? undefined : queue.shift()!.promise));
    m.edit("a", "name", "X");
    m.edit("a", "note", "n2");
    m.edit("a", "name", "Q");
    a.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    b.resolve(undefined);
    await flush();
    c.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(m.value("a", "note")).toBe("n2");
  });

  it("a refused insert leaves no remembered checked id", async () => {
    const d = deferred<SaveAck>();
    const m = mount((_next, change) => (change.source === "rollback" ? undefined : d.promise), {
      createRow: () => ({ id: "n", name: "N", note: "n" }),
      checkedRowsLifetime: "until-cleared",
      totalRowCount: 9,
    });
    act(() => m.state().actions.insertRowsAt(0, 1, "below"));
    act(() => m.state().actions.setRowCheckedAt(viewIndex(1), true));
    d.resolve({ rejected: [{ rowId: "n" }] });
    await flush();
    expect(m.state().hiddenCheckedRowIds.has("n")).toBe(false);
  });

  it("a late ack after unmount does not revert", async () => {
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    m.edit("a", "name", "X");
    const state = m.state;
    m.unmount();
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(state().data.find((r) => (r as Row).id === "a")).toMatchObject({ name: "X" });
    expect(onSaveRejected).not.toHaveBeenCalled();
  });
});

describe("save acknowledgement over controlled and server data", () => {
  function mountControlled(handler: (change: DataChange<Row>) => Promise<SaveAck> | undefined, props: Partial<DataGridSyncProps<Row>> = {}) {
    let api: StoreApi<DataGridStoreState> | null = null;
    let setData!: (rows: Row[]) => void;
    let latest: Row[] = initial();
    let statusOf!: (rowId: string) => string | undefined;
    function Probe() {
      const status = useDataGridRowSaveStatus("a");
      statusOf = () => status;
      return null;
    }
    function Wrapper() {
      const [data, set] = useState<Row[]>(initial);
      setData = set;
      latest = data;
      return (
        <DataGridProvider
          columns={columns}
          getRowId={(row: Row) => row.id}
          data={data}
          onDataChange={(next: readonly Row[]) => set(next as Row[])}
          onSave={((change: DataChange<Row>) => handler(change)) as never}
          {...props}
        >
          <Capture />
          <Probe />
        </DataGridProvider>
      );
    }
    function Capture() {
      api = useDataGridRawStore();
      return null;
    }
    render(<Wrapper />);
    return {
      state: () => api!.getState(),
      data: () => latest,
      swap: (rows: Row[]) => act(() => setData(rows)),
      status: () => statusOf("a"),
    };
  }

  it("controlled data: the consumer stores the rollback and the ack drives the status hook", async () => {
    const d = deferred<SaveAck>();
    const m = mountControlled((change) => (change.source === "rollback" ? undefined : d.promise));
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    expect(m.data()[0]!.name).toBe("X");
    expect(m.status()).toBe("saving");
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.data()[0]!.name).toBe("A");
    expect(m.status()).toBe("failed");
  });

  it("a page change before settle: a refused row that left the data has nothing to revert", async () => {
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mountControlled((change) => (change.source === "rollback" ? undefined : d.promise), { onSaveRejected });
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    const page2: Row[] = [{ id: "d", name: "D", note: "d" }];
    m.swap(page2);
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.data()).toEqual(page2);
    expect(onSaveRejected).toHaveBeenCalledTimes(1);
  });

  it("an evicted lazy row (a hole) has nothing to revert", async () => {
    const d = deferred<SaveAck>();
    const m = mountControlled((change) => (change.source === "rollback" ? undefined : d.promise));
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    const sparse = new Array<Row>(3);
    sparse[1] = { id: "b", name: "B", note: "b" };
    m.swap(sparse);
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.data()[1]).toMatchObject({ id: "b" });
    expect(m.data()[0]).toBeUndefined();
  });

  it("sortMode and filterMode server: a refusal reverts without re-sorting", async () => {
    const d = deferred<SaveAck>();
    const m = mountControlled((change) => (change.source === "rollback" ? undefined : d.promise), { sortMode: "server", filterMode: "server" });
    act(() => m.state().actions.commitCellValue({ rowId: "b", columnId: "name" }, "Z"));
    d.resolve({ rejected: [{ rowId: "b" }] });
    await flush();
    expect(m.data().map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(m.data()[1]!.name).toBe("B");
  });
});

describe("onSave", () => {
  it("never receives a stream change, and receives replace and history sources", () => {
    const saved: string[] = [];
    const m = mount((_next, change) => void saved.push(change.source));
    act(() => m.state().actions.updateCells([{ rowId: "a", columnId: "name", value: "S" }], { source: "stream" }));
    act(() => m.state().actions.updateCells([{ rowId: "a", columnId: "name", value: "R" }], { source: "replace" }));
    act(() => m.state().actions.commitChange({ source: "history", ops: [{ type: "update", rowId: "a", row: { id: "a", name: "H", note: "a" }, prev: { id: "a", name: "R", note: "a" } }] }));
    expect(saved).toEqual(["replace", "history"]);
  });

  it("runs after onDataChange and before plugin observers, each isolated", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const order: string[] = [];
    const m = mount(() => void order.push("save"), {
      onDataChange: () => {
        order.push("data");
        throw new Error("consumer threw");
      },
      plugins: [{ name: "obs", onDataChange: () => void order.push("observer") }],
    });
    expect(() => m.edit("a", "name", "X")).not.toThrow();
    expect(order).toEqual(["data", "save", "observer"]);
  });

  it("passes the rejection reason of the onSave promise as error", async () => {
    const reason = new Error("offline");
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    m.edit("a", "name", "X");
    d.reject(reason);
    await flush();
    expect(onSaveRejected.mock.calls[0]![0].error).toBe(reason);
  });

  it("passes error null for a rejected answer", async () => {
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(onSaveRejected.mock.calls[0]![0].error).toBeNull();
  });

  it("calls onDataChange, onSave, observers, the rollback onDataChange, then onSaveRejected", async () => {
    const order: string[] = [];
    const d = deferred<SaveAck>();
    const m = mount(() => {
      order.push("save");
      return d.promise;
    }, {
      onDataChange: (_next, change) => void order.push(change.source === "rollback" ? "rollback" : "data"),
      plugins: [{ name: "obs", onDataChange: (_next, change) => void (change.source === "rollback" || order.push("observer")) }],
      onSaveRejected: () => void order.push("rejected"),
    });
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(order).toEqual(["data", "save", "observer", "rollback", "rejected"]);
  });

  it("a synchronous throw refuses the whole change", async () => {
    const onSaveRejected = vi.fn();
    const m = mount(
      () => {
        throw new Error("boom");
      },
      { onSaveRejected },
    );
    m.edit("a", "name", "X");
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(onSaveRejected.mock.calls[0]![0].rejected[0].message).toBe("boom");
  });

  it("fires onSaveRejected on a readOnly grid and takes the server row", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected });
    m.edit("a", "name", "X");
    m.rerender({ readOnly: true, onSaveRejected });
    d.resolve({ rejected: [{ rowId: "a", current: { id: "a", name: "SERVER", note: "a" } }] });
    await flush();
    expect(m.value("a", "name")).toBe("SERVER");
    expect(onSaveRejected).toHaveBeenCalledTimes(1);
  });
});

describe("SaveRejection.current: edge cases", () => {
  const server = { id: "a", name: "SERVER", note: "server-note" };

  it("is ignored when a newer write to the row already settled accepted", async () => {
    const first = deferred<SaveAck>();
    const second = deferred<SaveAck>();
    const queue = [first, second];
    const m = mount(() => queue.shift()!.promise);
    m.edit("a", "name", "X");
    m.edit("a", "note", "N");
    second.resolve(undefined);
    await flush();
    first.resolve({ rejected: [{ rowId: "a", current: server }] });
    await flush();
    expect(m.value("a", "note")).toBe("N");
    expect(m.value("a", "name")).not.toBe("SERVER");
  });

  it("a current without an id does not stop the settle, and the getRowId throw goes to reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    const m = mount(() => d.promise, { onSaveRejected, getRowId: ((row: Row) => {
      if (!row.id) throw new Error("no id");
      return row.id;
    }) });
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a", current: {} }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(m.status("a")).toBe("failed");
    expect(m.state().pendingSaveCount).toBe(0);
    expect(onSaveRejected).toHaveBeenCalledTimes(1);
    expect(reportError.mock.calls.map(([error]) => String(error))).toEqual(["Error: no id"]);
    vi.unstubAllGlobals();
  });

  it("a throwing onDataChange during the revert does not stop the settle", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deferred<SaveAck>();
    const onSaveRejected = vi.fn();
    let first = true;
    const m = mount(() => d.promise, {
      onSaveRejected,
      onDataChange: () => {
        if (first) {
          first = false;
          return;
        }
        throw new Error("consumer threw");
      },
    });
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a" }] });
    await flush();
    expect(m.status("a")).toBe("failed");
    expect(onSaveRejected).toHaveBeenCalledTimes(1);
  });
});

describe("SaveRejection.current", () => {
  const server = { id: "a", name: "SERVER", note: "server-note" };

  it("replaces the whole row in the same rollback change", async () => {
    const d = deferred<SaveAck>();
    const changes: DataChange<Row>[] = [];
    const m = mount(() => d.promise, { onDataChange: (_n: readonly Row[], c: DataChange<Row>) => void changes.push(c) });
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a", current: server }] });
    await flush();
    expect(m.state().data[0]).toEqual(server);
    expect(changes.filter((c) => c.source === "rollback")).toHaveLength(1);
  });

  it("a refused delete restores the row as the server holds it", async () => {
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise);
    act(() => m.state().actions.deleteRowsAt(viewIndexes([0])));
    d.resolve({ rejected: [{ rowId: "a", current: server }] });
    await flush();
    expect((m.state().data as Row[])[0]).toEqual(server);
  });

  it("a refused insert removes the row and ignores current", async () => {
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise, { createRow: () => ({ id: "n", name: "N", note: "n" }) });
    act(() => m.state().actions.insertRowsAt(0, 1, "below"));
    d.resolve({ rejected: [{ rowId: "n", current: { id: "n", name: "SERVER", note: "s" } }] });
    await flush();
    expect(m.state().data).toHaveLength(3);
  });

  it("is ignored with one warning when its id differs, and the change is reverted in place", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deferred<SaveAck>();
    const m = mount(() => d.promise);
    m.edit("a", "name", "X");
    d.resolve({ rejected: [{ rowId: "a", current: { id: "zzz", name: "BAD", note: "b" } }] });
    await flush();
    expect(m.value("a", "name")).toBe("A");
    expect(warn.mock.calls.filter(([text]) => String(text).includes("has another id"))).toHaveLength(1);
  });

  it("is skipped while a newer write to the row is pending", async () => {
    const first = deferred<SaveAck>();
    const second = deferred<SaveAck>();
    const queue = [first, second];
    const m = mount(() => queue.shift()!.promise);
    m.edit("a", "name", "X");
    m.edit("a", "note", "N");
    first.resolve({ rejected: [{ rowId: "a", current: server }] });
    await flush();
    expect(m.value("a", "note")).toBe("N");
    expect(m.value("a", "name")).not.toBe("SERVER");
  });
});
