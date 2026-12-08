import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, getInternalActions, useDataGridRawStore, type DataGridStoreState } from ".";

type Row = { id: string; name: string; note: string };
const required = (value: unknown) => (value ? null : "Required");
const rows = (): Row[] => [{ id: "a", name: "Ada", note: "x" }];

function mount(nameColumn: Partial<ColumnDef<Row, unknown>>, extra: Record<string, unknown> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const columns: ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name", validate: required, ...nameColumn },
    { id: "note", header: "Note", accessorKey: "note" },
  ];
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={rows()} {...extra}>
      <Probe />
    </DataGridProvider>,
  );
  return api!;
}

const name = (store: StoreApi<DataGridStoreState>) => (store.getState().data as Row[])[0]!.name;
const clear = (store: StoreApi<DataGridStoreState>, how: "delete" | "cut") => {
  act(() => {
    if (how === "delete") {
      store.getState().actions.selectCell({ rowId: "a", columnId: "name" });
      store.getState().actions.deleteSelection();
    } else getInternalActions(store)._deleteCellsById(["a"], ["name"]);
  });
};

afterEach(() => vi.restoreAllMocks());

describe("clearing a cell runs its validator", () => {
  it.each(["delete", "cut"] as const)("%s on a required column keeps the value and reports the rejection", (how) => {
    const onValidationError = vi.fn();
    const store = mount({}, { onValidationError });
    clear(store, how);
    expect(name(store)).toBe("Ada");
    expect(onValidationError).toHaveBeenCalledWith({ source: how, rejected: [expect.objectContaining({ rowId: "a", columnId: "name", message: "Required" })] });
  });

  it.each(["delete", "cut"] as const)("%s writes one change with its own source", (how) => {
    const onDataChange = vi.fn();
    const store = mount({ validate: undefined }, { onDataChange });
    clear(store, how);
    expect(onDataChange).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ source: how }));
  });

  it("a validationMode warn column clears and flags the cell", () => {
    const onValidationError = vi.fn();
    const store = mount({ validationMode: "warn" }, { onValidationError });
    clear(store, "delete");
    expect(name(store)).toBe("");
    expect([...store.getState().cellErrors.values()]).toEqual(["Required"]);
    expect(onValidationError).not.toHaveBeenCalled();
  });

  it("a validator that accepts the empty value clears the cell", () => {
    const store = mount({ validate: () => null });
    clear(store, "delete");
    expect(name(store)).toBe("");
  });

  it("a column without a validator clears as before", () => {
    const store = mount({ validate: undefined });
    clear(store, "delete");
    expect(name(store)).toBe("");
  });
});

describe("clearing a cell waits for an async schema", () => {
  const asyncRequired = {
    "~standard": { version: 1 as const, vendor: "test", validate: async (value: unknown) => (value ? { value } : { issues: [{ message: "Required" }] }) },
  };
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  it.each(["delete", "cut"] as const)("%s keeps the value and reports the rejection after the schema settles", async (how) => {
    const onValidationError = vi.fn();
    const store = mount({ validate: asyncRequired }, { onValidationError });
    clear(store, how);
    await settle();
    expect(name(store)).toBe("Ada");
    expect(onValidationError).toHaveBeenCalledWith({ source: how, rejected: [expect.objectContaining({ rowId: "a", columnId: "name", message: "Required" })] });
  });

  it("clears once an accepting schema settles, and drops the held clear on a readOnly grid", async () => {
    const accepting = { "~standard": { ...asyncRequired["~standard"], validate: async (value: unknown) => ({ value }) } };
    const store = mount({ validate: accepting });
    clear(store, "delete");
    expect(name(store)).toBe("Ada");
    await settle();
    expect(name(store)).toBe("");

    const locked = mount({ validate: accepting });
    clear(locked, "delete");
    act(() => locked.setState({ readOnly: true }));
    await settle();
    expect(name(locked)).toBe("Ada");
  });

  it("drops the held clear when a server hold starts while the schema is pending", async () => {
    const accepting = { "~standard": { ...asyncRequired["~standard"], validate: async (value: unknown) => ({ value }) } };
    const held = mount({ validate: accepting });
    clear(held, "delete");
    act(() => held.setState({ serverHeld: true }));
    await settle();
    expect(name(held)).toBe("Ada");
  });
});
