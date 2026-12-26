import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider, defineColumns, useDataGridSortState, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridSortList } from "./data-grid-sort-list";

// The drag code of the rows never loads, as with a lost connection.
vi.mock("./sortable", () => {
  throw new Error("chunk offline");
});

// jsdom has no scrollIntoView
Element.prototype.scrollIntoView = () => {};

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

type Row = { id: string; name: string; age: number };
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
] as const);
const applied: SortSpec[] = [
  { columnId: "name", direction: "asc" },
  { columnId: "age", direction: "desc" },
];

let latest: readonly SortSpec[] = [];
function SortProbe() {
  latest = useDataGridSortState();
  return null;
}

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1000)));

describe("DataGridSortList when its drag code fails to load", () => {
  it("reports once for two sort buttons, keeps the rows usable, and loads again on the next open", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    render(
      <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(r) => r.id} defaultSortState={applied}>
        <DataGridSortList />
        <DataGridSortList />
        <SortProbe />
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    await settle();
    expect(report).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getAllByRole("button", { name: "Sorts" })[0]!);
    await vi.waitFor(() => expect(document.querySelectorAll("[data-grid-sort-row]")).toHaveLength(2));
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove sort" })[0]!);
    await vi.waitFor(() => expect(latest.map((s) => s.columnId)).toEqual(["age"]));
    vi.unstubAllGlobals();
  });
});
