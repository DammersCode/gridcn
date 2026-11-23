import { expect } from "vitest";
import type { DataGridApi } from "../data-grid";
import { gridElement, rowAt } from "./scroll-origin.test-helper";

export const DETAIL = 120;
export const ROW = 36;

export const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Eight 150 px columns, the first pinned to the start and the last to the end. */
export const pinnedColumns = Array.from({ length: 8 }, (_, i) => ({
  id: `c${i}`,
  header: `Col ${i}`,
  accessorKey: "name" as const,
  type: "text" as const,
  width: 150,
  ...(i === 0 ? { pin: "start" as const } : i === 7 ? { pin: "end" as const } : {}),
}));

export async function toggleDetails(api: Pick<DataGridApi<unknown>, "actions">, ...rowIds: string[]) {
  for (const id of rowIds) api.actions.toggleDetail(id);
  await frame();
  await frame();
}

/** Top and height of `el` relative to the top of view row `viewRow`'s data part. */
export function boxFrom(viewRow: number, el: Element) {
  const box = el.getBoundingClientRect();
  return { top: Math.round(box.top - rowAt(viewRow).getBoundingClientRect().top), height: Math.round(box.height) };
}

export const all = (selector: string) => [...gridElement().querySelectorAll<HTMLElement>(selector)];

/** Asserts that no painted element overlaps an open detail row vertically. */
export function expectClearOfDetails(elements: readonly Element[]) {
  const details = all("[data-grid-detail]").map((el) => el.getBoundingClientRect());
  expect(details.length).toBeGreaterThan(0);
  for (const el of elements) {
    const box = el.getBoundingClientRect();
    for (const detail of details) expect(box.bottom <= detail.top + 0.5 || box.top >= detail.bottom - 0.5, `${el.outerHTML.slice(0, 120)} overlaps a detail row`).toBe(true);
  }
}
