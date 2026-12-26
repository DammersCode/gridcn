import { page, userEvent } from "vitest/browser";
import { afterEach, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type FilterNode } from "@/registry/default/blocks/data-grid/data-grid";
import { untilStable } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import { DataGridSortList } from "@/registry/default/blocks/data-grid-sort-list/data-grid-sort-list";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/data-grid-lookup";
import { multiSelectCellType } from "@/registry/default/blocks/data-grid-multi-select/data-grid-multi-select";
import { DataGridFilterMenu, DataGridHeaderFilter } from "./data-grid-toolbar";
import "@/app/global.css";

type Row = { id: string; name: string; on: string; at: string; owner: string; tags: string[] };
const choices = Array.from({ length: 20 }, (_, i) => `Choice ${i}`);
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 120 },
  { id: "on", header: "On", accessorKey: "on", type: "date", width: 120 },
  { id: "at", header: "At", accessorKey: "at", type: "dateTime", width: 120 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "lookup", width: 120, options: { debounceMs: 0, fetchOptions: async () => choices.map((label) => ({ value: label, label })) } },
  { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", width: 120, options: { choices } },
] as const);
const rows: Row[] = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, on: "2026-11-27", at: "2026-11-27T13:30:00.000Z", owner: "Choice 1", tags: ["Choice 1"] }));
const filters: FilterNode[] = Array.from({ length: 12 }, (_, i) => ({ columnId: "name", operator: "isAnyOf", value: [`Name ${i}`] }));

const cell = (columnId: string) => async () => {
  await userEvent.click(document.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!);
  await userEvent.keyboard("{Enter}");
};
const press = (selector: string) => async () => userEvent.click(document.querySelector<HTMLElement>(selector)!);

const popups: [name: string, open: () => Promise<void>][] = [
  ["filter menu", press('button[aria-label="Filters"]')],
  ["filter value list", async () => {
    await press('button[aria-label="Filters"]')();
    await expect.poll(() => document.querySelector("[data-grid-filter-row]")).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Filter value" }).first());
    await expect.poll(() => document.querySelectorAll('[data-slot="popover-content"]').length).toBe(2);
  }],
  ["header filter", press('[data-column-id="name"] [data-grid-header-filter-trigger]')],
  ["sort list", press('button[aria-label="Sorts"]')],
  ...(["on", "at", "owner", "tags"] as const).map((id): [string, () => Promise<void>] => [`${id} editor`, cell(id)]),
];

afterEach(async () => {
  await page.viewport(414, 896);
});

async function openIn(height: number, name: string, open: () => Promise<void>): Promise<HTMLElement> {
  await page.viewport(900, height);
  await render(
    <DataGridProvider
      data={rows}
      columns={columns}
      getRowId={(r) => r.id}
      cellTypes={{ dateTime: dateTimeCellType, lookup: lookupCellType, multiSelect: multiSelectCellType }}
      defaultFilterState={name.startsWith("filter") ? filters : []}
      defaultSortState={columns.map((column) => ({ columnId: column.id, direction: "asc" }))}
    >
      <DataGridFilterMenu />
      <DataGridSortList />
      <DataGridRoot className="h-60" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
  await open();
  const popup = () => [...document.querySelectorAll<HTMLElement>('[data-slot="popover-content"]')].at(-1);
  // the lists and the calendars load after the popup opens
  await expect.poll(() => popup()?.querySelector('[role="option"], [role="listitem"], [role="grid"] button')).toBeTruthy();
  await untilStable(() => JSON.stringify(popup()!.getBoundingClientRect()));
  return popup()!;
}

const scrollerOf = (popup: HTMLElement) => [...popup.querySelectorAll<HTMLElement>("*")].find((el) => getComputedStyle(el).overflowY === "auto" && el.scrollHeight > el.clientHeight);

it.each(popups)("the %s stays inside a low window and scrolls to its last entry", async (name, open) => {
  const popup = await openIn(260, name, open);
  const box = popup.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.bottom).toBeLessThanOrEqual(260);
  // only the inner area scrolls, so the input and the buttons around it stay in view
  expect(popup.scrollHeight).toBeLessThanOrEqual(popup.clientHeight);
  const scroller = scrollerOf(popup)!;
  scroller.scrollTop = scroller.scrollHeight;
  await untilStable(() => scroller.scrollTop);
  const last = [...scroller.querySelectorAll<HTMLElement>('[role="option"], [role="listitem"], [role="grid"] button')].at(-1)!.getBoundingClientRect();
  expect(last.bottom).toBeLessThanOrEqual(scroller.getBoundingClientRect().bottom + 0.5);
  expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth);
});

it("keeps the active value of a header filter in view when the list is lower than its full height", async () => {
  const popup = await openIn(260, "header filter", press('[data-column-id="name"] [data-grid-header-filter-trigger]'));
  const list = popup.querySelector<HTMLElement>('[role="listbox"]')!;
  list.focus();
  for (const key of [...Array<string>(6).fill("{ArrowDown}"), "{End}", "{Home}"]) {
    await userEvent.keyboard(key);
    await untilStable(() => list.scrollTop);
    const active = list.querySelector("[data-active]")!.getBoundingClientRect();
    const shown = list.getBoundingClientRect();
    expect(active.top).toBeGreaterThanOrEqual(shown.top - 0.5);
    expect(active.bottom).toBeLessThanOrEqual(shown.bottom + 0.5);
  }
});

const activeOption = () => document.querySelector<HTMLElement>('[role="option"][data-active]')!;
const focused = () => document.activeElement as HTMLElement;
const focusFirstGrip = () => document.querySelector<HTMLElement>("[data-grid-sort-row] [aria-label='Reorder sort']")!.focus();

it.each<[name: string, open: () => Promise<void>, before: () => void, keys: string[], target: () => HTMLElement]>([
  ["owner editor", cell("owner"), () => {}, [...Array<string>(10).fill("{ArrowDown}"), "{ArrowUp}"], activeOption],
  ["sort list", press('button[aria-label="Sorts"]'), focusFirstGrip, Array<string>(4).fill("{ArrowDown}"), focused],
  ["on editor", cell("on"), () => {}, ["{Shift>}{Tab}{/Shift}"], focused],
  ["at editor", cell("at"), () => {}, ["{Shift>}{Tab}{/Shift}"], focused],
])("the %s keeps the keyboard target in view in a low window", async (name, open, before, keys, target) => {
  const popup = await openIn(260, name, open);
  before();
  for (const key of keys) {
    await userEvent.keyboard(key);
    const box = () => target().getBoundingClientRect();
    await untilStable(() => box().top);
    const shown = (target().closest<HTMLElement>(".overflow-y-auto, .overflow-auto") ?? popup).getBoundingClientRect();
    expect(box().top).toBeGreaterThanOrEqual(shown.top - 0.5);
    expect(box().bottom).toBeLessThanOrEqual(shown.bottom + 0.5);
  }
});
