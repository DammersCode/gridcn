import { userEvent } from "vitest/browser";
import { afterAll, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, useDataGridFilterState, type ColumnDef, type FilterNode } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridFilterMenu } from "./filter-menu";
import "@/app/global.css";

const chunk = vi.hoisted(() => {
  let release = () => {};
  const loaded = new Promise<void>((resolve) => (release = resolve));
  return { loaded, release: () => release() };
});

// Holds the drag code of the rows until a test releases it.
vi.mock("./sortable", async (importOriginal) => {
  await chunk.loaded;
  return importOriginal();
});

afterAll(async () => {
  chunk.release();
  await import("./sortable");
});

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "text" }];
const applied: FilterNode[] = [
  { columnId: "name", operator: "contains", value: "a" },
  { columnId: "name", operator: "contains", value: "b" },
];

let latest: readonly FilterNode[] = [];
function FilterProbe() {
  latest = useDataGridFilterState();
  return null;
}

async function openMenu() {
  await render(
    <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id} defaultFilterState={applied}>
      <DataGridFilterMenu />
      <FilterProbe />
    </DataGridProvider>,
  );
  await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
  await expect.poll(() => document.querySelector("[data-grid-filter-menu]")).not.toBeNull();
}

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-grid-filter-row]")];
const valueInput = (row: HTMLElement) => row.querySelector<HTMLInputElement>("[data-grid-filter-value] input")!;
const values = () => latest.map((node) => ("value" in node ? node.value : null));

describe("DataGridFilterMenu before its drag code loads", () => {
  it("shows the applied filters, and the grip keys reorder and remove them", async () => {
    await openMenu();
    expect(document.querySelector("[data-grid-filter-menu] [aria-busy]")).toBeNull();
    expect(rows().map((row) => valueInput(row).value)).toEqual(["a", "b"]);
    rows()[0]!.querySelector<HTMLElement>('[aria-label="Reorder filter"]')!.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(values).toEqual(["b", "a"]);
    await expect.poll(() => document.activeElement === rows()[1]!.querySelector('[aria-label="Reorder filter"]')).toBe(true);
    await userEvent.keyboard("{Delete}");
    await expect.poll(values).toEqual(["b"]);
  });

  it("keeps the focused value input, its draft, and the popup size when the drag code arrives", async () => {
    await openMenu();
    const input = valueInput(rows()[0]!);
    await userEvent.click(input);
    await userEvent.keyboard("xy");
    // The popup scales in on open; measure its settled box.
    // Scroll-driven animations (scroll-fade) never finish; wait for the time-based ones only.
    await Promise.all(document.getAnimations().filter((animation) => animation.timeline instanceof DocumentTimeline).map((animation) => animation.finished));
    const box = document.querySelector("[data-grid-filter-menu]")!.getBoundingClientRect();
    chunk.release();
    await import("./sortable");
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(input.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("axy");
    const after = document.querySelector("[data-grid-filter-menu]")!.getBoundingClientRect();
    expect([after.width, after.height]).toEqual([box.width, box.height]);
  });
});
