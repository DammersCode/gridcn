import { page } from "vitest/browser";
import { beforeAll, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { mousePointerId } from "@/registry/default/blocks/data-grid/test/engine.test-helper";
import { dropLines, expectLineInScroller } from "@/registry/default/blocks/data-grid/test/drop-line.test-helper";
import { DataGridToolbar, DataGridFilterMenu } from "./data-grid-toolbar";
import "@/app/global.css";

type Row = { id: string; name: string; age: number };

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
] as const);

function renderGrid() {
  return render(
    <DataGridProvider data={[{ id: "r0", name: "Alice", age: 30 }]} columns={columns} getRowId={(r) => r.id}>
      <DataGridToolbar>
        <DataGridFilterMenu />
      </DataGridToolbar>
      <DataGridRoot className="h-[300px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

// The filter menu loads its drag code lazily; a cold load of it on a busy machine took longer than one test may run.
let pointerId = 1;
beforeAll(async () => {
  pointerId = await mousePointerId();
  await import("./sortable");
}, 60_000);

describe("DataGridFilterMenu drag landing indicator", { timeout: 60_000 }, () => {
  const rowElements = () => document.querySelectorAll("[data-grid-filter-row]");
  const indicators = () => [...document.querySelectorAll<HTMLElement>("[data-grid-filter-drop-indicator]")];
  const columnLabels = () => [...document.querySelectorAll<HTMLElement>('[role="combobox"][aria-label="Filter column"]')].map((c) => c.textContent);
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  };
  const pointer = (type: string, x: number, y: number, target: EventTarget = document) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y }));
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const gripOfRow = (i: number) => rowElements()[i]!.querySelector("[aria-label='Reorder filter']")!;

  async function renderTwoRows() {
    await renderGrid();
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByRole("button", { name: "Add filter" }).click();
    await expect.poll(() => rowElements().length).toBe(1);
    await page.getByRole("button", { name: "Add filter" }).click();
    await expect.poll(() => rowElements().length).toBe(2);
    document.querySelectorAll<HTMLElement>('[role="combobox"][aria-label="Filter column"]')[1]!.click();
    await page.getByRole("option", { name: "Age" }).click();
    await expect.poll(columnLabels).toEqual(["Name", "Age"]);
    // dnd-kit marks the drag handle once its lazy chunk mounts the sensor
    // in a full parallel run the first drag handle took more than 5 s to get its sensor
    await expect.poll(() => gripOfRow(0).hasAttribute("aria-roledescription"), { timeout: 30_000 }).toBe(true);
  }

  /** Presses the drag handle of row `from` and moves the pointer to `offset` px past the center of row `to`. */
  async function dragRow(from: number, to: number, offset: number) {
    const start = center(gripOfRow(from));
    const end = center(rowElements()[to]!);
    pointer("pointerdown", start.x, start.y, gripOfRow(from));
    for (let i = 1; i <= 6; i++) {
      pointer("pointermove", start.x, start.y + ((end.y + offset - start.y) * i) / 6);
      await frames(1);
    }
    return { x: end.x, y: end.y + offset };
  }

  it("shows one landing indicator after the target while dragging down, and removes it on drop", async () => {
    await renderTwoRows();
    const [, second] = [...rowElements()];
    const before = second!.getBoundingClientRect().toJSON();
    const end = await dragRow(0, 1, 4);
    await expect.poll(() => indicators().length).toBe(1);
    expect(dropLines()).toEqual(indicators());
    expect(second!.contains(indicators()[0]!)).toBe(true);
    // the rows stay in place before the drop
    expect(second!.getBoundingClientRect().toJSON()).toEqual(before);
    expect(indicators()[0]!.getBoundingClientRect().top).toBeGreaterThan(second!.getBoundingClientRect().top + second!.getBoundingClientRect().height / 2);
    pointer("pointerup", end.x, end.y);
    await expect.poll(columnLabels).toEqual(["Age", "Name"]);
    await expect.poll(() => indicators().length).toBe(0);
  });

  it.each([
    ["after the last row", 0, 1, 4],
    ["before the first row", 1, 0, -4],
  ] as const)("keeps the whole line inside the scrolling list %s", async (_name, from, to, offset) => {
    await renderTwoRows();
    const target = rowElements()[to]!;
    const end = await dragRow(from, to, offset);
    await expect.poll(() => indicators().filter((line) => target.contains(line)).length).toBe(1);
    expectLineInScroller(indicators()[0]!, target.closest<HTMLElement>('[role="list"]')!);
    pointer("pointerup", end.x, end.y);
    await expect.poll(columnLabels).toEqual(["Age", "Name"]);
  });

  it("puts the indicator before the target while dragging up", async () => {
    await renderTwoRows();
    const [first] = [...rowElements()];
    const end = await dragRow(1, 0, -4);
    await expect.poll(() => indicators().length).toBe(1);
    expect(first!.contains(indicators()[0]!)).toBe(true);
    expect(indicators()[0]!.getBoundingClientRect().top).toBeLessThan(first!.getBoundingClientRect().top + first!.getBoundingClientRect().height / 2);
    pointer("pointerup", end.x, end.y);
    await expect.poll(columnLabels).toEqual(["Age", "Name"]);
  });

  it("Escape removes the indicator and leaves the order unchanged", async () => {
    await renderTwoRows();
    const end = await dragRow(0, 1, 4);
    await expect.poll(() => indicators().length).toBe(1);
    gripOfRow(0).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => indicators().length).toBe(0);
    pointer("pointerup", end.x, end.y);
    await expect.poll(columnLabels).toEqual(["Name", "Age"]);
    await frames(6);
    expect(columnLabels()).toEqual(["Name", "Age"]);
    expect(page.getByRole("button", { name: "Add filter" }).query()).not.toBeNull();
  });

  it("pointercancel removes the indicator and leaves the order unchanged", async () => {
    await renderTwoRows();
    const end = await dragRow(0, 1, 4);
    await expect.poll(() => indicators().length).toBe(1);
    pointer("pointercancel", end.x, end.y);
    await expect.poll(() => indicators().length).toBe(0);
    await expect.poll(columnLabels).toEqual(["Name", "Age"]);
  });

  it("shows the landing indicator inside the group of a nested drag, hidden from assistive tech", async () => {
    await renderGrid();
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByRole("button", { name: "Add group" }).first().click();
    await expect.poll(() => rowElements().length).toBe(1);
    await page.getByRole("button", { name: "Add filter" }).nth(1).click();
    await expect.poll(() => rowElements().length).toBe(2);
    const group = document.querySelector("[data-grid-filter-group]")!;
    const [, second] = [...rowElements()];
    const end = await dragRow(0, 1, 4);
    await expect.poll(() => indicators().length).toBe(1);
    const indicator = indicators()[0]!;
    expect(group.contains(indicator)).toBe(true);
    expect(second!.contains(indicator)).toBe(true);
    expect(indicator).toHaveAttribute("aria-hidden", "true");
    expect(indicator.className).toContain("motion-safe:animate-in");
    pointer("pointerup", end.x, end.y);
    await expect.poll(() => indicators().length).toBe(0);
  });

  it("shows no indicator while the pointer is still over the dragged row", async () => {
    await renderTwoRows();
    const start = center(gripOfRow(0));
    pointer("pointerdown", start.x, start.y, gripOfRow(0));
    pointer("pointermove", start.x, start.y + 2);
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(3); // the lifted clone proves the drag started
    await frames(4);
    expect(indicators()).toHaveLength(0);
    pointer("pointerup", start.x, start.y + 2);
  });
});

describe("DataGridFilterMenu grip on touch", () => {
  // the live mouse pointer id, so the pointer capture that starts a dnd-kit drag accepts the synthetic event
  const touchAt = (target: EventTarget, type: string, point: { x: number; y: number }) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId, isPrimary: true, button: 0, clientX: point.x, clientY: point.y }));
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const grips = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Reorder filter"]')];
  type Point = { x: number; y: number };
  // dnd-kit marks the drag handle once its lazy chunk mounts the sensor
  const sensorReady = (grip: HTMLElement) =>
    grip.hasAttribute("aria-roledescription");
  // a touch drag starts after a 250 ms hold
  // the lazy chunk swaps the Sortable component, so re-query the drag handle
  const holdUntilLifted = async (grip: () => HTMLElement, at: Point) => {
    const wait = { timeout: 5000 };
    await expect.poll(() => sensorReady(grip()), wait).toBe(true);
    touchAt(grip(), "pointerdown", at);
    const lifted = () => grip().classList.contains("cursor-grabbing");
    await expect.poll(lifted, wait).toBe(true);
  };
  const columnLabels = () => [...document.querySelectorAll<HTMLElement>('[role="combobox"][aria-label="Filter column"]')].map((c) => c.textContent);

  it("keeps the browser from panning on the grip and reorders the filters with a held touch drag", async () => {
    await renderGrid();
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByRole("button", { name: "Add filter" }).click();
    await expect.poll(() => grips().length).toBe(1);
    await page.getByRole("button", { name: "Add filter" }).click();
    await expect.poll(() => grips().length).toBe(2);
    document.querySelectorAll<HTMLElement>('[role="combobox"][aria-label="Filter column"]')[1]!.click();
    await page.getByRole("option", { name: "Age" }).click();
    await expect.poll(columnLabels).toEqual(["Name", "Age"]);
    expect(grips().map((grip) => getComputedStyle(grip).touchAction)).toEqual(["none", "none"]);
    const from = center(grips()[1]!);
    await holdUntilLifted(() => grips()[1]!, from);
    const to = center(document.querySelectorAll("[data-grid-filter-row]")[0]!);
    for (let i = 1; i <= 6; i++) {
      touchAt(document, "pointermove", { x: from.x, y: from.y + ((to.y - 4 - from.y) * i) / 6 });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    touchAt(document, "pointerup", { x: from.x, y: to.y - 4 });
    await expect.poll(columnLabels).toEqual(["Age", "Name"]);
  });
});
