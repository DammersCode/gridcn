import { page, userEvent } from "vitest/browser";
import { afterAll, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

const load = vi.hoisted(() => ({ release: () => {}, requested: false }));

vi.mock("@/registry/default/blocks/data-grid/cell-types/select-editor", async (importOriginal) => {
  load.requested = true;
  await new Promise<void>((resolve) => (load.release = resolve));
  return importOriginal();
});

type Row = { id: string; status: string };
const columns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: [{ value: "o", label: "Open" }, "Done"] } }] as const);
const statusCells = () => document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="status"]');
const cellAt = (row: number) => statusCells()[row]!;

const readOnlyColumns = defineColumns<Row>()([{ ...columns[0], readOnly: true }] as const);

async function mount({ readOnly = false, cols = columns }: { readOnly?: boolean; cols?: typeof columns | typeof readOnlyColumns } = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <>
      <DataGrid ref={apiRef} defaultData={[{ id: "r0", status: "o" }, { id: "r1", status: "Done" }]} columns={cols} readOnly={readOnly} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />
      <button type="button">after</button>
    </>,
  );
  return () => apiRef.current!.store.getState();
}

// in order: the chunk stays unrequested until an editable select cell mounts, and pending until the last test releases it
describe("select editor load", { shuffle: false }, () => {
  // a chunk still pending when the file ends asks the closed runner to resolve the mock and fails the whole run
  afterAll(() => load.release());

  it("never requests the editor chunk for a read-only grid or a read-only select column", async () => {
    // the cell render schedules the chunk through requestIdleCallback, so a rendered cell has made its choice; WebKit lacks it and uses a timer
    const scheduled = typeof requestIdleCallback === "function" ? vi.spyOn(window, "requestIdleCallback") : undefined;
    try {
      await mount({ readOnly: true });
      await expect.poll(() => statusCells().length).toBe(2);
      await mount({ cols: readOnlyColumns });
      await expect.poll(() => statusCells().length).toBe(4);
      if (scheduled) expect(scheduled).not.toHaveBeenCalled();
      expect(load.requested).toBe(false);
    } finally {
      scheduled?.mockRestore();
    }
  });

  it("requests the editor chunk once a select cell mounts, before any edit", async () => {
    const state = await mount();
    // the request waits for an idle period, which a loaded machine can hold off past the 1 s poll default
    await expect.poll(() => load.requested, { timeout: 10_000 }).toBe(true);
    expect(state().editing).toBeNull();
  });

  it("shows the label as busy while the chunk loads and ends the edit on Escape", async () => {
    const state = await mount();
    await userEvent.dblClick(cellAt(0));
    await expect.poll(() => state().editing).not.toBeNull();
    expect(cellAt(0).textContent).toContain("Open");
    expect(cellAt(0).querySelector('[aria-busy="true"]')).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => state().editing).toBeNull();
  });

  it("ends the edit when a click moves to another cell while the chunk loads", async () => {
    const state = await mount();
    await userEvent.dblClick(cellAt(0));
    await expect.poll(() => state().editing).not.toBeNull();
    await userEvent.click(cellAt(1));
    await expect.poll(() => state().editing).toBeNull();
    expect(state().activeCell?.row).toBe(1);
  });

  it("ends the edit when Tab leaves the cell while the chunk loads, and opens the list on the next edit", async () => {
    const state = await mount();
    await userEvent.dblClick(cellAt(0));
    await expect.poll(() => state().editing).not.toBeNull();
    await userEvent.keyboard("{Tab}");
    await expect.poll(() => state().editing).toBeNull();
    load.release();
    await userEvent.dblClick(cellAt(0));
    await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
  });
});
