import { page, userEvent } from "vitest/browser";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import "@/app/global.css";
import { clipboardEvent } from "./engine.test-helper";

type Row = { id: string; name: string };

const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, name: `Person ${i}` }));
const columns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 180 }];

describe("error state", () => {
  it("shows a message and a Retry button over zero rows, and the empty state stays hidden", async () => {
    const onRetry = vi.fn();
    await render(
      <div style={{ height: 300, width: 500 }}>
        <DataGrid data={[]} columns={columns} getRowId={(r: Row) => r.id} className="h-72" error={new Error("down")} onRetry={onRetry} />
      </div>,
    );
    await expect.element(page.getByText("Could not load rows.")).toBeInTheDocument();
    expect(document.querySelector("[data-grid-empty-state]")).toBeNull();
    await page.getByRole("button", { name: "Retry" }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the rows visible and shows the bar when rows are present", async () => {
    await render(
      <div style={{ height: 300, width: 500 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r: Row) => r.id} className="h-72" error="boom" />
      </div>,
    );
    await expect.element(page.getByText("Person 0")).toBeInTheDocument();
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("boom");
    expect(page.getByRole("button", { name: "Retry" }).elements()).toHaveLength(0);
  });

  it("errorState replaces the built-in, as a node or a function with the retry", async () => {
    const onRetry = vi.fn();
    await render(
      <div style={{ height: 300, width: 500 }}>
        <DataGrid
          data={[]}
          columns={columns}
          getRowId={(r: Row) => r.id}
          className="h-72"
          error={new Error("x")}
          onRetry={onRetry}
          errorState={({ retry }) => (
            <button type="button" onClick={retry}>
              Try again
            </button>
          )}
        />
      </div>,
    );
    await page.getByRole("button", { name: "Try again" }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("an undefined or null error means no error state", async () => {
    await render(
      <div style={{ height: 300, width: 500 }}>
        <DataGrid data={makeRows(2)} columns={columns} getRowId={(r: Row) => r.id} className="h-72" error={null} />
      </div>,
    );
    expect(document.querySelector("[data-grid-error-state]")).toBeNull();
  });

  it("a server filter with no result shows the filtered reason, not no-data", async () => {
    await render(
      <div style={{ height: 300, width: 500 }}>
        <DataGrid
          data={[]}
          columns={columns}
          getRowId={(r: Row) => r.id}
          className="h-72"
          filterMode="server"
          defaultFilterState={[{ filterId: "f", columnId: "name", operator: "equals", value: "zzz" }]}
          emptyState={({ reason }) => <span>{reason}</span>}
        />
      </div>,
    );
    await expect.element(page.getByText("filtered")).toBeInTheDocument();
  });

  describe("over loaded rows", () => {
    type Wide = Row & { city: string };
    const wideColumns = defineColumns<Wide>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160, pin: "start" },
      { id: "city", header: "City", accessorKey: "city", type: "text", width: 260 },
    ]);
    const wideRows: Wide[] = makeRows(20).map((row, i) => ({ ...row, city: `City ${i}` }));
    afterEach(() => document.documentElement.classList.remove("dark"));

    function ErrorGrid({ pinnedRow, density }: { pinnedRow: boolean; density: "compact" | undefined }) {
      const pinned = useDataGridPinnedRows({ topRows: pinnedRow ? [{ id: "top", name: "Top total", city: "All" }] : [] });
      return <DataGrid data={wideRows} columns={wideColumns} plugins={[pinned.plugin]} getRowId={(r) => r.id} className="h-72" density={density} error={new Error("down")} onRetry={() => {}} />;
    }

    it.each([
      ["default density", false, false, undefined],
      ["compact density", false, false, "compact"],
      ["a pinned-top row", true, false, undefined],
      ["the dark theme", false, true, undefined],
    ] as const)("with %s, the bar covers no row and a row-0 cell takes the pointer", async (_case, pinnedRow, dark, density) => {
      if (dark) document.documentElement.classList.add("dark");
      await render(
        <div style={{ height: 300, width: 500 }}>
          <ErrorGrid pinnedRow={pinnedRow} density={density} />
        </div>,
      );
      await expect.element(page.getByText("City 0")).toBeInTheDocument();
      const barRow = document.querySelector<HTMLElement>('[role="row"]:has([data-grid-error-state])')!;
      // rows scroll under the bar, so it must not let them show through
      expect.soft(getComputedStyle(barRow).backgroundColor, "the bar's background").not.toMatch(/rgba\(|transparent|\/ 0?\.\d/);
      const bar = barRow.getBoundingClientRect();
      for (const row of document.querySelectorAll<HTMLElement>('[role="row"]:not(:has([data-grid-error-state]))')) {
        const box = row.getBoundingClientRect();
        expect.soft(box.bottom <= bar.top + 0.5 || box.top >= bar.bottom - 0.5, `${row.textContent} overlaps the bar`).toBe(true);
      }
      for (const text of ["Person 0", "City 0"]) {
        const cell = page.getByRole("gridcell", { name: text }).element();
        const box = cell.getBoundingClientRect();
        expect.soft(cell.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), `${text} takes the pointer`).toBe(true);
      }
    });

    const pressKeys = (keys: string) => async (_target: HTMLElement | SVGElement) => {
      await userEvent.keyboard(keys);
      return false;
    };
    // the grid cancels a cut or paste it takes, before any async work
    const fireClipboard = (type: "cut" | "paste") => async (target: HTMLElement | SVGElement) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "Pasted");
      return !target.dispatchEvent(clipboardEvent(type, clipboardData));
    };
    const inputs = [
      ["Delete", pressKeys("{Delete}")],
      ["Backspace", pressKeys("{Backspace}")],
      ["a letter", pressKeys("x")],
      ["F2", pressKeys("{F2}")],
      ["a cut", fireClipboard("cut")],
      ["a paste", fireClipboard("paste")],
    ] as const;
    it.each(inputs.flatMap(([name, act]) => [[name, act, "Retry", false], [name, act, "the active cell", true]] as const))(
      "%s on %s: the grid takes it only from the cell",
      async (_case, act, on, takes) => {
        const onDataChange = vi.fn();
        await render(
          <div style={{ height: 300, width: 500 }}>
            <DataGrid data={wideRows} columns={wideColumns} getRowId={(r: Wide) => r.id} className="h-72" error={new Error("down")} onRetry={() => {}} onDataChange={onDataChange} />
          </div>,
        );
        const cell = page.getByRole("gridcell", { name: "City 1" }).element();
        await userEvent.click(cell);
        await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
        const target = on === "Retry" ? page.getByRole("button", { name: "Retry" }).element() : cell;
        target.focus();
        const cancelled = await act(target);
        await expect.poll(() => cancelled || document.querySelector("[data-editing]") !== null || onDataChange.mock.calls.length > 0).toBe(takes);
      },
    );

    it("Shift+Tab from Retry returns to the active cell, and Tab leaves the grid", async () => {
      await render(
        <div style={{ height: 300, width: 500 }}>
          <DataGrid data={wideRows} columns={wideColumns} getRowId={(r: Wide) => r.id} className="h-72" error={new Error("down")} onRetry={() => {}} />
          <input aria-label="after" />
        </div>,
      );
      const cell = page.getByRole("gridcell", { name: "City 1" }).element();
      await userEvent.click(cell);
      await userEvent.tab();
      const retry = page.getByRole("button", { name: "Retry" }).element();
      expect(document.activeElement).toBe(retry);
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(cell);
      retry.focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(page.getByLabelText("after").element());
    });

    it("grows with a custom errorState taller than a compact row, so its button shows in full", async () => {
      await render(
        <div style={{ height: 300, width: 500 }}>
          <DataGrid
            data={wideRows}
            columns={wideColumns}
            getRowId={(r: Wide) => r.id}
            className="h-72"
            density="compact"
            error={new Error("down")}
            errorState={({ retry }) => (
              <div className="flex flex-col items-center gap-1 py-2">
                <span>The server is down.</span>
                <button type="button" className="h-8 px-3" onClick={retry}>
                  Reload
                </button>
              </div>
            )}
            onRetry={() => {}}
          />
        </div>,
      );
      const button = page.getByRole("button", { name: "Reload" }).element();
      await expect.poll(() => {
        const bar = document.querySelector('[role="row"]:has([data-grid-error-state])')!.getBoundingClientRect();
        const box = button.getBoundingClientRect();
        const row0 = page.getByRole("gridcell", { name: "City 0" }).element().getBoundingClientRect();
        return box.top >= bar.top && box.bottom <= bar.bottom && row0.top >= bar.bottom - 0.5;
      }).toBe(true);
      const box = button.getBoundingClientRect();
      expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(button);
    });

    it("keeps the rows of a scrolled grid in place when the error shows and clears", async () => {
      const set = { error: (_error: unknown) => {} };
      function Toggle() {
        const [error, setError] = useState<unknown>(null);
        set.error = setError;
        return <DataGrid data={wideRows} columns={wideColumns} getRowId={(r: Wide) => r.id} className="h-72" error={error} onRetry={() => {}} />;
      }
      await render(
        <div style={{ height: 300, width: 500 }}>
          <Toggle />
        </div>,
      );
      const grid = page.getByRole("grid").element();
      grid.scrollTop = 200;
      const topOf = () => page.getByRole("gridcell", { name: "City 10" }).element().getBoundingClientRect().top;
      await expect.poll(topOf).toBeGreaterThan(0);
      const before = topOf();
      set.error(new Error("down"));
      await expect.element(page.getByRole("alert")).toBeInTheDocument();
      await expect.poll(topOf).toBeCloseTo(before, 0);
      set.error(null);
      await expect.poll(() => document.querySelector("[data-grid-error-state]")).toBeNull();
      await expect.poll(topOf).toBeCloseTo(before, 0);
    });
  });

  describe("focus after Retry", () => {
    function RetryHarness() {
      const [error, setError] = useState<unknown>(new Error("down"));
      return (
        <div style={{ height: 300, width: 500 }}>
          <input aria-label="elsewhere" />
          <DataGrid data={makeRows(5)} columns={columns} getRowId={(r: Row) => r.id} className="h-72" error={error} onRetry={() => setTimeout(() => setError(null), 50)} />
        </div>
      );
    }

    it("moves focus to the grid when the focused Retry button unmounts", async () => {
      await render(<RetryHarness />);
      await page.getByRole("button", { name: "Retry" }).click();
      await vi.waitFor(() => expect(document.querySelector("[data-grid-error-state]")).toBeNull());
      const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
      expect(grid.contains(document.activeElement)).toBe(true);
    });

    it("moves focus to the grid when a button of a custom errorState unmounts focused", async () => {
      function CustomHarness() {
        const [error, setError] = useState<unknown>(new Error("down"));
        return (
          <div style={{ height: 300, width: 500 }}>
            <DataGrid
              data={makeRows(5)}
              columns={columns}
              getRowId={(r: Row) => r.id}
              className="h-72"
              error={error}
              onRetry={() => setTimeout(() => setError(null), 50)}
              errorState={({ retry }) => (
                <button type="button" onClick={retry}>
                  Try again
                </button>
              )}
            />
          </div>
        );
      }
      await render(<CustomHarness />);
      await page.getByRole("button", { name: "Try again" }).click();
      await vi.waitFor(() => expect(document.querySelector("[data-grid-error-state]")).toBeNull());
      const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
      expect(grid.contains(document.activeElement)).toBe(true);
    });

    it("leaves focus where it is when the user moved it before the bar went away", async () => {
      await render(<RetryHarness />);
      await page.getByRole("button", { name: "Retry" }).click();
      await page.getByLabelText("elsewhere").click();
      await vi.waitFor(() => expect(document.querySelector("[data-grid-error-state]")).toBeNull());
      expect(document.activeElement).toBe(page.getByLabelText("elsewhere").element());
    });
  });
});
