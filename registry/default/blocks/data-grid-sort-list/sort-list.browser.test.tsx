import { useState } from "react";
import { page, userEvent } from "vitest/browser";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns, useDataGridActions, type ServerSpec, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridToolbar, DataGridColumnsMenu } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { DataGridSortList, type DataGridSortListClassNames } from "./data-grid-sort-list";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply
import "@/app/global.css";
import { mousePointerId } from "@/registry/default/blocks/data-grid/test/engine.test-helper";
import { dropLines, expectLineInScroller } from "@/registry/default/blocks/data-grid/test/drop-line.test-helper";
import { untilStable } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";

type Row = { id: string; name: string; age: number };

function makeRows(): Row[] {
  return [
    { id: "r0", name: "Carol", age: 25 },
    { id: "r1", name: "Alice", age: 40 },
    { id: "r2", name: "Bob", age: 30 },
  ];
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100 },
] as const);

function renderGrid(rows: Row[] = makeRows(), enableMultiSort?: boolean) {
  return render(
    <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} enableMultiSort={enableMultiSort}>
      <DataGridToolbar>
        <DataGridSortList />
      </DataGridToolbar>
      <DataGridRoot className="h-[300px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

/** Adds the columns menu alongside the sort list, so a test can hide a sorted column mid-flow. */
function renderGridWithColumnsMenu(rows: Row[] = makeRows()) {
  return render(
    <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
      <DataGridToolbar>
        <DataGridSortList />
        <DataGridColumnsMenu />
      </DataGridToolbar>
      <DataGridRoot className="h-[300px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

function nameCellsInOrder(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')].map((c) => c.textContent ?? "");
}

async function openSortMenu() {
  await page.getByRole("button", { name: "Sorts" }).click();
  await page.getByRole("button", { name: "Add sort" }).click();
}

describe("DataGridSortList", () => {
  it("opens with the keyboard, moves the focus into the panel, and shows the rows of the applied sorts", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} defaultSortState={[{ columnId: "name", direction: "asc" }]}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    document.querySelector<HTMLElement>('button[aria-label="Sorts"]')!.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelectorAll("[data-grid-sort-row]").length).toBe(1);
    // the popover moves focus in after its open frame, which can land after the rows render
    await expect.poll(() => document.activeElement?.closest("[data-grid-sort-list]")).not.toBeNull();
  });

  it("the open direction list sits inside a region for axe", async () => {
    await render(
      <main>
        <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
          <DataGridToolbar>
            <DataGridSortList />
          </DataGridToolbar>
        </DataGridProvider>
      </main>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await page.getByRole("button", { name: "Add sort" }).click();
    await page.getByRole("combobox", { name: "Sort direction" }).click();
    await expect.element(page.getByRole("option", { name: "Descending" })).toBeVisible();
    const results = await axe.run(document.body, { runOnly: ["region"] });
    expect(results.violations.map((v) => `${v.id}:${v.nodes.length}`)).toEqual([]);
  });

  it("adding a sort orders the visible rows ascending by default", async () => {
    await renderGrid();
    await openSortMenu();
    await expect.poll(() => nameCellsInOrder()).toEqual(["Alice", "Bob", "Carol"]);
  });

  it("hides Add sort once a sort exists when enableMultiSort is false, and moves focus to the new row", async () => {
    await renderGrid(makeRows(), false);
    await openSortMenu();
    await expect.element(page.getByRole("button", { name: "Add sort" })).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement?.closest('[role="list"]')).not.toBeNull();
  });

  it("toggling direction to descending reverses the view order", async () => {
    await renderGrid();
    await openSortMenu();
    await expect.poll(() => nameCellsInOrder()).toEqual(["Alice", "Bob", "Carol"]);

    await page.getByRole("combobox", { name: "Sort direction" }).click();
    await page.getByRole("option", { name: "Descending" }).click();
    await expect.poll(() => nameCellsInOrder()).toEqual(["Carol", "Bob", "Alice"]);
  });

  it("Backspace and Delete on the focused grip remove that sort row", async () => {
    await renderGrid();
    await openSortMenu(); // row 0: name
    await page.getByRole("button", { name: "Add sort" }).click(); // row 1: age
    let grips = document.querySelectorAll<HTMLElement>('[aria-label="Reorder sort"]');
    expect(grips.length).toBe(2);

    grips[0]!.focus();
    await userEvent.keyboard("{Backspace}");
    await expect.poll(() => document.querySelectorAll('[aria-label="Reorder sort"]').length).toBe(1);
    await expect
      .poll(() => document.querySelector<HTMLElement>('[aria-label="Sort column"]')?.textContent)
      .toContain("Age"); // the name row is gone, age remains

    grips = document.querySelectorAll<HTMLElement>('[aria-label="Reorder sort"]');
    grips[0]!.focus();
    await userEvent.keyboard("{Delete}");
    await expect.poll(() => document.querySelectorAll('[aria-label="Reorder sort"]').length).toBe(0);
  });

  it("switching a row's column is a prop update, not a remount: the trigger keeps its DOM node and focus", async () => {
    await renderGrid();
    await openSortMenu();
    const trigger = document.querySelector<HTMLElement>('[aria-label="Sort column"]')!;
    await userEvent.click(trigger);
    await page.getByRole("option", { name: "Age" }).click();

    const after = document.querySelector<HTMLElement>('[aria-label="Sort column"]')!;
    // a key that changes with the column (e.g. columnId) remounts the row and drops the select's focus
    expect(after).toBe(trigger);
    await expect.poll(() => after.textContent).toContain("Age");
    await expect.poll(() => document.activeElement === after).toBe(true);
  });

  it("reordering two sorts via ArrowUp on the grip changes precedence and the view order", async () => {
    await renderGrid();
    await openSortMenu();
    // second row: age descending
    await page.getByRole("button", { name: "Add sort" }).click();
    const columnTriggers = document.querySelectorAll<HTMLElement>('[aria-label="Sort column"]');
    columnTriggers[1]!.click();
    await page.getByRole("option", { name: "Age" }).click();
    const directionTriggers = document.querySelectorAll<HTMLElement>('[aria-label="Sort direction"]');
    directionTriggers[1]!.click();
    await page.getByRole("option", { name: "Descending" }).click();

    // precedence: name asc, then age desc -> alphabetical order wins (no ties on name here)
    await expect.poll(() => nameCellsInOrder()).toEqual(["Alice", "Bob", "Carol"]);

    // move the age-desc row (2nd drag handle) up so it takes precedence over name-asc
    const grips = document.querySelectorAll<HTMLElement>('[aria-label="Reorder sort"]');
    expect(grips.length).toBe(2);
    grips[1]!.focus();
    await userEvent.keyboard("{ArrowUp}");

    // precedence now: age desc first -> Alice (40), Bob (30), Carol (25)
    await expect.poll(() => nameCellsInOrder()).toEqual(["Alice", "Bob", "Carol"]);
    // the store round-tripped the new order: age is now sorts[0] (trigger shows the resolved "Age" label)
    await expect
      .poll(() => document.querySelectorAll<HTMLElement>('[aria-label="Sort column"]')[0]?.textContent)
      .toContain("Age");
  });

  it("a reorder moves the row elements and a column change keeps them, so no row blanks or swaps its values", async () => {
    await renderGrid();
    await openSortMenu();
    await page.getByRole("button", { name: "Add sort" }).click();
    const rows = () => [...document.querySelectorAll("[data-grid-sort-row]")];
    const [first, second] = rows();
    document.querySelectorAll<HTMLElement>("[aria-label=\"Sort column\"]")[1]!.click();
    await page.getByRole("option", { name: "Age" }).click();
    await expect.poll(() => rows()[1]?.textContent).toContain("Age");
    expect(rows()[1]).toBe(second);

    document.querySelectorAll<HTMLElement>("[aria-label=\"Reorder sort\"]")[1]!.focus();
    await userEvent.keyboard("{ArrowUp}");

    await expect.poll(() => rows()[0]?.textContent).toContain("Age");
    expect(rows()[0]).toBe(second);
    expect(rows()[1]).toBe(first);
  });

  it("ArrowUp on the grip keeps focus on the moved row's grip and announces the new position", async () => {
    await renderGrid();
    await openSortMenu();
    await page.getByRole("button", { name: "Add sort" }).click();
    const columnTriggers = document.querySelectorAll<HTMLElement>('[aria-label="Sort column"]');
    columnTriggers[1]!.click();
    await page.getByRole("option", { name: "Age" }).click();

    const grips = document.querySelectorAll<HTMLElement>('[aria-label="Reorder sort"]');
    const ageGrip = grips[1]!;
    ageGrip.focus();
    await userEvent.keyboard("{ArrowUp}");

    // focus follows the moved row: the same logical (age) row's drag handle is now first and still focused.
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Reorder sort");
    const gripsAfter = document.querySelectorAll<HTMLElement>('[aria-label="Reorder sort"]');
    expect(document.activeElement).toBe(gripsAfter[0]);

    // live region announced the move.
    await expect.element(page.getByText(/Age sort moved to position 1 of 2/)).toBeInTheDocument();
  });

  it("removing the focused row's sort moves focus to the next row's grip", async () => {
    await renderGrid();
    await openSortMenu();
    await page.getByRole("button", { name: "Add sort" }).click();
    await expect.poll(() => document.querySelectorAll('[aria-label="Sort column"]').length).toBe(2);

    const removeButtons = document.querySelectorAll<HTMLElement>('[aria-label="Remove sort"]');
    removeButtons[0]!.click();

    await expect.poll(() => document.querySelectorAll('[aria-label="Sort column"]').length).toBe(1);
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Reorder sort");
  });

  it("removing a sort drops it from the list and its ordering effect", async () => {
    await renderGrid();
    await openSortMenu();
    await expect.poll(() => nameCellsInOrder()).toEqual(["Alice", "Bob", "Carol"]);
    await page.getByRole("button", { name: "Remove sort" }).click();
    // original row-major order restored (Carol, Alice, Bob) once the only sort is removed
    await expect.poll(() => nameCellsInOrder()).toEqual(["Carol", "Alice", "Bob"]);
    await expect.element(page.getByText("No sorts applied.")).toBeInTheDocument();
  });

  it("removing the only sort moves focus to the Add sort button", async () => {
    await renderGrid();
    await openSortMenu();
    await page.getByRole("button", { name: "Remove sort" }).click();
    await expect.poll(() => document.activeElement?.textContent).toContain("Add sort");
  });

  it("clear all removes every sort row at once", async () => {
    await renderGrid();
    await openSortMenu();
    await page.getByRole("button", { name: "Add sort" }).click();
    await expect.poll(() => document.querySelectorAll('[aria-label="Sort column"]').length).toBe(2);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.element(page.getByText("No sorts applied.")).toBeInTheDocument();
    await expect.poll(() => document.querySelectorAll('[aria-label="Sort column"]').length).toBe(0);
  });

  it("shows a count badge matching the number of applied sorts", async () => {
    await renderGrid();
    expect(document.querySelector(gridAttrSelector("sortCount"))).toBeNull();
    await openSortMenu();
    await expect.poll(() => document.querySelector(gridAttrSelector("sortCount"))?.textContent).toBe("1");
    await page.getByRole("button", { name: "Add sort" }).click();
    await expect.poll(() => document.querySelector(gridAttrSelector("sortCount"))?.textContent).toBe("2");
  });

  it("allColumns lists hidden columns so they can be sorted through the menu", async () => {
    const hiddenAgeColumns = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
      { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100, hidden: true },
    ] as const);
    await render(
      <DataGridProvider data={makeRows()} columns={hiddenAgeColumns} getRowId={(r) => r.id}>
        <DataGridToolbar>
          <DataGridSortList allColumns />
        </DataGridToolbar>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await page.getByRole("button", { name: "Add sort" }).click();
    const columnTriggers = document.querySelectorAll<HTMLElement>('[aria-label="Sort column"]');
    columnTriggers[0]!.click();
    await page.getByRole("option", { name: "Age" }).click();
    await expect.poll(() => document.querySelector('[aria-label="Sort column"]')?.textContent).toContain("Age");
    // the hidden column's sort is applied: age asc -> Carol (25), Bob (30), Alice (40)
    await expect.poll(() => nameCellsInOrder()).toEqual(["Carol", "Bob", "Alice"]);
  });

  it("by default the column select lists only visible columns", async () => {
    const hiddenAgeColumns = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
      { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100, hidden: true },
    ] as const);
    await render(
      <DataGridProvider data={makeRows()} columns={hiddenAgeColumns} getRowId={(r) => r.id}>
        <DataGridToolbar>
          <DataGridSortList />
        </DataGridToolbar>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await page.getByRole("button", { name: "Add sort" }).click();
    const columnTriggers = document.querySelectorAll<HTMLElement>('[aria-label="Sort column"]');
    columnTriggers[0]!.click();
    await expect
      .poll(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.textContent))
      .toEqual(["Name"]);
  });

  it("hiding a sorted column removes it from the row's own select without landing a null columnId", async () => {
    await renderGridWithColumnsMenu();
    await openSortMenu();
    const columnTriggers = document.querySelectorAll<HTMLElement>('[aria-label="Sort column"]');
    columnTriggers[0]!.click();
    await page.getByRole("option", { name: "Age" }).click();
    await expect.poll(() => document.querySelector('[aria-label="Sort column"]')?.textContent).toContain("Age");

    // opening the Columns menu closes (unmounts) the Sorts popover — Base UI dismisses a popover
    // once focus moves to another top-level overlay — so the column-hide + reopen happen as two steps.
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Age" }).click();
    await userEvent.keyboard("{Escape}"); // close the (still-open) checkbox dropdown before reopening Sorts

    // the grid survives hiding its only sorted column — no crash from a stale sort spec.
    await expect.poll(() => document.querySelectorAll('[role="gridcell"]').length).toBeGreaterThan(0);

    // reopen Sorts: the row keeps its real columnId and resolves the hidden column's label
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(() => document.querySelector('[aria-label="Sort column"]')?.textContent).toContain("Age");
  });

  it("a sort restored on a hidden column renders its label without allColumns", async () => {
    const hiddenAgeColumns = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
      { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100, hidden: true },
    ] as const);
    await render(
      <DataGridProvider data={makeRows()} columns={hiddenAgeColumns} getRowId={(r) => r.id} sortState={[{ columnId: "age", direction: "asc" }]} onSortStateChange={() => {}}>
        <DataGridToolbar>
          <DataGridSortList />
        </DataGridToolbar>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(() => document.querySelector('[aria-label="Sort column"]')?.textContent).toContain("Age");
  });
});

describe("DataGridSortList under a pivot", () => {
  type Sale = { id: string; region: string; year: number; amount: number };
  const saleColumns = defineColumns<Sale>()([
    { id: "region", header: "Region", accessorKey: "region", type: "text", width: 120 },
    { id: "year", header: "Year", accessorKey: "year", type: "number", width: 100 },
    { id: "amount", header: "Amount", accessorKey: "amount", type: "number", width: 100, aggregate: "sum" },
  ] as const);
  const sales: Sale[] = [
    { id: "s0", region: "EU", year: 2024, amount: 1 },
    { id: "s1", region: "US", year: 2025, amount: 2 },
  ];
  const generatedHeaders = () => [...document.querySelectorAll<HTMLElement>('[role="columnheader"][data-column-id^="__pivot:"]')].map((header) => header.textContent);
  const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent);

  it("offers the groupBy column and the named pivot column, never a generated column, and orders the generated columns by the pivot column's sort", async () => {
    await render(
      <DataGridProvider data={sales} columns={saleColumns} getRowId={(row) => row.id} groupBy={["region"]} defaultPivot={{ columnIds: ["year"] }}>
        <DataGridToolbar>
          <DataGridSortList />
        </DataGridToolbar>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await expect.poll(generatedHeaders).toEqual(["2024", "2025"]);
    await openSortMenu();
    document.querySelector<HTMLElement>('[aria-label="Sort column"]')!.click();
    await expect.poll(options).toEqual(["Region", "Year (pivot)"]);
    await page.getByRole("option", { name: "Year (pivot)" }).click();
    await expect.poll(() => document.querySelector('[aria-label="Sort column"]')?.textContent).toBe("Year (pivot)");
    document.querySelector<HTMLElement>('[aria-label="Sort direction"]')!.click();
    await page.getByRole("option", { name: "Descending" }).click();
    await expect.poll(generatedHeaders).toEqual(["2025", "2024"]);
  });
});

describe("DataGridSortList i18n labels", () => {
  it("a partial labels override replaces the sort button label", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} labels={{ sort: { sort: "Sortieren" } }}>
        <DataGridToolbar>
          <DataGridSortList />
        </DataGridToolbar>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    // "sort.sort" is the button's visible text, not its accessible name (that's "sort.sortAriaLabel",
    // which wins as aria-label) — assert on textContent rather than the accessible-name role query.
    await expect.poll(() => document.querySelector('[aria-label="Sorts"]')?.textContent).toContain("Sortieren");
  });
});

describe("DataGridSortList trigger widths and class slots", () => {
  type LetterRow = { id: string; a: string; b: string; c: string };
  const letterColumns = defineColumns<LetterRow>()([
    { id: "a", header: "A", accessorKey: "a" },
    { id: "b", header: "B", accessorKey: "b" },
    { id: "c", header: "C", accessorKey: "c" },
  ] as const);
  const noRows: LetterRow[] = [];

  it("keeps the column select at least 8rem wide with one-letter headers next to a long direction label", async () => {
    const longDirection = "Ascending from the smallest value to the largest value";
    await render(
      <DataGridProvider data={noRows} columns={letterColumns} getRowId={(r) => r.id} defaultSortState={[{ columnId: "a", direction: "asc" }]} labels={{ sort: { ascending: longDirection, descending: longDirection } }}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    const trigger = page.getByRole("combobox", { name: "Sort column" });
    await expect.element(trigger).toBeVisible();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    // offsetWidth ignores the popover's open zoom, which scales the box to 95%
    expect(document.querySelector<HTMLElement>('[data-grid-sort-row] [aria-label="Sort column"]')?.offsetWidth).toBeGreaterThanOrEqual(8 * rem);
  });

  it("merges every classNames slot into its element", async () => {
    const slots: Record<keyof DataGridSortListClassNames, { label: string; marker: string }> = { columnTrigger: { label: "Sort column", marker: "outline-dashed" }, directionTrigger: { label: "Sort direction", marker: "outline-dotted" } };
    await render(
      <DataGridProvider data={noRows} columns={letterColumns} getRowId={(r) => r.id} defaultSortState={[{ columnId: "a", direction: "asc" }]}>
        <DataGridSortList classNames={{ columnTrigger: "outline-dashed", directionTrigger: "outline-dotted" }} />
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(() => document.querySelectorAll("[data-grid-sort-row]").length).toBe(1);
    const missing = Object.entries(slots)
      .filter(([, { label, marker }]) => !document.querySelector(`[data-grid-sort-row] [aria-label="${label}"]`)?.classList.contains(marker))
      .map(([slot]) => slot);
    expect(missing).toEqual([]);
  });
});

describe("DataGridSortList grip on touch", () => {
  let pointerId = 1;
  beforeAll(async () => {
    pointerId = await mousePointerId();
  });
  // the live mouse pointer id, so the pointer capture that starts a dnd-kit drag accepts the synthetic event
  const touchAt = (target: EventTarget, type: string, point: { x: number; y: number }) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId, isPrimary: true, button: 0, clientX: point.x, clientY: point.y }));
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const grips = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Reorder sort"]')];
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
  const sortColumns = () => [...document.querySelectorAll<HTMLElement>('[data-grid-sort-row]:not([data-dnd-placeholder]) [aria-label="Sort column"]')].map((c) => c.textContent);

  it("keeps the browser from panning on the grip and reorders the sorts with a held touch drag", async () => {
    const onSortStateChange = vi.fn();
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} defaultSortState={[{ columnId: "name", direction: "asc" }, { columnId: "age", direction: "desc" }]} onSortStateChange={onSortStateChange}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(sortColumns).toEqual(["Name", "Age"]);
    expect(grips().map((grip) => getComputedStyle(grip).touchAction)).toEqual(["none", "none"]);
    const from = center(grips()[1]!);
    await holdUntilLifted(() => grips()[1]!, from);
    const to = center(document.querySelectorAll("[data-grid-sort-row]")[0]!);
    const dragged = grips()[1]!.closest("[data-grid-sort-row]");
    for (let i = 1; i <= 6; i++) {
      touchAt(document, "pointermove", { x: from.x, y: from.y + ((to.y - 4 - from.y) * i) / 6 });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    // the rows stay in place before the drop, and a line shows where the dragged row lands
    await expect.poll(() => dropLines().length).toBe(1);
    expect(sortColumns()).toEqual(["Name", "Age"]);
    expect(grips()[1]!.closest("[data-grid-sort-row]")).toBe(dragged);
    expect(onSortStateChange).not.toHaveBeenCalled();
    touchAt(document, "pointerup", { x: from.x, y: to.y - 4 });
    await expect.poll(() => onSortStateChange.mock.calls).toEqual([[[{ columnId: "age", direction: "desc" }, { columnId: "name", direction: "asc" }]]]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(onSortStateChange).toHaveBeenCalledTimes(1);
    expect(sortColumns()).toEqual(["Age", "Name"]);
  });

  const two = [{ columnId: "name", direction: "asc" as const }, { columnId: "age", direction: "desc" as const }];
  const fetchRows = ({ start, end }: { start: number; end: number }) => Promise.resolve({ rows: makeRows().slice(start, end), totalRowCount: 3 });
  function Controlled({ takes }: { takes: boolean }) {
    const [sorts, setSorts] = useState<SortSpec[]>(two);
    return (
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} sortState={sorts} onSortStateChange={takes ? setSorts : () => {}}>
        <DataGridSortList />
      </DataGridProvider>
    );
  }
  function Server({ controlled }: { controlled: boolean }) {
    const [spec, setSpec] = useState<ServerSpec>({ sorts: two, filters: [], searchText: "" });
    const server = useDataGridServerRows<Row>({ fetchRows, getRowId: (r) => r.id, ...(controlled ? { spec, onSpecChange: setSpec } : { defaultSpec: { sorts: two } }) });
    return (
      <DataGridProvider {...server.providerProps} columns={columns}>
        <DataGridSortList />
      </DataGridProvider>
    );
  }

  it.each([
    ["a controlled sortState that takes it", () => <Controlled takes />, ["Age", "Name"]],
    ["a controlled sortState that refuses it", () => <Controlled takes={false} />, ["Name", "Age"]],
    ["a server grid that owns its spec", () => <Server controlled={false} />, ["Age", "Name"]],
    ["a server grid with a controlled spec", () => <Server controlled />, ["Age", "Name"]],
  ] as const)("shows no other order after a drop under %s", async (_name, grid, settled) => {
    await render(grid());
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(sortColumns).toEqual(["Name", "Age"]);
    const from = center(grips()[1]!);
    await holdUntilLifted(() => grips()[1]!, from);
    const to = center(document.querySelectorAll("[data-grid-sort-row]")[0]!);
    for (let i = 1; i <= 6; i++) {
      touchAt(document, "pointermove", { x: from.x, y: from.y + ((to.y - 4 - from.y) * i) / 6 });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await expect.poll(() => dropLines().length).toBe(1);
    expect(sortColumns()).toEqual(["Name", "Age"]);
    // One sample per DOM commit, so a commit the browser may paint between two others is seen.
    const seen: string[] = [];
    const observer = new MutationObserver(() => seen.push(sortColumns().join()));
    observer.observe(document.body, { childList: true, subtree: true });
    touchAt(document, "pointerup", { x: from.x, y: to.y - 4 });
    await expect.poll(sortColumns).toEqual(settled);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    observer.disconnect();
    expect(sortColumns()).toEqual(settled);
    expect(seen.filter((order) => order !== "" && order !== "Name,Age" && order !== settled.join())).toEqual([]);
  });

  it("shows a sort that changes from outside during a drag", async () => {
    let actions: ReturnType<typeof useDataGridActions> | undefined;
    function Grab() {
      actions = useDataGridActions();
      return null;
    }
    const withId = defineColumns<Row>()([...columns, { id: "id", header: "Id", accessorKey: "id", type: "text", width: 80 }] as const);
    const two = [{ columnId: "name", direction: "asc" as const }, { columnId: "age", direction: "desc" as const }];
    await render(
      <DataGridProvider data={makeRows()} columns={withId} getRowId={(r) => r.id} defaultSortState={two}>
        <Grab />
        <DataGridSortList />
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(sortColumns).toEqual(["Name", "Age"]);
    const from = center(grips()[1]!);
    await holdUntilLifted(() => grips()[1]!, from);
    const to = center(document.querySelectorAll("[data-grid-sort-row]")[0]!);
    for (let i = 1; i <= 6; i++) {
      touchAt(document, "pointermove", { x: from.x, y: from.y + ((to.y - 4 - from.y) * i) / 6 });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await expect.poll(() => dropLines().length).toBe(1);
    actions!.setSortState([...two, { columnId: "id", direction: "asc" }]);
    await expect.poll(sortColumns).toEqual(["Name", "Age", "Id"]);
    touchAt(document, "pointerup", { x: from.x, y: to.y - 4 });
  });
});

describe("DataGridSortList drop line", { timeout: 60_000 }, () => {
  let pointerId = 1;
  beforeAll(async () => {
    pointerId = await mousePointerId();
    await import("./sortable");
  }, 60_000);
  const three = [{ columnId: "name", direction: "asc" as const }, { columnId: "age", direction: "desc" as const }, { columnId: "id", direction: "asc" as const }];
  const withId = defineColumns<Row>()([...columns, { id: "id", header: "Id", accessorKey: "id", type: "text", width: 80 }] as const);
  const rowsInPlace = () => [...document.querySelectorAll<HTMLElement>("[data-grid-sort-row]:not([data-dnd-placeholder])")];
  const sortColumns = () => rowsInPlace().map((row) => row.querySelector('[aria-label="Sort column"]')!.textContent);
  const grip = (row: number) => rowsInPlace()[row]!.querySelector<HTMLElement>('[aria-label="Reorder sort"]')!;
  const pointer = (type: string, x: number, y: number, target: EventTarget = document) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y }));
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  async function openThree() {
    const onSortStateChange = vi.fn();
    await render(
      <DataGridProvider data={makeRows()} columns={withId} getRowId={(r) => r.id} defaultSortState={three} onSortStateChange={onSortStateChange}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    await page.getByRole("button", { name: "Sorts" }).click();
    await expect.poll(sortColumns).toEqual(["Name", "Age", "Id"]);
    await expect.poll(() => grip(0).hasAttribute("aria-roledescription"), { timeout: 30_000 }).toBe(true);
    // the popup zooms in; measure the rows once it holds still
    await untilStable(() => JSON.stringify(rowsInPlace()[2]!.getBoundingClientRect()));
    return onSortStateChange;
  }

  /** Drags row `from` by its drag handle to `offset` px past the center of row `to`, and returns the rects of the other rows before and during the drag. */
  async function dragRow(from: number, to: number, offset: number) {
    const others = rowsInPlace().filter((_, i) => i !== from);
    const before = others.map((row) => row.getBoundingClientRect().toJSON());
    const start = center(grip(from));
    const target = rowsInPlace()[to]!;
    const end = center(target);
    pointer("pointerdown", start.x, start.y, grip(from));
    for (let i = 1; i <= 6; i++) {
      pointer("pointermove", start.x, start.y + ((end.y + offset - start.y) * i) / 6);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    // WebKit can show the line on a row the pointer passed before it reaches the target
    await expect.poll(() => dropLines().filter((line) => target.contains(line)).length).toBe(1);
    return { end: { x: end.x, y: end.y + offset }, others, before, during: others.map((row) => row.getBoundingClientRect().toJSON()) };
  }

  it.each([
    ["down, after the last row", 0, 2, 4, "after", ["Age", "Id", "Name"]],
    ["up, before the first row", 2, 0, -4, "before", ["Id", "Name", "Age"]],
  ] as const)("dragging %s shows one line on that edge, keeps the rows in place, and drops in that order", async (_name, from, to, offset, edge, settled) => {
    const onSortStateChange = await openThree();
    const target = rowsInPlace()[to]!;
    const { end, before, during } = await dragRow(from, to, offset);
    const [line] = dropLines();
    expect(target.contains(line!)).toBe(true);
    expect(line).toHaveAttribute("data-edge", edge);
    expect(line).toHaveAttribute("aria-hidden", "true");
    const lineRect = line!.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    if (edge === "after") expect(lineRect.top).toBeGreaterThan(targetRect.top + targetRect.height / 2);
    else expect(lineRect.bottom).toBeLessThan(targetRect.top + targetRect.height / 2);
    // the outer rows keep the whole line inside the scrolling list
    expectLineInScroller(line!, target.closest<HTMLElement>('[role="list"]')!);
    expect(during).toEqual(before);
    expect(sortColumns()).toEqual(["Name", "Age", "Id"]);
    expect(onSortStateChange).not.toHaveBeenCalled();
    pointer("pointerup", end.x, end.y);
    await expect.poll(sortColumns).toEqual(settled);
    await expect.poll(() => dropLines().length).toBe(0);
    expect(onSortStateChange).toHaveBeenCalledTimes(1);
  });

  it("shows no line while the pointer is over the dragged row, and Escape drops nothing", async () => {
    const onSortStateChange = await openThree();
    const start = center(grip(1));
    pointer("pointerdown", start.x, start.y, grip(1));
    pointer("pointermove", start.x, start.y + 2);
    await expect.poll(() => document.querySelectorAll("[data-dnd-placeholder]").length).toBe(1);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(dropLines()).toHaveLength(0);
    const end = center(rowsInPlace()[2]!);
    pointer("pointermove", end.x, end.y + 4);
    await expect.poll(() => dropLines().length).toBe(1);
    grip(1).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => dropLines().length).toBe(0);
    pointer("pointerup", end.x, end.y + 4);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await expect.poll(() => sortColumns()).toEqual(["Name", "Age", "Id"]);
    expect(onSortStateChange).not.toHaveBeenCalled();
  });
});
