import { userEvent } from "vitest/browser";
import { afterAll, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, defineColumns, useDataGridSortState, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridSortList } from "./data-grid-sort-list";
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

async function openMenu() {
  await render(
    <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(r) => r.id} defaultSortState={applied}>
      <DataGridSortList />
      <SortProbe />
    </DataGridProvider>,
  );
  await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Sorts"]')!);
  await expect.poll(() => document.querySelector("[data-grid-sort-list]")).not.toBeNull();
}

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-grid-sort-row]")];
const grip = (row: HTMLElement) => row.querySelector<HTMLElement>('[aria-label="Reorder sort"]')!;

describe("DataGridSortList before its drag code loads", () => {
  it("shows the applied sorts, and the grip keys reorder and remove them", async () => {
    await openMenu();
    expect(document.querySelector("[data-grid-sort-list] [aria-busy]")).toBeNull();
    expect(rows()).toHaveLength(2);
    grip(rows()[0]!).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => latest.map((s) => s.columnId)).toEqual(["age", "name"]);
    await expect.poll(() => document.activeElement === grip(rows()[1]!)).toBe(true);
    await userEvent.keyboard("{Delete}");
    await expect.poll(() => latest.map((s) => s.columnId)).toEqual(["age"]);
  });

  it("keeps the focused grip and the popup size when the drag code arrives", async () => {
    await openMenu();
    const handle = grip(rows()[1]!);
    handle.focus();
    // The popup scales in on open; measure its settled box.
    // Scroll-driven animations (scroll-fade) never finish; wait for the time-based ones only.
    await Promise.all(document.getAnimations().filter((animation) => animation.timeline instanceof DocumentTimeline).map((animation) => animation.finished));
    const box = document.querySelector("[data-grid-sort-list]")!.getBoundingClientRect();
    chunk.release();
    await import("./sortable");
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(handle.isConnected).toBe(true);
    expect(document.activeElement).toBe(handle);
    const after = document.querySelector("[data-grid-sort-list]")!.getBoundingClientRect();
    expect([after.width, after.height]).toEqual([box.width, box.height]);
  });
});
