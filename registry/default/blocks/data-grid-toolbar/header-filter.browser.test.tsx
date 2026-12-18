import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import type { StoreApi } from "zustand/vanilla";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  cellTypes,
  defineColumns,
  type FetchFilterValues,
  type FilterNode,
  type FilterSpec,
} from "@/registry/default/blocks/data-grid/data-grid";
import { GRID_ATTR, gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { StoreProbe } from "@/registry/default/blocks/data-grid/test/store-probe.test-helper";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { isSelectionEmpty } from "@/registry/default/blocks/data-grid/selection";
import { DataGridHeaderFilter } from "./data-grid-toolbar";
import "@/app/global.css";
import { pressWithoutFocus, tabReachesButtonsAndLinks } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

type Row = { id: string; name: string; city: string; age: number; note: string };

const CITIES = ["Berlin", "Bonn", "Koeln", "Essen", "Hamburg"];

const makeRows = (count = 20, city = (i: number) => CITIES[i % CITIES.length]!): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: "r" + i, name: "Name " + i, city: city(i), age: i % 7, note: "x" }));

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 160 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100 },
  { id: "note", header: "Note", accessorKey: "note", type: "text", width: 100, filter: { operators: ["contains"] } },
] as const);

const trigger = (columnId: string) => document.querySelector<HTMLElement>(`[data-column-id="${columnId}"] ${gridAttrSelector("headerFilterTrigger")}`);
const popup = () => document.querySelector<HTMLElement>(gridAttrSelector("headerFilterPopup"));
const options = () => [...document.querySelectorAll<HTMLElement>(`${gridAttrSelector("headerFilterPopup")} [role="option"]`)];
const optionLabels = () => options().map((o) => o.querySelector(".truncate")!.textContent);
const selectAllBox = () => popup()!.querySelector<HTMLElement>('[role="checkbox"][aria-label="Select all"]')!;
const searchInput = () => popup()!.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
const button = (name: string) => [...popup()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name)!;

type GridOptions = {
  direction?: "ltr" | "rtl";
  rows?: Row[];
  headerClickBehavior?: "select" | "sort";
  defaultFilterState?: FilterNode[];
  cols?: typeof columns;
  width?: number;
  onFilterStateChange?: (next: FilterNode[]) => void;
  onContextMenu?: () => void;
  sortMode?: "client" | "server";
};

async function renderGrid({ direction, rows = makeRows(), headerClickBehavior, defaultFilterState, cols = columns, width, onFilterStateChange, onContextMenu, sortMode }: GridOptions = {}) {
  let api!: StoreApi<DataGridStoreState>;
  await render(
    <DataGridProvider data={rows} columns={cols} getRowId={(r) => r.id} headerClickBehavior={headerClickBehavior} defaultFilterState={defaultFilterState} onFilterStateChange={onFilterStateChange} sortMode={sortMode}>
      <StoreProbe onReady={(a) => (api = a)} />
      <div style={width ? { width } : undefined} onContextMenu={onContextMenu}>
        <DataGridRoot className="h-75" direction={direction} renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </div>
    </DataGridProvider>,
  );
  await vi.waitFor(() => expect(trigger("city") ?? document.querySelector('[data-column-id="name"]')).toBeTruthy());
  return () => api;
}

async function openFilter(columnId: string) {
  await userEvent.click(trigger(columnId)!);
  await vi.waitFor(() => expect(options().length).toBeGreaterThan(0));
}

describe("DataGridHeaderFilter", () => {
  it("hides the loaded-rows hint for plain client data", async () => {
    await renderGrid();
    await openFilter("city");
    expect(popup()!.textContent).not.toContain("From loaded rows");
  });

  it("shows the loaded-rows hint when rows are unloaded", async () => {
    const rows: (Row | undefined)[] = makeRows();
    // oxlint-disable-next-line typescript/no-array-delete -- the test needs a hole in the array
    delete rows[3];
    await renderGrid({ rows: rows as Row[] });
    await openFilter("city");
    expect(popup()!.textContent).toContain("From loaded rows");
  });

  it("shows the loaded-rows hint under server sorting", async () => {
    await renderGrid({ sortMode: "server" });
    await openFilter("city");
    expect(popup()!.textContent).toContain("From loaded rows");
  });

  it("lists the distinct values with counts and a labelled dialog", async () => {
    await renderGrid();
    await openFilter("city");
    expect(popup()!.getAttribute("role")).toBe("dialog");
    expect(popup()!.getAttribute("aria-label")).toBe("Filter City");
    expect(optionLabels()).toEqual(["Berlin", "Bonn", "Essen", "Hamburg", "Koeln"]);
    expect(options()[0]!.getAttribute("aria-setsize")).toBe("5");
    expect(options()[0]!.getAttribute("aria-posinset")).toBe("1");
    expect(options().every((o) => o.getAttribute("aria-selected") === "true")).toBe(true);
    expect(options()[0]!.textContent).toContain("4");
    expect(popup()!.querySelector("[aria-live]")!.textContent).toBe("5 of 5 selected");
    expect(trigger("city")!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger("city")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("searches, selects the matching subset and applies a filter to the view", async () => {
    const getApi = await renderGrid();
    await openFilter("city");
    const input = searchInput();
    await userEvent.fill(input, "n");
    await vi.waitFor(() => expect(optionLabels()).toEqual(["Berlin", "Bonn", "Essen", "Koeln"]));
    expect(popup()!.querySelector("[aria-live]")!.textContent).toBe("4 of 4 selected");
    await userEvent.click(options()[0]!);
    expect(popup()!.querySelector("[aria-live]")!.textContent).toBe("3 of 4 selected");
    await userEvent.click(options()[0]!);
    await userEvent.click(selectAllBox());
    expect(options().every((o) => o.getAttribute("aria-selected") === "false")).toBe(true);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([expect.objectContaining({ columnId: "city", operator: "isAnyOf", value: ["Hamburg"] })]);
    expect(getApi().getState().viewIndex.length).toBe(4);
    expect(document.querySelector('[data-column-id="city"]')!.hasAttribute(GRID_ATTR.filtered)).toBe(true);
  });

  it("stores isNoneOf when only a few values are unchecked and keeps other filters", async () => {
    const other: FilterSpec = { columnId: "age", operator: "gte", value: "0" };
    const getApi = await renderGrid({ defaultFilterState: [other] });
    await openFilter("city");
    await userEvent.click(options()[1]!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(getApi().getState().filterState).toHaveLength(2));
    expect(getApi().getState().filterState).toEqual([expect.objectContaining(other), expect.objectContaining({ columnId: "city", operator: "isNoneOf", value: ["Bonn"] })]);
  });

  it("narrows the view when the menu holds an or group", async () => {
    const group: FilterNode = { join: "or", filters: [{ columnId: "age", operator: "gte", value: "0" }, { columnId: "city", operator: "isAnyOf", value: ["bonn"] }] };
    const getApi = await renderGrid({ defaultFilterState: [group] });
    await openFilter("city");
    const before = getApi().getState().viewIndex.length;
    await userEvent.click(options()[1]!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(getApi().getState().filterState).toHaveLength(2));
    expect(getApi().getState().filterState[0]).toEqual(expect.objectContaining({ join: "or" }));
    expect(getApi().getState().viewIndex.length).toBeLessThan(before);
  });

  it("names the group rows of the column in one line", async () => {
    await renderGrid({ defaultFilterState: [{ join: "or", filters: [{ columnId: "city", operator: "isAnyOf", value: ["bonn"] }] }] });
    await openFilter("city");
    expect(document.body.textContent).toContain("also has filters in a group");
  });

  it("stays silent when the group rows belong to another column", async () => {
    await renderGrid({ defaultFilterState: [{ join: "or", filters: [{ columnId: "city", operator: "isAnyOf", value: ["bonn"] }] }] });
    await openFilter("age");
    expect(document.body.textContent).not.toContain("also has filters in a group");
  });

  it("Clear removes the column's rows at every level and drops emptied groups", async () => {
    const getApi = await renderGrid({
      defaultFilterState: [
        { columnId: "city", operator: "isAnyOf", value: ["bonn"] },
        { join: "or", filters: [{ columnId: "city", operator: "isAnyOf", value: ["bonn"] }] },
        { join: "or", filters: [{ columnId: "city", operator: "isAnyOf", value: ["bonn"] }, { columnId: "age", operator: "gte", value: "0" }] },
      ],
    });
    await openFilter("city");
    await userEvent.click(button("Clear"));
    await vi.waitFor(() => expect(getApi().getState().filterState).toHaveLength(1));
    expect(getApi().getState().filterState[0]).toEqual(expect.objectContaining({ join: "or", filters: [expect.objectContaining({ columnId: "age" })] }));
  });

  it("pre-checks an existing set entry and Clear removes it", async () => {
    const getApi = await renderGrid({ defaultFilterState: [{ columnId: "city", operator: "isAnyOf", value: ["bonn"] }] });
    await openFilter("city");
    expect(options().map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false", "false"]);
    await userEvent.click(button("Clear"));
    await vi.waitFor(() => expect(getApi().getState().filterState).toEqual([]));
  });

  it("Apply without a change does not write the filters", async () => {
    const onFilterStateChange = vi.fn();
    await renderGrid({ onFilterStateChange });
    await openFilter("city");
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(onFilterStateChange).not.toHaveBeenCalled();
  });

  it("Select all is a checkbox that shows the none, some and all states", async () => {
    await renderGrid();
    await openFilter("city");
    const selectAll = selectAllBox();
    expect(selectAll.tagName).not.toBe("BUTTON");
    expect(selectAll).toHaveAttribute("aria-checked", "true");
    expect(selectAll).toHaveAttribute("data-checked");

    await userEvent.click(options()[0]!);
    expect(selectAll).toHaveAttribute("aria-checked", "mixed");
    expect(selectAll).toHaveAttribute("data-indeterminate");
    expect(selectAll).not.toHaveAttribute("data-checked");

    await userEvent.click(selectAll);
    expect(selectAll).toHaveAttribute("aria-checked", "true");

    await userEvent.click(selectAll);
    expect(selectAll).toHaveAttribute("aria-checked", "false");
    expect(selectAll).not.toHaveAttribute("data-checked");
    expect(selectAll).not.toHaveAttribute("data-indeterminate");
  });

  it("clicking the Select all checkbox toggles it and keeps the focus on it, not on the search input", async () => {
    await renderGrid();
    await openFilter("city");
    await userEvent.click(selectAllBox());
    expect(selectAllBox()).toHaveAttribute("aria-checked", "false");
    expect(document.activeElement).toBe(selectAllBox());
    expect(document.activeElement).not.toBe(searchInput());
  });

  it("puts the Select all checkbox before the search input in the DOM, the Tab order and the layout, opens on the input, and Space toggles the box", async ({ skip }) => {
    skip(!(await tabReachesButtonsAndLinks()), "Tab skips buttons and links here, as in Safari");
    await renderGrid();
    await openFilter("city");
    expect(document.activeElement).toBe(searchInput());
    expect(selectAllBox().compareDocumentPosition(searchInput()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    selectAllBox().focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(searchInput());
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(selectAllBox());
    await userEvent.keyboard(" ");
    expect(selectAllBox()).toHaveAttribute("aria-checked", "false");
    await userEvent.keyboard(" ");
    expect(selectAllBox()).toHaveAttribute("aria-checked", "true");
  });

  it("joins the checkbox and the search input in one group, with the checkbox leading", async () => {
    await renderGrid();
    await openFilter("city");
    const group = searchInput().closest('[data-slot="input-group"]')!;
    expect(group).not.toBeNull();
    expect(group.contains(selectAllBox())).toBe(true);
    const box = selectAllBox().getBoundingClientRect();
    const input = searchInput().getBoundingClientRect();
    expect(box.left).toBeLessThan(input.left);
  });

  it("mirrors the group and aligns the counts to the end edge in a right-to-left page", async () => {
    document.documentElement.dir = "rtl";
    try {
      await renderGrid();
      await openFilter("city");
      const box = selectAllBox().getBoundingClientRect();
      const input = searchInput().getBoundingClientRect();
      expect(box.right).toBeGreaterThan(input.right - 1);
      const count = options()[0]!.querySelector<HTMLElement>(":scope > span:last-child")!;
      expect(getComputedStyle(count).textAlign).toBe("end");
      const row = options()[0]!.getBoundingClientRect();
      expect(count.getBoundingClientRect().left - row.left).toBeLessThan(row.right - count.getBoundingClientRect().right);
    } finally {
      document.documentElement.dir = "";
    }
  });

  it("mirrors the popup of an rtl grid on an ltr page", async () => {
    await renderGrid({ direction: "rtl" });
    await openFilter("city");
    expect(getComputedStyle(popup()!).direction).toBe("rtl");
    expect(selectAllBox().getBoundingClientRect().right).toBeGreaterThan(searchInput().getBoundingClientRect().right - 1);
  });

  it("reads the status line left to right and keeps it at the start edge in a right-to-left page", async () => {
    document.documentElement.dir = "rtl";
    try {
      await renderGrid();
      await openFilter("city");
      const status = popup()!.querySelector<HTMLElement>("[aria-live]")!;
      const text = status.firstChild!.nodeType === Node.TEXT_NODE ? status.firstChild! : status.firstElementChild!.firstChild!;
      const wordLeft = (word: string) => {
        const at = text.textContent!.indexOf(word);
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + word.length);
        return range.getBoundingClientRect().left;
      };
      expect(wordLeft("5")).toBeLessThan(wordLeft("selected"));
      expect(status.getBoundingClientRect().right - status.lastElementChild!.getBoundingClientRect().right).toBeLessThan(2);
    } finally {
      document.documentElement.dir = "";
    }
  });

  it("keeps the whole search field undimmed when no value matches the query", async () => {
    await renderGrid();
    await openFilter("city");
    await userEvent.fill(searchInput(), "zzz");
    await vi.waitFor(() => expect(options().length).toBe(0));
    const group = searchInput().closest<HTMLElement>('[data-slot="input-group"]')!;
    expect(getComputedStyle(group).opacity).toBe("1");
    expect(selectAllBox()).toHaveAttribute("aria-checked", "false");
  });

  it("Select all acts on the typed query even before the search debounce has run", async () => {
    const getApi = await renderGrid();
    await openFilter("city");
    await userEvent.fill(searchInput(), "n");
    await userEvent.click(selectAllBox());
    await vi.waitFor(() => expect(optionLabels()).toEqual(["Berlin", "Bonn", "Essen", "Koeln"]));
    expect(options().every((o) => o.getAttribute("aria-selected") === "false")).toBe(true);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([expect.objectContaining({ columnId: "city", operator: "isAnyOf", value: ["Hamburg"] })]);
  });

  it("disables Apply while nothing is checked", async () => {
    await renderGrid();
    await openFilter("city");
    await userEvent.click(selectAllBox());
    expect(button("Apply").disabled).toBe(true);
  });

  it("Escape discards the selection", async () => {
    const getApi = await renderGrid();
    await openFilter("city");
    await userEvent.click(options()[0]!);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([]);
  });

  it("an outside press discards the selection", async () => {
    const getApi = await renderGrid();
    await openFilter("city");
    await userEvent.click(options()[0]!);
    await userEvent.click(document.body);
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([]);
  });

  it("works from the keyboard alone and returns focus to the grid", async () => {
    const getApi = await renderGrid();
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!);
    await userEvent.keyboard("{Shift>}{Alt>}{ArrowUp}{/Alt}{/Shift}");
    await vi.waitFor(() => expect(options().length).toBe(5));
    expect(document.activeElement).toBe(searchInput());
    await userEvent.keyboard("{Tab}");
    const list = popup()!.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(document.activeElement).toBe(list);
    expect(list.getAttribute("aria-multiselectable")).toBe("true");
    await userEvent.keyboard("{ArrowDown}");
    expect(list.getAttribute("aria-activedescendant")).toBe(options()[1]!.id);
    await userEvent.keyboard(" ");
    expect(options()[1]!.getAttribute("aria-selected")).toBe("false");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([expect.objectContaining({ columnId: "city", operator: "isNoneOf", value: ["Bonn"] })]);
    await vi.waitFor(() => expect(document.activeElement?.closest('[role="grid"]')).toBeTruthy());
  });

  it.each([
    ["a button outside the grid keeps the focus off the grid", "outside"],
    ["its own Apply button returns the focus to the grid", "apply"],
  ] as const)("opened by keyboard, a press that leaves the focus on the page (Safari) on %s", async (_case, target) => {
    await renderGrid();
    const outside = document.body.appendChild(Object.assign(document.createElement("button"), { type: "button", textContent: "export" }));
    try {
      await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!);
      await userEvent.keyboard("{Shift>}{Alt>}{ArrowUp}{/Alt}{/Shift}");
      await vi.waitFor(() => expect(options().length).toBe(5));
      if (target === "apply") await userEvent.click(options()[0]!);
      const apply = [...popup()!.querySelectorAll("button")].find((button) => button.textContent === "Apply")!;
      pressWithoutFocus(target === "apply" ? apply : outside);
      await vi.waitFor(() => expect(popup()).toBeNull());
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (target === "apply") expect(document.activeElement?.closest('[role="grid"]')).toBeTruthy();
      else expect(document.activeElement).toBe(document.body);
    } finally {
      outside.remove();
    }
  });

  it("moves from the search box into the list with ArrowDown", async () => {
    await renderGrid();
    await openFilter("city");
    searchInput().focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(popup()!.querySelector('[role="listbox"]'));
  });

  it("keeps a context menu request in the popup away from the grid", async () => {
    const onContextMenu = vi.fn();
    await renderGrid({ onContextMenu });
    await openFilter("city");
    options()[0]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(onContextMenu).not.toHaveBeenCalled();
  });

  it("Home and End move the active option", async () => {
    await renderGrid();
    await openFilter("city");
    popup()!.querySelector<HTMLElement>('[role="listbox"]')!.focus();
    await userEvent.keyboard("{End}");
    expect(popup()!.querySelector('[role="listbox"]')!.getAttribute("aria-activedescendant")).toBe(options().at(-1)!.id);
    await userEvent.keyboard("{Home}");
    expect(popup()!.querySelector('[role="listbox"]')!.getAttribute("aria-activedescendant")).toBe(options()[0]!.id);
  });

  it("mounts fewer than 40 option nodes for 10,000 values and windows on scroll", async () => {
    const rows = makeRows(10_000, (i) => "City " + String(i).padStart(5, "0"));
    await renderGrid({ rows });
    await openFilter("city");
    expect(options().length).toBeLessThan(40);
    expect(options()[0]!.getAttribute("aria-setsize")).toBe("10000");
    const list = popup()!.querySelector<HTMLElement>('[role="listbox"]')!;
    list.scrollTop = list.scrollHeight;
    await vi.waitFor(() => expect(options().at(-1)!.getAttribute("aria-posinset")).toBe("10000"));
    expect(options().length).toBeLessThan(40);
  });

  it("a press on the button never sorts, selects or moves the column", async () => {
    const getApi = await renderGrid({ headerClickBehavior: "sort" });
    const before = getApi().getState().visibleColumns.map((c) => c.id);
    await userEvent.click(trigger("city")!);
    await vi.waitFor(() => expect(popup()).not.toBeNull());
    await userEvent.click(options()[0]!);
    expect(getApi().getState().sortState).toEqual([]);
    expect(isSelectionEmpty(getApi().getState().selection)).toBe(true);
    expect(getApi().getState().visibleColumns.map((c) => c.id)).toEqual(before);
  });

  it("a press inside the popup keeps the cell range", async () => {
    const getApi = await renderGrid();
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"]')!);
    expect(isSelectionEmpty(getApi().getState().selection)).toBe(false);
    await openFilter("city");
    expect(isSelectionEmpty(getApi().getState().selection)).toBe(false);
    await userEvent.click(options()[0]!);
    expect(isSelectionEmpty(getApi().getState().selection)).toBe(false);
  });

  it("keeps the popup open with a message when the filters changed into a blocked plan", async () => {
    const getApi = await renderGrid();
    await openFilter("city");
    await userEvent.click(options()[1]!);
    const outside = Array.from({ length: 1001 }, (_, i) => "gone" + i);
    getApi().setState({ filterState: [{ columnId: "city", operator: "isNoneOf", value: outside }] });
    await userEvent.click(button("Apply"));
    expect(popup()).not.toBeNull();
    expect(popup()!.querySelector("[aria-live]")!.textContent).toContain("Too many values selected");
  });

  it("offers no button for a column without a set operator", async () => {
    await renderGrid();
    expect(trigger("note")).toBeNull();
    expect(trigger("city")).not.toBeNull();
  });

  it("closes when the column scrolls out of the window", async () => {
    const wide = defineColumns<Row>()([
      { id: "city", header: "City", accessorKey: "city", type: "text", width: 200 },
      ...Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, header: "C" + i, accessorKey: "name" as const, type: "text" as const, width: 200 })),
    ] as const);
    await renderGrid({ cols: wide as unknown as typeof columns, width: 500 });
    await openFilter("city");
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    scroller.scrollLeft = scroller.scrollWidth;
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(trigger("city")).toBeNull();
  });

  it("applies the same filter through a controlled filterState", async () => {
    const onFilterStateChange = vi.fn();
    await renderGrid({ onFilterStateChange });
    await openFilter("city");
    await userEvent.click(options()[0]!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(onFilterStateChange).toHaveBeenCalledTimes(1));
    expect(onFilterStateChange.mock.calls[0]![0]).toEqual([expect.objectContaining({ columnId: "city", operator: "isNoneOf", value: ["Berlin"] })]);
    await vi.waitFor(() => expect(popup()).toBeNull());
  });
});

describe("DataGridHeaderFilter on a column with filter.setValues", () => {
  type TagRow = { id: string; tags: string[] };
  const holdsAny = (value: unknown, list: unknown) => Array.isArray(list) && (value as string[]).some((tag) => list.includes(tag));
  const tagsType = {
    ...cellTypes.text,
    toText: (value: unknown) => (value as string[]).join(", "),
    filter: {
      operators: ["isAnyOf", "isNoneOf"],
      setValues: (value: unknown) => (value as string[]).map((tag) => ({ value: tag })),
      match: (value: unknown, filter: FilterSpec) => (filter.operator === "isAnyOf" ? holdsAny(value, filter.value) : !holdsAny(value, filter.value)),
    },
  };

  const rows: TagRow[] = [{ id: "a", tags: ["red", "blue"] }, { id: "b", tags: ["green"] }, { id: "c", tags: ["blue"] }];
  const noneRed: FilterSpec = { filterId: "n", columnId: "tags", operator: "isNoneOf", value: ["red"] };

  async function renderTags(defaultFilterState?: FilterNode[], fetchFilterValues?: FetchFilterValues, data = rows) {
    let api!: StoreApi<DataGridStoreState>;
    await render(
      <DataGridProvider data={data} columns={[{ id: "tags", header: "Tags", accessorKey: "tags", type: "tags", width: 160 }]} getRowId={(r) => r.id} cellTypes={{ tags: tagsType } as never} defaultFilterState={defaultFilterState} fetchFilterValues={fetchFilterValues}>
        <StoreProbe onReady={(a) => (api = a)} />
        <DataGridRoot className="h-75" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(trigger("tags")).toBeTruthy());
    return () => api;
  }

  it("leaves an isNoneOf row unchanged on Apply without a toggle", async () => {
    const getApi = await renderTags([noneRed]);
    await openFilter("tags");
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([noneRed]);
    expect(getApi().getState().viewIndex).toEqual([1, 2]);
  });

  it("extends an isNoneOf row when an entry is unchecked", async () => {
    const getApi = await renderTags([noneRed]);
    await openFilter("tags");
    await userEvent.click(options().find((o) => o.textContent?.includes("green"))!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([expect.objectContaining({ columnId: "tags", operator: "isNoneOf", value: ["green", "red"] })]);
  });

  it("keeps the values a server list never loaded when it edits an isNoneOf row", async () => {
    const serverTags: FetchFilterValues = async () => ({ values: [{ value: "blue" }, { value: "green" }, { value: "red" }] });
    const getApi = await renderTags([{ ...noneRed, value: ["red", "purple"] }], serverTags);
    await userEvent.click(trigger("tags")!);
    await vi.waitFor(() => expect(optionLabels()).toEqual(["blue", "green", "red"]));
    await userEvent.click(options()[1]!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([expect.objectContaining({ columnId: "tags", operator: "isNoneOf", value: ["green", "red", "purple"] })]);
  });

  it("writes isAnyOf of the checked entries where auto would write a shorter isNoneOf", async () => {
    const getApi = await renderTags();
    await openFilter("tags");
    expect(optionLabels()).toEqual(["blue", "green", "red"]);
    await userEvent.click(options()[2]!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(getApi().getState().filterState).toHaveLength(1));
    expect(getApi().getState().filterState).toEqual([expect.objectContaining({ columnId: "tags", operator: "isAnyOf", value: ["blue", "green"] })]);
    expect(getApi().getState().viewIndex).toEqual([0, 1, 2]);
  });

  const anyBlueGreen: FilterSpec = { filterId: "y", columnId: "tags", operator: "isAnyOf", value: ["blue", "green"] };

  it("keeps an isAnyOf and an isNoneOf row apart on a toggle, so rows with untouched entries stay", async () => {
    const withYellow: TagRow[] = [...rows, { id: "d", tags: ["blue", "yellow"] }];
    const getApi = await renderTags([anyBlueGreen, noneRed], undefined, withYellow);
    expect(getApi().getState().viewIndex).toEqual([1, 2, 3]);
    await openFilter("tags");
    await userEvent.click(options().find((o) => o.textContent?.includes("green"))!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([anyBlueGreen, { ...noneRed, value: ["red", "green"] }]);
    expect(getApi().getState().viewIndex).toEqual([2, 3]);
  });

  it("keeps the never-loaded values of both rows when a server list edits them", async () => {
    const serverTags: FetchFilterValues = async () => ({ values: [{ value: "blue" }, { value: "green" }, { value: "red" }] });
    const noneRedPurple: FilterSpec = { ...noneRed, value: ["red", "purple"] };
    const anyWithTeal: FilterSpec = { ...anyBlueGreen, value: ["blue", "green", "teal"] };
    const getApi = await renderTags([anyWithTeal, noneRedPurple], serverTags);
    await userEvent.click(trigger("tags")!);
    await vi.waitFor(() => expect(optionLabels()).toEqual(["blue", "green", "red"]));
    await userEvent.click(options()[1]!);
    await userEvent.click(button("Apply"));
    await vi.waitFor(() => expect(popup()).toBeNull());
    expect(getApi().getState().filterState).toEqual([anyWithTeal, { ...noneRedPurple, value: ["red", "purple", "green"] }]);
  });

  it("shows the cut line when a server list answers truncated", async () => {
    const serverTags: FetchFilterValues = async () => ({ values: [{ value: "blue" }, { value: "green" }, { value: "red" }], truncated: true });
    await renderTags(undefined, serverTags);
    await userEvent.click(trigger("tags")!);
    await vi.waitFor(() => expect(optionLabels()).toEqual(["blue", "green", "red"]));
    await vi.waitFor(() => expect(popup()!.textContent).toContain("Showing the first 3 values. Type to narrow the list."));
  });

  describe("on a column that allows only isAnyOf", () => {
    const onlyAny = { ...tagsType, filter: { ...tagsType.filter, operators: ["isAnyOf"] } };

    async function renderOnlyAny(defaultFilterState: FilterNode[]) {
      let api!: StoreApi<DataGridStoreState>;
      await render(
        <DataGridProvider data={rows} columns={[{ id: "tags", header: "Tags", accessorKey: "tags", type: "tags", width: 160 }]} getRowId={(r) => r.id} cellTypes={{ tags: onlyAny } as never} defaultFilterState={defaultFilterState}>
          <StoreProbe onReady={(a) => (api = a)} />
          <DataGridRoot className="h-75" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>,
      );
      await vi.waitFor(() => expect(trigger("tags")).toBeTruthy());
      return () => api;
    }

    it("writes nothing on Apply without a toggle", async () => {
      const getApi = await renderOnlyAny([noneRed]);
      await openFilter("tags");
      await userEvent.click(button("Apply"));
      await vi.waitFor(() => expect(popup()).toBeNull());
      expect(getApi().getState().filterState).toEqual([noneRed]);
    });

    it("writes nothing when a value is toggled and toggled back", async () => {
      const getApi = await renderOnlyAny([noneRed]);
      await openFilter("tags");
      const green = () => options().find((o) => o.textContent?.includes("green"))!;
      await userEvent.click(green());
      await userEvent.click(green());
      await userEvent.click(button("Apply"));
      await vi.waitFor(() => expect(popup()).toBeNull());
      expect(getApi().getState().filterState).toEqual([noneRed]);
    });
  });
});
