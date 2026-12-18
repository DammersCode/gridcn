import { describe, expect, it } from "vitest";
import type { DataChange, DataOp } from "../types";
import type { DataGridActions } from "./types";
import { groupChangeByRow, saveByRow, type RowChange, type SaveAck, type SaveByRowOptions, type SaveContext } from "./write-ack";

type Row = { id: string; name: string };

// The wrapper only hands `actions` on to `saveRow`; these tests never call it.
const ctx = (): SaveContext => ({ actions: {} as DataGridActions, signal: new AbortController().signal });

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred() {
  let resolve!: (ack: SaveAck<Row>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<SaveAck<Row>>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const edit = (rowId: string, from: string, to: string): DataOp<Row> => ({
  type: "update",
  rowId,
  row: { id: rowId, name: to },
  prev: { id: rowId, name: from },
  cells: [{ columnId: "name", value: to, prev: from }],
});

const changeOf = (...ops: DataOp<Row>[]): DataChange<Row> => ({ ops, source: "edit" });

describe("groupChangeByRow", () => {
  it("groups the ops by row in first-appearance order and merges the cells of one row", () => {
    const a1: DataOp<Row> = { type: "update", rowId: "a", row: { id: "a", name: "A1" }, prev: { id: "a", name: "A" }, cells: [{ columnId: "name", value: "A1", prev: "A" }] };
    const b1 = edit("b", "B", "B1");
    const a2: DataOp<Row> = {
      type: "update",
      rowId: "a",
      row: { id: "a", name: "A2" },
      prev: { id: "a", name: "A1" },
      cells: [
        { columnId: "note", value: "n", prev: "" },
        { columnId: "name", value: "A2", prev: "A1" },
      ],
    };
    const insertC: DataOp<Row> = { type: "insert", rowId: "c", row: { id: "c", name: "C" }, index: 3 };
    const deleteD: DataOp<Row> = { type: "delete", rowId: "d", row: { id: "d", name: "D" }, index: 0 };

    expect(groupChangeByRow(changeOf(a1, b1, a2, insertC, deleteD))).toEqual([
      {
        rowId: "a",
        op: "update",
        row: { id: "a", name: "A2" },
        cells: [
          { columnId: "name", value: "A2", prev: "A" },
          { columnId: "note", value: "n", prev: "" },
        ],
        ops: [a1, a2],
      },
      { rowId: "b", op: "update", row: { id: "b", name: "B1" }, cells: [{ columnId: "name", value: "B1", prev: "B" }], ops: [b1] },
      { rowId: "c", op: "insert", row: { id: "c", name: "C" }, cells: [], ops: [insertC] },
      { rowId: "d", op: "delete", row: { id: "d", name: "D" }, cells: [], ops: [deleteD] },
    ]);
  });

  it("names a row insert when an edit follows its insert, and delete when a delete follows its edit", () => {
    const insertC: DataOp<Row> = { type: "insert", rowId: "c", row: { id: "c", name: "" }, index: 0 };
    const rows = groupChangeByRow(changeOf(insertC, edit("c", "", "C"), edit("a", "A", "A1"), { type: "delete", rowId: "a", row: { id: "a", name: "A1" }, index: 1 }));
    expect(rows.map(({ rowId, op, row, cells }) => ({ rowId, op, row, cells }))).toEqual([
      { rowId: "c", op: "insert", row: { id: "c", name: "C" }, cells: [] },
      { rowId: "a", op: "delete", row: { id: "a", name: "A1" }, cells: [] },
    ]);
  });
});

describe("saveByRow", () => {
  it.each<[SaveByRowOptions | undefined, number]>([
    [undefined, 4],
    [{ concurrency: 2 }, 2],
    [{ concurrency: 0 }, 1],
  ])("with options %j runs at most %i row saves at once", async (options, expected) => {
    const pending: ReturnType<typeof deferred>[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const onSave = saveByRow<Row>(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const save = deferred();
      pending.push(save);
      await save.promise;
      inFlight--;
    }, options);

    let ack: SaveAck<Row> | "pending" = "pending";
    void onSave(changeOf(...["a", "b", "c", "d", "e", "f"].map((id) => edit(id, id, `${id}1`))), ctx()).then((value) => (ack = value));
    await flush();
    expect(pending.length).toBe(expected);
    for (let done = 0; done < 6; done++) {
      pending[done]?.resolve(undefined);
      await flush();
    }
    expect(pending.length).toBe(6);
    expect(maxInFlight).toBe(expected);
    expect(ack).toBeUndefined();
  });

  it("starts the save of a row only after its save from an earlier change settled", async () => {
    const pending: ReturnType<typeof deferred>[] = [];
    const sent: string[] = [];
    const onSave = saveByRow<Row>((row) => {
      sent.push(`${row.rowId}:${row.row.name}`);
      const save = deferred();
      pending.push(save);
      return save.promise;
    });

    void onSave(changeOf(edit("a", "A", "A1")), ctx());
    void onSave(changeOf(edit("a", "A1", "A2"), edit("b", "B", "B1")), ctx());
    await flush();
    expect(sent).toEqual(["a:A1", "b:B1"]);

    pending[0]?.resolve(undefined);
    await flush();
    expect(sent).toEqual(["a:A1", "b:B1", "a:A2"]);
  });

  it("refuses a failed row and keeps the refusals a row save returns, and the next save of the failed row still runs", async () => {
    const sent: string[] = [];
    let failB = true;
    const onSave = saveByRow<Row>(async (row: RowChange<Row>) => {
      sent.push(row.rowId);
      if (row.rowId === "a") return { rejected: [{ rowId: "a", columnId: "name", message: "Taken" }] };
      if (row.rowId === "b" && failB) throw new Error("Conflict");
      return undefined;
    });

    await expect(onSave(changeOf(edit("a", "A", "A1"), edit("b", "B", "B1"), edit("c", "C", "C1")), ctx())).resolves.toEqual({
      rejected: [
        { rowId: "a", columnId: "name", message: "Taken" },
        { rowId: "b", message: "Conflict" },
      ],
    });
    expect(sent).toEqual(["a", "b", "c"]);

    failB = false;
    await expect(onSave(changeOf(edit("b", "B1", "B2")), ctx())).resolves.toBeUndefined();
    expect(sent).toEqual(["a", "b", "c", "b"]);
  });

  it("frees the slot of a failed row save under a concurrency of 1", async () => {
    const sent: string[] = [];
    const onSave = saveByRow<Row>(
      async (row: RowChange<Row>) => {
        sent.push(row.rowId);
        if (row.rowId === "a") throw new Error("Conflict");
        return undefined;
      },
      { concurrency: 1 },
    );
    await expect(onSave(changeOf(edit("a", "A", "A1"), edit("b", "B", "B1")), ctx())).resolves.toEqual({ rejected: [{ rowId: "a", message: "Conflict" }] });
    expect(sent).toEqual(["a", "b"]);
  });

  it("refuses the running and the waiting row once the save aborts, and frees the slot of a save that never settles", async () => {
    const sent: string[] = [];
    const onSave = saveByRow<Row>(
      (row: RowChange<Row>) => {
        sent.push(row.rowId);
        return row.rowId === "c" ? Promise.resolve(undefined) : new Promise<SaveAck<Row>>(() => {});
      },
      { concurrency: 1 },
    );
    const controller = new AbortController();
    const first = onSave(changeOf(edit("a", "A", "A1"), edit("b", "B", "B1")), { ...ctx(), signal: controller.signal });
    await flush();
    controller.abort();
    await expect(first).resolves.toEqual({
      rejected: [
        { rowId: "a", message: "The row save was aborted" },
        { rowId: "b", message: "The row save was aborted" },
      ],
    });
    await expect(onSave(changeOf(edit("c", "C", "C1")), ctx())).resolves.toBeUndefined();
    expect(sent).toEqual(["a", "c"]);
  });

  it("frees the slot when saveRow aborts the signal while it runs, under a concurrency of 1", async () => {
    const sent: string[] = [];
    const controller = new AbortController();
    const onSave = saveByRow<Row>(
      (row: RowChange<Row>) => {
        sent.push(row.rowId);
        if (row.rowId !== "a") return Promise.resolve(undefined);
        controller.abort();
        return new Promise<SaveAck<Row>>(() => {});
      },
      { concurrency: 1 },
    );
    const first = onSave(changeOf(edit("a", "A", "A1")), { ...ctx(), signal: controller.signal });
    const second = onSave(changeOf(edit("c", "C", "C1")), ctx());
    await flush();
    expect(sent).toEqual(["a", "c"]);
    await expect(first).resolves.toEqual({ rejected: [{ rowId: "a", message: "The row save was aborted" }] });
    await expect(second).resolves.toBeUndefined();
  });

  it("resolves with 10,000 refusals and rejects a change with 10,001, so the grid refuses it whole on purpose", async () => {
    const onSave = saveByRow<Row>(async (row: RowChange<Row>) => {
      if (row.rowId !== "ok") throw new Error("Conflict");
    });
    const failing = (count: number) => Array.from({ length: count }, (_, i) => edit(`r${i}`, "A", "B"));

    await expect(onSave(changeOf(...failing(10_000), edit("ok", "A", "B")), ctx())).resolves.toHaveProperty("rejected.length", 10_000);
    await expect(onSave(changeOf(...failing(10_001), edit("ok", "A", "B")), ctx())).rejects.toThrow(
      "More than 10000 refusals came back, so the whole change is refused. Split such a change",
    );
    await expect(onSave(changeOf(...failing(10_001)), ctx())).rejects.toBeInstanceOf(RangeError);
  });

  it("starts the next save of a row only after its aborted request settles", async () => {
    const sent: string[] = [];
    const first = deferred();
    const onSave = saveByRow<Row>((row: RowChange<Row>) => {
      sent.push(`${row.rowId}:${row.row.name}`);
      return sent.length === 1 ? first.promise : Promise.resolve(undefined);
    });
    const controller = new AbortController();
    const aborted = onSave(changeOf(edit("a", "A", "A1")), { ...ctx(), signal: controller.signal });
    await flush();
    controller.abort();
    await expect(aborted).resolves.toEqual({ rejected: [{ rowId: "a", message: "The row save was aborted" }] });

    const next = onSave(changeOf(edit("a", "A1", "A2")), ctx());
    await flush();
    expect(sent).toEqual(["a:A1"]);
    first.resolve(undefined);
    await expect(next).resolves.toBeUndefined();
    expect(sent).toEqual(["a:A1", "a:A2"]);
  });
});
