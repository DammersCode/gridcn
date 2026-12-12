import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "./data-grid";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("renders the error bar outside the grid and leaves no scroll listener or resize observer behind", () => {
  const observing = new Set<object>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {
        observing.add(this);
      }
      unobserve() {}
      disconnect() {
        observing.delete(this);
      }
    },
  );
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const scrollCalls = (spy: typeof add) => spy.mock.calls.filter(([type]) => type === "scroll").length;
  for (let i = 0; i < 3; i++) {
    const { unmount } = render(
      <DataGridProvider data={[{ id: "a", name: "Ann" }]} columns={columns} getRowId={(row) => row.id}>
        <DataGridRoot aria-label="People" error={new Error("offline")} />
      </DataGridProvider>,
    );
    expect(document.querySelector("[data-grid-error-state]")).not.toBeNull();
    expect(document.querySelector('[role="grid"] [data-grid-error-state]')).toBeNull();
    unmount();
  }
  expect(scrollCalls(add)).toBeGreaterThan(0);
  expect(scrollCalls(remove)).toBe(scrollCalls(add));
  expect(observing.size).toBe(0);
});
