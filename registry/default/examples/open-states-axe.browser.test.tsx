import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import type { ComponentType, ReactNode } from "react";
import axe from "axe-core";
import "@/app/global.css";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type AnyColumnDef, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridFilterValueInput } from "@/registry/default/blocks/data-grid-toolbar/filter-value-input";
import { DataGridImportButton, type ImportContext } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridComments } from "@/registry/default/blocks/data-grid-comments/data-grid-comments";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "@/registry/default/blocks/data-grid-server/tree-fake-server.test-helper";
import CellTypesDemo from "./data-grid-cell-types-demo";
import ContextMenuDemo from "./data-grid-context-menu-demo";
import DatePickerDemo from "./data-grid-date-picker-demo";
import DateTimeDemo from "./data-grid-date-time-demo";
import FilterOperatorsDemo from "./data-grid-filter-operators-demo";
import HeaderFilterDemo from "./data-grid-header-filter-demo";
import ServerFilterDemo from "./data-grid-server-filter-demo";
import LookupDemo from "./data-grid-lookup-demo";
import MultiSelectDemo from "./data-grid-multi-select-demo";
import SortListDemo from "./data-grid-sort-list-demo";

vi.mock("nuqs/adapters/next/app", async () => {
  const { NuqsTestingAdapter } = await import("nuqs/adapters/testing");
  const { createElement } = await import("react");
  return { NuqsAdapter: ({ children }: { children: ReactNode }) => createElement(NuqsTestingAdapter, { searchParams: "", children }) };
});

// Base UI's focus guards are its own focus-trap internals, not grid markup.
const UPSTREAM_INTERNALS = [["[data-base-ui-focus-guard]"]];

// The shadcn menus, selects and tooltips portal to <body>, outside every landmark: an upstream trait, exempt from `region` only.
const UPSTREAM_POPUPS = '[role="menu"], [data-slot="select-content"], [data-slot="tooltip-content"]';
const isUpstreamPortalRegion = (rule: string, target: readonly unknown[]) => {
  const portal = rule === "region" ? document.querySelector(String(target[0]))?.closest("[data-base-ui-portal]") : null;
  return portal?.querySelector(UPSTREAM_POPUPS) != null;
};

// an endless spinner or pulse never finishes, so only finite time-based animations are awaited
const finiteAnimations = (animations: Animation[]) => animations.filter((animation) => animation.timeline === document.timeline && animation.effect?.getTiming().iterations !== Infinity);

/** Every axe rule on the page, as `rule target` lines; a popup mid fade-in fails contrast, so time-based animations finish first. */
async function violations(): Promise<string[]> {
  await Promise.allSettled(finiteAnimations(document.getAnimations()).map((animation) => animation.finished));
  const result = await axe.run({ include: [["body"]], exclude: UPSTREAM_INTERNALS });
  return result.violations.flatMap((v) => v.nodes.filter((n) => !isUpstreamPortalRegion(v.id, n.target)).map((n) => `${v.id} ${n.target.join(" ")}`));
}

/** Resolves once `done` holds, or silently after 5 s. A caller that needs the outcome checks it. */
const until = (done: () => boolean) => vi.waitFor(() => expect(done()).toBe(true), { timeout: 5000 }).catch(() => undefined);

/** Waits for a popup's enter transition to start, its content to load, and its own finite animations to finish. */
async function settled(popup: Element) {
  await until(() => !popup.hasAttribute("data-starting-style") && !popup.matches('[aria-busy="true"], :has([aria-busy="true"])'));
  await Promise.allSettled(finiteAnimations(popup.getAnimations({ subtree: true })).map((animation) => animation.finished));
}

const cellReady = () => expect.poll(() => document.querySelector('[role="gridcell"]'), { timeout: 6000 }).not.toBeNull();

async function openWithKeyboard(trigger: HTMLElement | SVGElement, popupRole: string) {
  trigger.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.querySelector(`[role="${popupRole}"]`)).not.toBeNull();
}

const POPUP = '[role="dialog"], [role="menu"], [role="listbox"]';
// a closed popup can stay mounted while hidden, so only a shown one counts
const openPopups = () => [...document.querySelectorAll(POPUP)].filter((popup) => !popup.closest("main") && popup.checkVisibility());
const popupOpen = () => openPopups().length > 0;

/** Presses Escape until no more than `baseline` popups show, at most 3 times; each press waits for one popup to close. */
async function closePopups(baseline = 0) {
  for (let i = 0; i < 3 && openPopups().length > baseline; i++) {
    const before = openPopups().length;
    await userEvent.keyboard("{Escape}");
    await until(() => openPopups().length < before);
  }
}

/** Opens each popup trigger inside `container` by keyboard, checks every rule, and closes it again; `max` bounds the count. Returns how many opened. */
async function sweepTriggers(container: ParentNode, where: string, max: number, nested = 0): Promise<number> {
  let opened = 0;
  const baseline = openPopups().length;
  const seen = new Set<string>();
  const triggers = [...container.querySelectorAll<HTMLElement>('button[aria-haspopup], [role="combobox"], [data-grid-header-filter-trigger], [data-grid-header-menu-trigger]')]
    .filter((trigger) => {
      const key = trigger.hasAttribute("data-grid-header-filter-trigger") ? "header filter" : trigger.hasAttribute("data-grid-header-menu-trigger") ? "header menu" : (trigger.getAttribute("aria-label") ?? trigger.textContent?.trim() ?? "");
      if (seen.has(key) || trigger.closest('[role="gridcell"]') || trigger.getAttribute("aria-expanded") === "true") return false;
      seen.add(key);
      return true;
    })
    .slice(0, max);
  for (const trigger of triggers) {
    if (!trigger.isConnected || trigger.matches(":disabled, [aria-disabled='true']")) continue;
    const name = `${where} > ${trigger.getAttribute("aria-label") ?? trigger.textContent?.trim().slice(0, 30)}`;
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await until(() => openPopups().length > baseline);
    const opening = openPopups().at(-1);
    if (opening) await settled(opening);
    expect.soft(await violations(), name).toEqual([]);
    const popups = openPopups();
    expect.soft(popups.length, `${name} opens a popup`).toBeGreaterThan(baseline);
    if (popups.length > baseline) opened++;
    if (nested > 0 && popups.length > baseline) await sweepTriggers(popups.at(-1)!, name, nested);
    await closePopups(baseline);
    expect.soft(openPopups().length, `${name} closes before the next trigger`).toBe(baseline);
  }
  return opened;
}

type Person = { id: string; name: string; age: number };
const people = defineColumns<Person>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
] as const);
const alice = { id: "alice", name: "Alice" };

const treeColumns = defineColumns<TreeRow>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 }] as const);

function FailedTree({ server }: { server: ReturnType<typeof fakeTreeServer> }) {
  const { gridProps } = useDataGridServerRows<TreeRow>({
    mode: "scroll", fetchRows: server.fetchRows, getParentId: (row) => row.parent, hasChildren: server.hasChildren,
    defaultExpanded: { mode: "collapsed", ids: ["r0"] },
  });
  return <DataGrid {...gridProps} tree={treeData} columns={treeColumns} density="compact" className="h-[160px]" aria-label="Tree" />;
}

function CommentsGrid() {
  const comments = useDataGridComments({
    currentUser: alice,
    defaultComments: [{ id: "c1", rowId: "a", columnId: "name", text: "Mine", author: alice, createdAt: Date.UTC(2026, 0, 5), updatedAt: 1, version: 1, writeId: "w0", resolved: false }],
  });
  return (
    <main>
      <DataGridProvider defaultData={[{ id: "a", name: "Ann", age: 3 }]} columns={people} getRowId={(r) => r.id} plugins={[comments.plugin]}>
        <DataGridRoot aria-label="People" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </main>
  );
}

const editorOpen = () => document.activeElement?.matches("input, textarea") === true || popupOpen();

// the columns that open an editor on Enter; a read-only column and a check box column open none
const EDITABLE_COLUMNS = new Map<ComponentType, readonly string[]>([
  [CellTypesDemo, ["name", "age", "level", "role", "joined", "price", "link", "notes", "score"]],
  [DatePickerDemo, ["name", "joined", "joinedTrigger"]],
  [DateTimeDemo, ["title", "berlin", "newYork"]],
  [LookupDemo, ["item", "customer"]],
  [MultiSelectDemo, ["title", "labels"]],
]);

// the editor columns whose popup shows a calendar month caption
const CAPTION_COLUMNS = new Map<ComponentType, readonly string[]>([
  [CellTypesDemo, ["joined"]],
  [DatePickerDemo, ["joined"]],
  [DateTimeDemo, ["berlin", "newYork"]],
]);

/** The calendar nav overlays the month caption, so axe leaves its contrast undecided; with the nav hidden axe measures it. */
async function captionContrast(): Promise<string> {
  const nav = document.querySelector<HTMLElement>(".rdp-nav");
  if (nav) nav.style.visibility = "hidden";
  const result = await axe.run({ include: [[".rdp-caption_label"]] }, { runOnly: ["color-contrast"] });
  if (nav) nav.style.visibility = "";
  return result.passes.length > 0 ? "passes" : `${result.violations.length} violations, ${result.incomplete.length} undecided`;
}

const activeColumnId = () => document.activeElement?.closest('[role="gridcell"]')?.getAttribute("data-column-id");

const demos = import.meta.glob<{ default: ComponentType }>("./*-demo.tsx", { eager: true });
const demoEntries = Object.entries(demos).map(([path, mod]) => [path.slice(2, -4), mod.default] as const);

// a broken trigger selector would open nothing and pass every demo, so each demo states whether it opens a popup
const DEMOS_WITH_POPUPS = new Set<string>([
  "announcements", "checked-rows", "column-drag", "column-groups", "column-layout", "context-menu",
  "context-menu-slots", "cursor-query", "events", "export-all", "filter-operators", "header-filter", "i18n",
  "io", "learn-failures", "learn-server-rows", "learn-streaming", "learn-style", "learn-toolbar",
  "pagination", "pagination-react-query", "pagination-swr", "pinned-rows", "pinning", "playground", "print",
  "remember-view", "row-grouping", "row-markers", "save-query", "selection-query", "server-filter",
  "server-query", "server-side", "server-totals", "sort-list", "sorting-filtering", "spreadsheet", "stream-rate",
  "styling-patterns", "toolbar", "url-pages", "url-state", "views",
].map((name) => `data-grid-${name}-demo`));

describe("axe on every demo, closed and with each popup open", () => {
  it.each(demoEntries)("%s", async (name, Demo) => {
    await page.viewport(1280, 800);
    await render(<main><Demo /></main>);
    await expect.poll(() => document.querySelector('main [role="grid"], main [role="treegrid"]'), { timeout: 6000 }).not.toBeNull();
    // a demo that loads its rows checks its loaded state; one that always loads checks the busy state after 5 s
    await until(() => document.querySelector('main [aria-busy="true"]') === null);
    expect.soft(await violations(), `${name} closed`).toEqual([]);
    const opened = await sweepTriggers(document.querySelector("main")!, name, 8, 3);
    await closePopups();
    expect(opened > 0, `${name} opens a popup`).toBe(DEMOS_WITH_POPUPS.has(name));
  }, 120_000);
});

afterEach(() => document.documentElement.classList.remove("dark"));

describe.each(["light", "dark"] as const)("axe on open grid popups, %s theme", (theme) => {
  const setTheme = () => document.documentElement.classList.toggle("dark", theme === "dark");

  it("the first column's header menu marks Move start disabled", async () => {
    setTheme();
    await render(<main><ContextMenuDemo /></main>);
    await cellReady();
    await openWithKeyboard(document.querySelector<HTMLElement>("[data-grid-header-menu-trigger]")!, "menu");
    const moveStart = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Move start"));
    expect(moveStart?.getAttribute("aria-disabled")).toBe("true");
    expect(await violations()).toEqual([]);
  });

  it("the Sorts popover with two sorts", async () => {
    setTheme();
    await render(<main><SortListDemo /></main>);
    await cellReady();
    await openWithKeyboard(page.getByRole("button", { name: "Sorts" }).element(), "dialog");
    await userEvent.click(page.getByRole("button", { name: "Add sort" }));
    expect(await violations()).toEqual([]);
  });

  it("a header filter's value list", async () => {
    setTheme();
    await render(<main><HeaderFilterDemo /></main>);
    await cellReady();
    await openWithKeyboard(document.querySelector<HTMLElement>("[data-grid-header-filter-trigger]")!, "listbox");
    expect(await violations()).toEqual([]);
    // axe cannot see the drawn check box behind aria-hidden, so its checked fill is compared with the primary color
    document.querySelector<HTMLElement>('[role="option"]')!.click();
    const box = () => document.querySelector<HTMLElement>('[role="option"][aria-selected="true"] > [aria-hidden="true"]');
    await expect.poll(box).not.toBeNull();
    const primary = document.body.appendChild(Object.assign(document.createElement("span"), { className: "bg-primary" }));
    expect(getComputedStyle(box()!).backgroundColor).toBe(getComputedStyle(primary).backgroundColor);
    primary.remove();
  });

  it("the counts of a header filter, the highlighted one included", async () => {
    setTheme();
    await render(<main><ServerFilterDemo /></main>);
    await cellReady();
    await openWithKeyboard(page.getByRole("button", { name: "Filter Customer" }).element(), "listbox");
    await expect.poll(() => document.querySelector('[role="option"][data-active] > span:last-child')?.textContent).toMatch(/\d/);
    expect(await violations()).toEqual([]);
  });

  it("the filter menu's value list for is any of", async () => {
    setTheme();
    const city: ColumnDef<{ id: string; city: string }, unknown> = { id: "city", header: "City", accessorKey: "city", type: "text" };
    await render(
      <main>
        <DataGridProvider data={[{ id: "1", city: "Berlin" }, { id: "2", city: "Bonn" }]} columns={[city]} getRowId={(r) => r.id}>
          <DataGridFilterValueInput column={city as AnyColumnDef} operator="isAnyOf" value={["Berlin"]} onValueChange={() => {}} />
        </DataGridProvider>
      </main>,
    );
    await openWithKeyboard(document.querySelector<HTMLElement>("main button")!, "dialog");
    expect(await violations()).toEqual([]);
  });

  it("the cell editors of every cell type", async () => {
    setTheme();
    for (const [Demo, editable] of EDITABLE_COLUMNS) {
      const { unmount } = await render(<main><Demo /></main>);
      await cellReady();
      // ArrowRight walks every column, so the grid scrolls a column outside the view into it
      await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="0"] [role="gridcell"]')!);
      const seen = new Set<string>();
      const opened: string[] = [];
      const captioned: string[] = [];
      for (let columnId = activeColumnId(); columnId && !seen.has(columnId); columnId = activeColumnId()) {
        seen.add(columnId);
        await userEvent.keyboard("{Enter}");
        if (editable.includes(columnId)) await until(editorOpen);
        if (editorOpen()) opened.push(columnId);
        const popup = openPopups().at(-1);
        if (popup) await settled(popup);
        expect.soft(await violations(), `${Demo.name} ${columnId} editor`).toEqual([]);
        if (document.querySelector(".rdp-caption_label")) {
          captioned.push(columnId);
          expect.soft(await captionContrast(), `${Demo.name} ${columnId} month caption`).toBe("passes");
        }
        await closePopups();
        await userEvent.keyboard("{Escape}");
        await userEvent.keyboard("{ArrowRight}");
      }
      expect.soft(opened, `${Demo.name} opens an editor in each editable column`).toEqual(editable);
      expect.soft(captioned, `${Demo.name} checks the month caption of each calendar`).toEqual(CAPTION_COLUMNS.get(Demo) ?? []);
      await unmount();
    }
  }, 120_000);

  it("the cell menu with Delete row highlighted", async () => {
    setTheme();
    await render(<main><ContextMenuDemo /></main>);
    await cellReady();
    await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="0"] [role="gridcell"]')!);
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.poll(() => document.querySelector('[role="menu"]')).not.toBeNull();
    const highlighted = () => document.querySelector('[role="menuitem"][data-highlighted]')?.textContent ?? "";
    for (let i = 0; i < 30 && !highlighted().startsWith("Delete row"); i++) await userEvent.keyboard("{ArrowDown}");
    expect(highlighted()).toMatch(/^Delete row/);
    expect(await violations()).toEqual([]);
  });

  it.each([
    ["over loaded rows", [{ id: "a", name: "Ann", age: 3 }]],
    ["in place of rows", []],
  ] as const)("the error bar %s", async (_case, rows) => {
    setTheme();
    await render(
      <main>
        <DataGridProvider data={rows} columns={people} getRowId={(row) => row.id}>
          <DataGridRoot aria-label="People" className="h-[160px]" error={new Error("offline")} onRetry={() => {}}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </main>,
    );
    if (rows.length > 0) await cellReady();
    await expect.poll(() => document.querySelector("[data-grid-error-state]")?.textContent).toContain("Could not load rows");
    expect(await violations()).toEqual([]);
    // an undecided contrast also passes violations(), so the bar's text must be measured
    const contrast = await axe.run({ include: [["[data-grid-error-state]"]] }, { runOnly: ["color-contrast"] });
    expect(contrast.incomplete).toEqual([]);
    expect(contrast.passes.length).toBeGreaterThan(0);
  });

  it("a server tree parent whose children failed to load", async () => {
    setTheme();
    const server = fakeTreeServer(treeRowsOf(3), { hold: (request) => request.tree?.parentId === "r0" });
    await render(<main><FailedTree server={server} /></main>);
    await expect.poll(() => server.parked.length).toBe(1);
    server.release(new Error("down"));
    const retry = page.getByRole("button", { name: "Retry loading root 0" });
    await expect.element(retry).toHaveAttribute("title", "Retry loading root 0");
    expect(retry.element().querySelector("[data-grid-load-failed]")).not.toBeNull();
    expect(await violations()).toEqual([]);
  });

  it("the filter menu with a filter row and its nested selects", async () => {
    setTheme();
    await render(<main><FilterOperatorsDemo /></main>);
    await cellReady();
    await openWithKeyboard(page.getByRole("button", { name: /^Filter/ }).first().element(), "dialog");
    await userEvent.click(page.getByRole("button", { name: "Add filter" }));
    await expect.element(page.getByRole("combobox", { name: "Filter column" })).toBeInTheDocument();
    expect.soft(await violations(), "filter row").toEqual([]);
    expect(await sweepTriggers(document.querySelector('[role="dialog"]')!, "filter row", 6)).toBeGreaterThan(0);
  }, 60_000);

  it("the sort rows and their nested selects", async () => {
    setTheme();
    await render(<main><SortListDemo /></main>);
    await cellReady();
    await openWithKeyboard(page.getByRole("button", { name: "Sorts" }).element(), "dialog");
    await userEvent.click(page.getByRole("button", { name: "Add sort" }));
    expect(await sweepTriggers(document.querySelector('[role="dialog"]')!, "sort row", 4)).toBeGreaterThan(0);
  }, 60_000);

  it("hover states of a menu item, a row, and a toolbar button", async () => {
    setTheme();
    const sorts = await render(<main><SortListDemo /></main>);
    await cellReady();
    await userEvent.hover(page.getByRole("button", { name: "Sorts" }));
    expect.soft(await violations(), "hovered toolbar button").toEqual([]);
    await userEvent.hover(page.getByRole("row").nth(2));
    expect.soft(await violations(), "hovered row").toEqual([]);
    await sorts.unmount();
    await render(<main><ContextMenuDemo /></main>);
    await userEvent.click(page.elementLocator(document.querySelectorAll<HTMLElement>("[data-grid-header-menu-trigger]")[1]!));
    await expect.poll(() => document.querySelector('[role="menuitem"]')).not.toBeNull();
    await userEvent.hover(page.getByRole("menuitem").first());
    expect.soft(await violations(), "hovered menu item").toEqual([]);
  }, 60_000);

  it("the comment popover", async () => {
    setTheme();
    await render(<CommentsGrid />);
    await expect.poll(() => document.querySelector(gridAttrSelector("commentMarker"))).not.toBeNull();
    document.querySelector<HTMLElement>(gridAttrSelector("commentMarker"))!.click();
    await expect.poll(() => document.querySelector(gridAttrSelector("commentsPopup"))).not.toBeNull();
    expect(await violations()).toEqual([]);
  });

  it("each import step", async () => {
    setTheme();
    await render(
      <main>
        <DataGridProvider data={[] as Person[]} columns={people} getRowId={(row) => row.id}>
          <DataGridImportButton createRow={(i): Person => ({ id: `n${i}`, name: "", age: 0 })} onImport={(_rows: Person[], _ctx: ImportContext) => Promise.resolve()} checkImport={() => ({ rejected: [{ rowIndex: 0, columnId: "name", message: "name is taken" }], summary: { created: 1 } })} />
          <DataGridRoot aria-label="People" className="h-[160px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </main>,
    );
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    await settled(page.getByRole("dialog").element());
    expect.soft(await violations(), "import file step").toEqual([]);
    await userEvent.upload(page.elementLocator(document.querySelector('input[type="file"]')!), new File(["Name,Age,Extra\nAnn,x,1\nBo,3,2"], "p.csv", { type: "text/csv" }));
    await expect.element(page.getByText("1 invalid")).toBeInTheDocument();
    expect.soft(await violations(), "import map and preview step").toEqual([]);
    expect(await sweepTriggers(document.querySelector('[role="dialog"]')!, "import mapping", 4)).toBeGreaterThan(0);
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    await expect.element(page.getByText("name is taken")).toBeInTheDocument();
    expect.soft(await violations(), "import check step").toEqual([]);
  }, 60_000);
});
