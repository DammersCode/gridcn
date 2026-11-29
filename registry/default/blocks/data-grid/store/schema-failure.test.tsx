import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridStoreApi, type DataGridStoreState, type DataGridSyncProps } from ".";
import { getInternalActions } from "./internal-actions";

type Row = { id: string; name: string; done: boolean };

const failures = [
  ["throws", () => { throw new Error("schema failed"); }],
  ["rejects", () => Promise.reject(new Error("schema failed"))],
] as const;

const schemaOf = (validate: (value: unknown) => unknown) => ({ "~standard": { version: 1, vendor: "test", validate } }) as never;
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

function mount(validate: (value: unknown) => unknown, props: Partial<DataGridSyncProps<Row>> = {}) {
  const columns: ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name", validate: schemaOf(validate) },
    { id: "done", header: "Done", accessorKey: "done", type: "checkbox", validate: schemaOf(validate) },
  ];
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridStoreApi();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[{ id: "a", name: "A", done: false }, { id: "b", name: "B", done: false }]} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  const state = () => api!.getState();
  return { state, set: (partial: Partial<DataGridStoreState>) => act(() => api!.setState(partial)), internal: () => getInternalActions(api!), row: () => state().data[0] as Row };
}

describe.each(failures)("a Standard Schema that %s blocks", (_name, validate) => {
  it("commitCellEdit: the editor stays open with the message and the value stays", async () => {
    const onEditEnd = vi.fn();
    const m = mount(validate, { onEditEnd });
    act(() => m.state().actions.startEditing({ rowId: "a", columnId: "name" }));
    act(() => m.state().actions.commitCellEdit("X"));
    await flush();
    expect(m.state().editing).not.toBeNull();
    expect(m.state().editingError).toBe("schema failed");
    expect(m.row().name).toBe("A");
    expect(onEditEnd).toHaveBeenCalledWith(expect.objectContaining({ result: "rejected" }));
  });

  it("commitCellEdit on a validationMode warn column: a failure still blocks", async () => {
    const m = mount(validate, { columns: [{ id: "name", header: "Name", accessorKey: "name", validationMode: "warn", validate: schemaOf(validate) }] });
    act(() => m.state().actions.startEditing({ rowId: "a", columnId: "name" }));
    act(() => m.state().actions.commitCellEdit("X"));
    await flush();
    expect(m.state().editingError).toBe("schema failed");
    expect(m.row().name).toBe("A");
  });

  it("commitCellValue: the value stays", async () => {
    const onDataChange = vi.fn();
    const m = mount(validate, { onDataChange });
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    await flush();
    expect(m.row().name).toBe("A");
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("a checkbox toggle: the value stays and onEditEnd reports the rejection", async () => {
    const onEditEnd = vi.fn();
    const m = mount(validate, { onEditEnd });
    act(() => m.internal()._activateCellAt({ col: 1, row: 0 }));
    await flush();
    expect(m.row().done).toBe(false);
    expect(onEditEnd).toHaveBeenCalledWith(expect.objectContaining({ columnId: "done", result: "rejected" }));
  });

  it("Delete: the cell keeps its value", async () => {
    const m = mount(validate);
    act(() => m.state().actions.selectCell({ rowId: "a", columnId: "name" }));
    act(() => m.state().actions.deleteSelection());
    await flush();
    expect(m.row().name).toBe("A");
  });

  it("updateCells: the patch skips as invalid", async () => {
    const m = mount(validate);
    let settled: unknown;
    act(() => {
      const verdict = m.state().actions.updateCells([{ rowId: "a", columnId: "name", value: "X" }], { source: "edit" });
      settled = verdict.settled ?? verdict;
    });
    await flush();
    expect(await settled).toMatchObject({ applied: 0, skipped: [{ patchIndex: 0, reason: "invalid" }] });
    expect(m.row().name).toBe("A");
  });
});

describe.each(failures)("a validateRow that %s", (_name, validateRow) => {
  it("flags nothing and keeps the written value, with one report to reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const m = mount(() => ({ value: "X" }), { validateRow: validateRow as never });
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    await flush();
    expect(m.row().name).toBe("X");
    expect(m.state().cellErrors.size).toBe(0);
    expect(reportError).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe("an async Standard Schema on a direct write", () => {
  const deferredSchema = () => {
    const answers: ((result: unknown) => void)[] = [];
    return { answers, validate: () => new Promise((resolve) => answers.push(resolve)) };
  };

  it("commitCellValue waits for the answer: issues block, and a pass commits the schema's value", async () => {
    const schema = deferredSchema();
    const m = mount(schema.validate);
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    expect(m.row().name).toBe("A");
    await act(async () => schema.answers[0]!({ issues: [{ message: "taken" }] }));
    expect(m.row().name).toBe("A");
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "Y"));
    await act(async () => schema.answers[1]!({ value: "Y!" }));
    expect(m.row().name).toBe("Y!");
  });

  it("drops a late answer that a newer write to the cell replaced, or that lands on a readOnly grid", async () => {
    const schema = deferredSchema();
    const m = mount(schema.validate);
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "Y"));
    await act(async () => schema.answers[1]!({ value: "Y" }));
    await act(async () => schema.answers[0]!({ value: "X" }));
    expect(m.row().name).toBe("Y");
    act(() => m.state().actions.commitCellValue({ rowId: "b", columnId: "name" }, "Z"));
    m.set({ readOnly: true });
    await act(async () => schema.answers[2]!({ value: "Z" }));
    expect((m.state().data[1] as Row).name).toBe("B");
  });

  it("commitCellEdit drops a late answer after the session ended", async () => {
    const schema = deferredSchema();
    const m = mount(schema.validate);
    act(() => m.state().actions.startEditing({ rowId: "a", columnId: "name" }));
    act(() => m.state().actions.commitCellEdit("X"));
    expect(m.state().editing).not.toBeNull();
    act(() => m.state().actions.cancelEditing());
    await act(async () => schema.answers[0]!({ value: "X" }));
    expect(m.row().name).toBe("A");
    expect(m.state().editing).toBeNull();
  });

  it("commitCellEdit twice in one session: the newest call wins, also when the older answer lands first", async () => {
    const schema = deferredSchema();
    const m = mount(schema.validate);
    act(() => m.state().actions.startEditing({ rowId: "a", columnId: "name" }));
    act(() => m.state().actions.commitCellEdit("X"));
    act(() => m.state().actions.commitCellEdit("Y"));
    await act(async () => schema.answers[0]!({ value: "X" }));
    expect(m.row().name).toBe("A");
    expect(m.state().editing).not.toBeNull();
    await act(async () => schema.answers[1]!({ value: "Y" }));
    expect(m.row().name).toBe("Y");
    expect(m.state().editing).toBeNull();
  });

  it("two quick checkbox toggles: the older answer drops, and onEditEnd fires once", async () => {
    const schema = deferredSchema();
    const onEditEnd = vi.fn();
    const m = mount(schema.validate, { onEditEnd });
    act(() => m.internal()._activateCellAt({ col: 1, row: 0 }));
    act(() => m.internal()._activateCellAt({ col: 1, row: 0 }));
    await act(async () => schema.answers[0]!({ value: true }));
    expect(m.row().done).toBe(false);
    await act(async () => schema.answers[1]!({ value: true }));
    expect(m.row().done).toBe(true);
    expect(onEditEnd).toHaveBeenCalledTimes(1);
  });

  it("gateTimeoutMs aborts a held commitCellValue and commitCellEdit, and drops their late answers", async () => {
    const schema = deferredSchema();
    const onGateAborted = vi.fn();
    const m = mount(schema.validate, { gateTimeoutMs: 5, onGateAborted });
    act(() => m.state().actions.commitCellValue({ rowId: "b", columnId: "name" }, "X"));
    act(() => m.state().actions.startEditing({ rowId: "a", columnId: "name" }));
    act(() => m.state().actions.commitCellEdit("Y"));
    await flush();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(onGateAborted).toHaveBeenCalledTimes(2);
    expect(onGateAborted).toHaveBeenCalledWith({ gate: "validate", reason: "timeout" });
    await act(async () => { schema.answers[0]!({ value: "X" }); schema.answers[1]!({ value: "Y" }); });
    expect((m.state().data[1] as Row).name).toBe("B");
    expect(m.row().name).toBe("A");
  });

  it("reports the answer: a refused toggle through onValidationError, a passed commitCellValue through onDataChange", async () => {
    const schema = deferredSchema();
    const onValidationError = vi.fn();
    const onDataChange = vi.fn();
    const m = mount(schema.validate, { onValidationError, onDataChange });
    act(() => m.internal()._activateCellAt({ col: 1, row: 0 }));
    await act(async () => schema.answers[0]!({ issues: [{ message: "locked" }] }));
    expect(onValidationError).toHaveBeenCalledWith({ source: "edit", rejected: [expect.objectContaining({ rowId: "a", columnId: "done", message: "locked" })] });
    act(() => m.state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
    expect(onDataChange).not.toHaveBeenCalled();
    await act(async () => schema.answers[1]!({ value: "X" }));
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });
});
