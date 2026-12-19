import axe, { type AxeResults } from "axe-core";
import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridFilterMenu, type DataGridFilterMenuClassNames } from "./filter-menu";
import DataGridSortingFilteringDemo from "@/registry/default/examples/data-grid-sorting-filtering-demo";
import "@/app/global.css";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", filter: { operators: [{ id: "inRegion", label: "In region" }, "contains"] } },
];

async function newRowOperatorText(filterMode: "client" | "server") {
  await render(
    <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id} filterMode={filterMode}>
      <DataGridFilterMenu />
    </DataGridProvider>,
  );
  await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
  const add = document.querySelector<HTMLButtonElement>('button[aria-label="Add filter"]');
  await userEvent.click(add!);
  return document.querySelector<HTMLElement>('[data-grid-filter-row] [aria-label*="perator" i]')?.textContent ?? "";
}

// Base UI renders aria-hidden focus guards around an open popover; axe flags them while they mount.
const violationsOutsideFocusGuards = (results: AxeResults) =>
  results.violations.filter((v) => v.nodes.some((n) => !n.html.includes("data-base-ui-focus-guard"))).map((v) => v.id);

describe("DataGridFilterMenu keyboard open", () => {
  it("moves the focus into the panel and shows the rows of the applied filters", async () => {
    await render(
      <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id} defaultFilterState={[{ columnId: "name", operator: "contains", value: "a" }]}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    document.querySelector<HTMLElement>('button[aria-label="Filters"]')!.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(1);
    await expect.poll(() => document.activeElement?.closest("[data-grid-filter-menu]") ?? null).not.toBeNull();
  });
});

describe("DataGridFilterMenu operator the column no longer offers", () => {
  it("shows a saved contains filter on a number column and keeps it in the operator list", async () => {
    const qtyColumns: readonly ColumnDef<{ id: string; qty: number }, unknown>[] = [{ id: "qty", header: "Qty", accessorKey: "qty", type: "number" }];
    await render(
      <DataGridProvider
        data={[]}
        columns={qtyColumns}
        getRowId={(r) => r.id}
        defaultFilterState={[{ columnId: "qty", operator: "contains", value: "2" }]}
      >
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    const trigger = page.getByRole("combobox", { name: "Filter operator" });
    await expect.element(trigger).toHaveTextContent("contains");
    await trigger.click();
    await expect.element(page.getByRole("option", { name: "contains", exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("option", { name: "equals", exact: true })).toBeInTheDocument();
  });
});

describe("DataGridFilterMenu custom operators", () => {
  it("starts a new row on an operator that can narrow rows under client filtering", async () => {
    expect(await newRowOperatorText("client")).not.toContain("In region");
  });

  it("starts a new row on the first declared custom operator under server filtering", async () => {
    expect(await newRowOperatorText("server")).toContain("In region");
  });
});

describe("DataGridFilterMenu custom operator without a value", () => {
  it("keeps the page and the badge until the row gets a value", async () => {
    const rows = Array.from({ length: 10 }, (_, i): Row => ({ id: `r${i}`, name: i % 2 ? "Tokyo" : "Berlin" }));
    const inRegion = { id: "inRegion", label: "In region", match: (text: string) => text === "Tokyo" };
    const pages: number[] = [];
    await render(
      <DataGridProvider data={rows} columns={[{ id: "name", header: "Name", accessorKey: "name", filter: { operators: [inRegion] } }]} getRowId={(r) => r.id} pageSize={2} defaultPage={4} onPageChange={(page) => pages.push(page)}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Add filter"]')!);
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(1);
    expect(pages).toEqual([]);
    expect(document.querySelector("[data-grid-filter-count]")).toBeNull();
    await userEvent.type(document.querySelector<HTMLElement>('[data-grid-filter-row] input[aria-label="Filter value"]')!, "asia");
    await expect.poll(() => document.querySelector("[data-grid-filter-count]")?.textContent).toBe("1");
    expect(pages).toEqual([1]);
  });
});

describe("DataGridFilterMenu column change", () => {
  it("keeps the operator when the new column offers no operator", async () => {
    type RegionRow = { id: string; name: string; region: string };
    const regionColumns: readonly ColumnDef<RegionRow, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "region", header: "Region", accessorKey: "region", filter: { operators: [{ id: "inRegion", label: "In region" }] } },
    ];
    let filters: unknown = null;
    await render(
      <DataGridProvider data={[]} columns={regionColumns} getRowId={(r) => r.id} onFilterStateChange={(next) => (filters = next)}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Add filter"]')!);
    await userEvent.click(document.querySelector<HTMLElement>('[data-grid-filter-row] [aria-label="Filter column"]')!);
    await page.getByRole("option", { name: "Region", exact: true }).click();
    await expect.poll(() => filters).toMatchObject([{ columnId: "region", operator: "contains" }]);
  });
});

describe("DataGridFilterMenu custom operator list", () => {
  async function operatorOptions(filterMode: "client" | "server") {
    await newRowOperatorText(filterMode);
    await userEvent.click(document.querySelector<HTMLElement>('[data-grid-filter-row] [aria-label="Filter operator"]')!);
    await expect.poll(() => document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0);
    return [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent ?? "");
  }

  it("hides a custom operator from the operator list under client filtering", async () => {
    const options = await operatorOptions("client");
    expect(options.length).toBeGreaterThan(0);
    expect(options.some((text) => text.includes("In region"))).toBe(false);
  });

  it("lists a custom operator under server filtering", async () => {
    const options = await operatorOptions("server");
    expect(options.some((text) => text.includes("In region"))).toBe(true);
  });
});

describe("DataGridFilterMenu row grouping", () => {
  async function openWithOneRow() {
    await render(
      <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    const add = document.querySelector<HTMLButtonElement>('button[aria-label="Add filter"]');
    await userEvent.click(add!);
  }

  it("keeps field, operator, value and remove in one group and the drag handle outside it", async () => {
    await openWithOneRow();
    const segments = document.querySelector<HTMLElement>("[data-grid-filter-segments]")!;
    expect(segments.getAttribute("data-slot")).toBe("button-group");
    expect(segments.querySelector('[aria-label="Filter column"]')).not.toBeNull();
    expect(segments.querySelector('[aria-label="Filter operator"]')).not.toBeNull();
    expect(segments.querySelector("[data-grid-filter-value]")).not.toBeNull();
    expect(segments.querySelector('[aria-label="Remove filter"]')).not.toBeNull();
    expect(segments.querySelector('[aria-label="Reorder filter"]')).toBeNull();
    expect(document.querySelector('[data-grid-filter-row] > [aria-label="Reorder filter"]')).not.toBeNull();
  });

  it("tabs through column, operator, value, remove, then the drag handle", async () => {
    await openWithOneRow();
    const column = document.querySelector<HTMLElement>('[aria-label="Filter column"]')!;
    column.focus();
    const order: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      order.push(document.activeElement?.getAttribute("aria-label") ?? null);
    }
    expect(order[0]).toBe("Filter operator");
    expect(order[2]).toBe("Remove filter");
    expect(order[3]).toBe("Reorder filter");
  });

  it("keeps an open operator list inside a region for axe", async () => {
    await openWithOneRow();
    await userEvent.click(document.querySelector<HTMLElement>('[data-grid-filter-row] [aria-label*="perator" i]')!);
    await expect.poll(() => document.querySelector('[data-slot="select-content"]')).not.toBeNull();
    const results = await axe.run(document.body, { runOnly: ["region"] });
    expect(violationsOutsideFocusGuards(results)).toEqual([]);
  });

  it("has no axe violations and does not overflow at a narrow viewport", async () => {
    await openWithOneRow();
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(violationsOutsideFocusGuards(results)).toEqual([]);
    const popover = document.querySelector<HTMLElement>("[data-grid-filter-menu]")!.parentElement!;
    expect(popover.scrollWidth).toBeLessThanOrEqual(popover.clientWidth);
  });
});

describe("DataGridFilterMenu row alignment", () => {
  it("keeps segment edges, the join column and the drag handle at the same x on every row", async () => {
    await render(
      <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    const add = document.querySelector<HTMLButtonElement>('button[aria-label="Add filter"]');
    await userEvent.click(add!);
    await userEvent.click(add!);
    const edges = (row: Element) =>
      ['[aria-label="Filter column"]', '[aria-label="Filter operator"]', "[data-grid-filter-value]", '[aria-label="Remove filter"]', '[aria-label="Reorder filter"]', "[data-grid-filter-segments]"].map((selector) => {
        const rect = row.querySelector(selector)!.getBoundingClientRect();
        return [Math.round(rect.left), Math.round(rect.right)];
      });
    const [first, second] = [...document.querySelectorAll("[data-grid-filter-row]")];
    expect(edges(second!)).toEqual(edges(first!));
  });
});

describe("DataGridFilterMenu group header summary", () => {
  it("states the group join before the icon group, which stays inside the box", async () => {
    await render(
      <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    expect(document.querySelector("[data-grid-filter-group-summary]")).toBeNull();
    await userEvent.click(document.querySelector<HTMLElement>('[data-grid-filter-menu] button[aria-label="Add group"]')!);
    const summary = document.querySelector<HTMLElement>("[data-grid-filter-group-summary]")!;
    expect(summary.textContent).toBe("Any of the following are true…");
    const header = document.querySelector<HTMLElement>("[data-grid-filter-group-header]")!;
    const box = header.closest("[data-grid-filter-group]")!.getBoundingClientRect();
    // a narrow box wraps the icon group under the summary, so the full summary stays readable
    const text = summary.getBoundingClientRect();
    const icons = header.getBoundingClientRect();
    expect(text.right <= icons.left || text.bottom <= icons.top).toBe(true);
    expect(header.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(violationsOutsideFocusGuards(results)).toEqual([]);
  });
});

describe("DataGridFilterMenu group Not toggle", () => {
  const notToggle = () => document.querySelector<HTMLButtonElement>('[data-grid-filter-group-header] button[aria-label="Not: negate the filter group"]')!;
  const summary = () => document.querySelector<HTMLElement>("[data-grid-filter-group-summary]")!.textContent;

  it("negates the group, follows the summary, and reports aria-pressed", async () => {
    await render(
      <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id}>
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    await userEvent.click(document.querySelector<HTMLElement>('[data-grid-filter-menu] button[aria-label="Add group"]')!);
    expect(notToggle().getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(notToggle());
    expect(notToggle().getAttribute("aria-pressed")).toBe("true");
    expect(summary()).toBe("None of the following are true…");
    await userEvent.click(notToggle());
    expect(notToggle().getAttribute("aria-pressed")).toBe("false");
    expect(summary()).toBe("Any of the following are true…");
  });

  it("reads a negated and group as not all, and renders custom labels", async () => {
    await render(
      <DataGridProvider
        data={[]}
        columns={columns}
        getRowId={(r) => r.id}
        defaultFilterState={[{ join: "and", not: true, filters: [{ columnId: "name", operator: "contains", value: "a" }] }]}
        labels={{ toolbar: { filterGroupNot: "Nicht", filterGroupNotAriaLabel: "Gruppe verneinen" } }}
      >
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    expect(summary()).toBe("Not all of the following are true…");
    const toggle = document.querySelector<HTMLButtonElement>('[data-grid-filter-group-header] button[aria-label="Gruppe verneinen"]')!;
    expect(toggle.textContent).toBe("Nicht");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(violationsOutsideFocusGuards(results)).toEqual([]);
  });
});

describe("DataGridFilterMenu nested group width", () => {
  it("keeps every value field at least 7rem wide inside a group of the docs demo, so its text stays readable", async () => {
    await page.viewport(1024, 768);
    await render(<DataGridSortingFilteringDemo />);
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(3);
    const popup = document.querySelector<HTMLElement>("[data-slot=popover-content]")!;
    const widths = [...popup.querySelectorAll<HTMLElement>("[data-grid-filter-value]")].map((el) => el.offsetWidth);
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(7 * rem);
  });
});

describe("DataGridFilterMenu trigger widths and class slots", () => {
  type LetterRow = { id: string; a: string; b: string; c: string };
  const LONG_HEADER = "A column header that runs to sixty characters for this test.";
  const letterColumns = (headerA: string): readonly ColumnDef<LetterRow, unknown>[] => [
    { id: "a", header: headerA, accessorKey: "a" },
    { id: "b", header: "B", accessorKey: "b" },
    { id: "c", header: "C", accessorKey: "c" },
  ];

  async function openOneRow(headerA: string, classNames?: DataGridFilterMenuClassNames) {
    await page.viewport(1024, 768);
    await render(
      <DataGridProvider data={[]} columns={letterColumns(headerA)} getRowId={(r) => r.id} defaultFilterState={[{ columnId: "a", operator: "contains", value: "x" }]}>
        <DataGridFilterMenu classNames={classNames} />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(1);
    return document.querySelector<HTMLElement>('[data-grid-filter-row] [aria-label="Filter column"]')!;
  }
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);

  it("keeps the column select at least 8rem wide when every column header is one letter", async () => {
    const trigger = await openOneRow("A");
    expect(trigger.offsetWidth).toBeGreaterThanOrEqual(8 * rem());
  });

  it("caps the column select at 14rem and truncates a 60-character header inside it", async () => {
    const trigger = await openOneRow(LONG_HEADER);
    expect(trigger.offsetWidth).toBeLessThanOrEqual(14 * rem());
    const value = trigger.querySelector<HTMLElement>('[data-slot="select-value"]')!;
    expect(value.getBoundingClientRect().right).toBeLessThanOrEqual(trigger.getBoundingClientRect().right);
  });

  it("merges every classNames slot into its element", async () => {
    const slotSelectors: Record<keyof DataGridFilterMenuClassNames, string> = {
      columnTrigger: '[aria-label="Filter column"]',
      operatorTrigger: '[aria-label="Filter operator"]',
      valueInput: "[data-grid-filter-value]",
      joinLabel: "[data-grid-filter-connector]",
    };
    await openOneRow("A", { columnTrigger: "slot-columnTrigger", operatorTrigger: "slot-operatorTrigger", valueInput: "slot-valueInput", joinLabel: "slot-joinLabel" });
    const row = document.querySelector("[data-grid-filter-row]")!;
    const missing = Object.entries(slotSelectors)
      .filter(([slot, selector]) => !row.querySelector(selector)?.classList.contains(`slot-${slot}`))
      .map(([slot]) => slot);
    expect(missing).toEqual([]);
  });
});
