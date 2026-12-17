import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
  viewIndexes,
  type ColumnLayout,
  type DataChange,
  type Keymap,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import {
  DataGridContextMenu,
  DataGridHeaderDropdown,
  type CellMenuItemsCtx,
  type DataGridContextMenuProps,
} from "./data-grid-context-menu";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply
import "@/app/global.css";

function touchConstructible(): boolean {
  try {
    new Touch({ identifier: 0, target: document.body });
    return true;
  } catch {
    return false;
  }
}

type Row = { id: string; name: string; email: string };

function makeRows(): Row[] {
  return [
    { id: "r0", name: "Alice", email: "alice@example.com" },
    { id: "r1", name: "Bob", email: "bob@example.com" },
    { id: "r2", name: "Carol", email: "carol@example.com" },
  ];
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
] as const);

/** Native `contextmenu` at `element`'s center — same event `ContextMenuTrigger`/our own resolver listen for. */
function rightClick(element: Element): void {
  const rect = element.getBoundingClientRect();
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  );
}

function gridCell(rowText: string, columnId: string): HTMLElement {
  return [...document.querySelectorAll<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)].find((c) =>
    c.textContent?.includes(rowText),
  )!;
}

// The cell menu re-renders the grid (selectCell in onContextMenu), which detaches `page`'s locator
// scope from the body-portal the menu renders into — so cell-surface items are looked up via the
// live `document`, the same way this file already reads menu text (see the "hides …" assertions).
function menuItem(name: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(name));
}

function renderGrid(
  opts: {
    onDataChange?: (next: readonly Row[], change: DataChange<Row>) => void;
    createRow?: () => Row;
    duplicateRow?: (row: Row) => Row;
    readOnly?: boolean;
    rowMarkers?: "none" | "number" | "checkbox" | "both";
    keymap?: Keymap;
    columns?: typeof columns;
    enableColumnResize?: boolean;
    onColumnLayoutChange?: (next: ColumnLayout) => void;
    onColumnResizing?: (ctx: { columnId: string; width: number }) => void;
    getCellMenuItems?: DataGridContextMenuProps["getCellMenuItems"];
    getHeaderMenuItems?: DataGridContextMenuProps["getHeaderMenuItems"];
    /** Wires `renderHeaderMenu` to the add-on's `DataGridHeaderDropdown` (header-surface resolver coverage). */
    headerDropdown?: boolean;
  } = {},
) {
  return render(
    <DataGridProvider
      enableRowDelete
      data={makeRows()}
      columns={opts.columns ?? columns}
      getRowId={(r) => r.id}
      onDataChange={opts.onDataChange}
      createRow={opts.createRow}
      duplicateRow={opts.duplicateRow}
      rowMarkers={opts.rowMarkers}
      enableColumnResize={opts.enableColumnResize}
      onColumnLayoutChange={opts.onColumnLayoutChange}
      onColumnResizing={opts.onColumnResizing}
      readOnly={opts.readOnly}
      keymap={opts.keymap}
    >
      <DataGridContextMenu
        getCellMenuItems={opts.getCellMenuItems}
        getHeaderMenuItems={opts.getHeaderMenuItems}
      >
        <DataGridRoot
          className="h-[300px]"
          renderHeaderMenu={opts.headerDropdown ? (ctx) => <DataGridHeaderDropdown {...ctx} /> : undefined}
        >
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridContextMenu>
    </DataGridProvider>,
  );
}

const totals: Row = { id: "totals", name: "Total", email: "" };

/** Same shape as `renderGrid`, plus a `data-grid-pinned-rows` top band — exercises the resolver's
 * pinned-top offset and pinned-cell exclusion end to end through the real
 * hook -> plugin rowBands -> root.tsx pipeline, not a hand-built DOM fixture. */
function PinnedGridWithMenu(props: {
  top: readonly Row[];
  onDataChange?: (next: readonly Row[], change: DataChange<Row>) => void;
}) {
  const { plugin: pinnedPlugin } = useDataGridPinnedRows({ topRows: props.top });
  return (
    <DataGridProvider
      enableRowDelete
      data={makeRows()}
      columns={columns}
      getRowId={(r) => r.id}
      onDataChange={props.onDataChange}
      duplicateRow={(row) => ({ ...row, id: `copy-${row.id}` })}
      plugins={[pinnedPlugin]}
    >
      <DataGridContextMenu>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridContextMenu>
    </DataGridProvider>
  );
}

const frames = async (count: number) => {
  for (let i = 0; i < count; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
};

describe("DataGridContextMenu — cell surface", () => {
  it("right-click on a cell opens the menu with Copy and Delete row", async () => {
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    await vi.waitFor(() => expect(menuItem("Delete row")).toBeTruthy());
  });

  it("Clear contents clears the right-clicked cell's value", async () => {
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Clear contents")).toBeTruthy());
    menuItem("Clear contents")!.click();
    await expect.poll(() => gridCell("", "name")?.textContent).toBe("");
  });

  it("Insert row below adds a row and fires onDataChange exactly once", async () => {
    const onDataChange = vi.fn();
    let counter = 0;
    await renderGrid({ onDataChange, createRow: () => ({ id: `new-${counter++}`, name: "New", email: "" }) });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    rightClick(gridCell("Bob", "name"));
    await vi.waitFor(() => expect(menuItem("Insert row below")).toBeTruthy());
    menuItem("Insert row below")!.click();

    await expect.poll(() => onDataChange.mock.calls.length).toBe(1);
    const [next, change] = onDataChange.mock.calls[0] as [readonly Row[], DataChange<Row>];
    expect(next.map((r) => r.id)).toEqual(["r0", "r1", "new-0", "r2"]);
    expect(change.source).toBe("row-operation");
  });

  it("hides Insert row above/below when no createRow prop is given", async () => {
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    expect(document.querySelector('[role="menuitem"]')?.ownerDocument.body.textContent).not.toContain("Insert row");
  });

  it("hides Duplicate row when no duplicateRow prop is given", async () => {
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    expect(document.querySelector('[role="menuitem"]')?.ownerDocument.body.textContent).not.toContain("Duplicate row");
  });

  it("Duplicate row inserts duplicateRow's copy and fires onDataChange exactly once", async () => {
    const onDataChange = vi.fn();
    let counter = 0;
    await renderGrid({ onDataChange, duplicateRow: (row) => ({ ...row, id: `copy-${counter++}` }) });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    rightClick(gridCell("Bob", "name"));
    await vi.waitFor(() => expect(menuItem("Duplicate row")).toBeTruthy());
    menuItem("Duplicate row")!.click();

    await expect.poll(() => onDataChange.mock.calls.length).toBe(1);
    const [next, change] = onDataChange.mock.calls[0] as [readonly Row[], DataChange<Row>];
    expect(next.map((r) => r.id)).toEqual(["r0", "r1", "copy-0", "r2"]);
    expect(change.source).toBe("row-operation");
  });

  it("disables every mutating item and Insert row/Duplicate row items on a readOnly grid", async () => {
    const onDataChange = vi.fn();
    await renderGrid({
      onDataChange,
      readOnly: true,
      createRow: () => ({ id: "new", name: "New", email: "" }),
      duplicateRow: (row) => ({ ...row, id: "copy" }),
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));

    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    for (const name of ["Cut", "Clear contents", "Insert row above", "Insert row below", "Duplicate row", "Delete row"]) {
      await vi.waitFor(() => expect(menuItem(name)?.hasAttribute("data-disabled") || menuItem(name)?.getAttribute("aria-disabled") === "true").toBe(true));
    }
    // disabled items are unclickable (Base UI blocks pointer events on them), so absence of any
    // mutation here is verified structurally via `data-disabled` above rather than via a click.
    expect(onDataChange).not.toHaveBeenCalled();
  });
});

// The menu's shortcut hints must track the consumer's effective keymap
// (DEFAULT_KEYMAP merged with the `keymap` prop), not a hardcoded DEFAULT_KEYMAP read.
describe("DataGridContextMenu — shortcut hints follow the consumer's keymap", () => {
  it("shows the remapped binding for Clear contents, not the default", async () => {
    await renderGrid({ keymap: { clearContents: ["mod+shift+k"] } });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Clear contents")).toBeTruthy());
    const keycaps = [...menuItem("Clear contents")!.querySelectorAll("kbd")].map((kbd) => kbd.textContent);
    expect(keycaps).toEqual(["Ctrl", "Shift", "K"]);
  });
});

describe("DataGridContextMenu — header surface", () => {
  it("right-click on a header shows Sort/Pin/Hide items", async () => {
    await renderGrid();
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);
    await expect.element(page.getByRole("menuitem", { name: "Sort ascending" })).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: "Pin to start" })).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: "Hide column" })).toBeInTheDocument();
  });

  it("Hide column removes the column from the grid", async () => {
    await renderGrid();
    await expect.element(page.getByRole("columnheader", { name: "Email" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="email"]')!);
    await page.getByRole("menuitem", { name: "Hide column" }).click();
    await expect.element(page.getByRole("columnheader", { name: "Email" })).not.toBeInTheDocument();
  });
});

// Bug report (screenshot-confirmed): right-click on a row marker opened a visibly empty popover —
// resolveContextMenuTarget correctly resolves markers to `null` (no cell/header content to show),
// but Base UI's ContextMenuRoot still opened the (then childless) popup on that press. Fixed via
// onOpenChange's eventDetails.cancel() in context-menu.tsx; covers every `null`-target surface, not
// just markers, since the same childless-popup bug reproduces on any of them.
describe("DataGridContextMenu — non-cell surfaces never show an empty popover", () => {
  it("right-click on a row marker opens no popover at all", async () => {
    await renderGrid({ rowMarkers: "number" });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = document.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!;
    rightClick(marker);
    await frames(10);
    expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
    expect(document.querySelectorAll("[data-open]").length).toBe(0);
  });

  it("right-click on a checkbox row marker opens no popover at all", async () => {
    await renderGrid({ rowMarkers: "checkbox" });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = document.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!;
    rightClick(marker);
    await frames(10);
    expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
  });

  it("right-click on empty grid space below the last row opens no popover", async () => {
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const rect = grid.getBoundingClientRect();
    grid.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + 10, clientY: rect.bottom - 10 }),
    );
    await frames(10);
    expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
  });

  it("a subsequent right-click on a real cell still opens the menu normally (suppression doesn't stick)", async () => {
    await renderGrid({ rowMarkers: "number" });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = document.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!;
    rightClick(marker);
    await frames(10);
    expect(document.querySelectorAll('[role="menu"]').length).toBe(0);

    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
  });
});

// Regression: resolveContextMenuTarget miscomputed the row with a pinned-top band installed.
describe("DataGridContextMenu — pinned-top rows", () => {
  it("Duplicate row targets the right-clicked data row, not the row below it, with a pinned-top band installed", async () => {
    const onDataChange = vi.fn();
    await render(<PinnedGridWithMenu top={[totals]} onDataChange={onDataChange} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    rightClick(gridCell("Bob", "name"));
    await vi.waitFor(() => expect(menuItem("Duplicate row")).toBeTruthy());
    menuItem("Duplicate row")!.click();

    await expect.poll(() => onDataChange.mock.calls.length).toBe(1);
    const [next] = onDataChange.mock.calls[0] as [readonly Row[], DataChange<Row>];
    expect(next.map((r) => r.id)).toEqual(["r0", "r1", "copy-r1", "r2"]);
  });

  it("right-click on a pinned-top row cell opens no popover at all", async () => {
    await render(<PinnedGridWithMenu top={[totals]} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const pinnedCell = document.querySelector<HTMLElement>(gridAttrSelector("pinnedRow"))!;
    rightClick(pinnedCell);
    await frames(10);
    expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
  });
});

// Non-secure context (plain http): `navigator.clipboard` is undefined, so paste rejects with
// `permission-denied`. The menu content unmounts on close, so the blocked flag must live in the
// persistent wrapper to keep the Ctrl+V hint across reopens.
describe("DataGridContextMenu — paste permission-denied survives menu reopen", () => {
  afterEach(() => {
    delete (navigator as unknown as { clipboard?: unknown }).clipboard;
  });

  it("keeps a long label inside a 320px viewport and titles a label only while it is cut and has no tooltip", async () => {
    await page.viewport(320, 600);
    try {
      const longLabel = "Recalculate every derived value in this row from the server copy";
      await renderGrid({
        getCellMenuItems: (_ctx, defaults) => [...defaults, { id: "long", label: longLabel, onClick: () => {} }, { id: "blocked", label: longLabel + " later", disabled: true, tooltip: "Not now", onClick: () => {} }],
      });
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      rightClick(gridCell("Alice", "name"));
      await vi.waitFor(() => expect(menuItem(longLabel)).toBeTruthy());
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const popup = document.querySelector<HTMLElement>("[data-grid-context-menu]")!.getBoundingClientRect();
      expect(popup.left).toBeGreaterThanOrEqual(0);
      expect(popup.right).toBeLessThanOrEqual(window.innerWidth);
      const label = (name: string) => menuItem(name)!.querySelector<HTMLElement>("[class*=truncate]")!;
      for (const [name, title] of [[longLabel, longLabel], ["Copy", ""], [longLabel + " later", ""]] as const) {
        await userEvent.hover(label(name));
        expect(label(name).title, name).toBe(title);
      }
    } finally {
      await page.viewport(414, 896);
    }
  });

  it.each(["keyboard", "pointer"] as const)("Paste stays aria-disabled with the Ctrl+V hint after a permission-denied result, across a reopen (%s)", async (reach) => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Paste")).toBeTruthy());
    menuItem("Paste")!.click();
    await vi.waitFor(() => expect(document.querySelectorAll('[role="menu"]').length).toBe(0));
    // nothing may have been applied (no silent partial paste)
    expect(gridCell("Alice", "name").textContent).toContain("Alice");

    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Paste")).toBeTruthy());
    const paste = menuItem("Paste")!;
    expect(paste.getAttribute("aria-disabled")).toBe("true");

    if (reach === "pointer") await userEvent.hover(paste);
    else for (let i = 0; i < 12 && document.activeElement !== paste; i++) await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Paste needs clipboard permission. Use Ctrl+V."));
  });
});

describe("DataGridContextMenu — a failed clipboard write", () => {
  afterEach(() => {
    delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    delete (document as unknown as Record<string, unknown>)["execCommand"];
  });

  it("shows the failure on the next open only, then lets the user retry", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { write: () => Promise.reject(new Error("denied")) }, configurable: true });
    document.execCommand = () => false;
    await renderGrid();
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    menuItem("Copy")!.click();
    await vi.waitFor(() => expect(document.querySelectorAll('[role="menu"]').length).toBe(0));

    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    expect(menuItem("Copy")!.getAttribute("aria-disabled")).toBe("true");
    expect(menuItem("Cut")!.getAttribute("aria-disabled")).toBe("true");
    menuItem("Copy")!.focus();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Clipboard access failed."));

    await vi.waitFor(async () => {
      await userEvent.keyboard("{Escape}");
      expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
    });

    rightClick(gridCell("Alice", "name"));
    await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
    expect(menuItem("Copy")!.getAttribute("aria-disabled")).not.toBe("true");
    expect(menuItem("Cut")!.getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("DataGridContextMenu — header menu autosize commits through onColumnLayoutChange", () => {
  it("Autosize through the menu fires onColumnLayoutChange once and never onColumnResizing", async () => {
    const onColumnLayoutChange = vi.fn();
    const onColumnResizing = vi.fn();
    await renderGrid({ onColumnLayoutChange, onColumnResizing });
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);
    await expect.element(page.getByRole("menuitem", { name: "Autosize column" })).toBeInTheDocument();
    await page.getByRole("menuitem", { name: "Autosize column" }).click();

    await vi.waitFor(() => expect(onColumnLayoutChange).toHaveBeenCalledTimes(1));
    expect(onColumnResizing).not.toHaveBeenCalled();
    const [layout] = onColumnLayoutChange.mock.calls[0] as [ColumnLayout];
    expect(layout.widths["name"]).toBeGreaterThan(32);
  });

  it("Autosize all columns sizes every visible resizable column and commits once", async () => {
    const onColumnLayoutChange = vi.fn();
    await renderGrid({ onColumnLayoutChange });
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);
    await page.getByRole("menuitem", { name: "Autosize all columns" }).click();

    await vi.waitFor(() => expect(onColumnLayoutChange).toHaveBeenCalledTimes(1));
    const [layout] = onColumnLayoutChange.mock.calls[0] as [ColumnLayout];
    // both def widths (140/200) are wider than the short content → both measured widths commit
    expect(Object.keys(layout.widths).sort()).toEqual(["email", "name"]);
  });

  it("hides the Autosize item for a column with resizable: false", async () => {
    const nonResizableName = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140, resizable: false },
      { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
    ] as const);
    await renderGrid({ columns: nonResizableName });
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);
    await expect.element(page.getByRole("menuitem", { name: "Hide column" })).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: "Autosize column" })).not.toBeInTheDocument();
  });

  it("keeps the Autosize item for a sibling column when only one column is resizable: false", async () => {
    const nonResizableName = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140, resizable: false },
      { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
    ] as const);
    await renderGrid({ columns: nonResizableName });
    await expect.element(page.getByRole("columnheader", { name: "Email" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="email"]')!);
    await expect.element(page.getByRole("menuitem", { name: "Hide column" })).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: "Autosize column" })).toBeInTheDocument();
  });

  it("hides the Autosize item when the root disables column resizing", async () => {
    await renderGrid({ enableColumnResize: false });
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);
    await expect.element(page.getByRole("menuitem", { name: "Hide column" })).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: "Autosize column" })).not.toBeInTheDocument();
  });
});

describe("DataGridContextMenu — menu resolvers", () => {
  it("getCellMenuItems receives the cell ctx and the built-in defaults, and its return value is the complete item set", async () => {
    const seen: { ctx?: CellMenuItemsCtx; defaultIds?: string[] } = {};
    await renderGrid({
      createRow: () => ({ id: "new", name: "New", email: "" }),
      duplicateRow: (row) => ({ ...row, id: "copy" }),
      getCellMenuItems: (ctx, defaults) => {
        seen.ctx = ctx;
        seen.defaultIds = defaults.map((s) => s.id);
        return defaults.filter((s) => s.id === "duplicate-rows");
      },
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Bob", "name"));

    await vi.waitFor(() => expect(menuItem("Duplicate row")).toBeTruthy());
    expect(seen.ctx).toMatchObject({ rowId: "r1", viewRowIndex: 1, columnId: "name", canInsertRow: true, canDuplicateRow: true, targetRowIds: ["r1"] });
    expect(seen.defaultIds).toEqual([
      "cut", "copy", "paste", "sep-clipboard", "clear-contents", "sep-rows",
      "insert-row-above", "insert-row-below", "duplicate-rows", "delete-rows",
    ]);
    // only the kept entry renders (document-based: the cell right-click's selectCell re-render
    // detaches the `page` locator scope from the portal)
    const rendered = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((el) => el.textContent);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toContain("Duplicate row");
  });

  it("a resolver item reads ctx.targetRowIds and runs ctx.actions", async () => {
    const seen: string[][] = [];
    await renderGrid({
      getCellMenuItems: (ctx, defaults) => [
        ...defaults,
        {
          id: "flag",
          label: "Flag rows",
          onClick: () => {
            seen.push([...ctx.targetRowIds]);
            ctx.actions.deleteRowsAt(viewIndexes([ctx.viewRowIndex]));
          },
        },
      ],
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Bob", "name"));
    await vi.waitFor(() => expect(menuItem("Flag rows")).toBeTruthy());
    menuItem("Flag rows")!.click();
    await vi.waitFor(() => expect(seen).toEqual([["r1"]]));
    await vi.waitFor(() => expect(gridCell("Bob", "name")).toBeUndefined());
  });

  it("getCellMenuItems gets defaults without the Insert/Duplicate entries when no createRow/duplicateRow prop is given", async () => {
    let defaultIds: string[] = [];
    await renderGrid({
      getCellMenuItems: (_ctx, defaults) => {
        defaultIds = defaults.map((s) => s.id);
        return defaults;
      },
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));

    await vi.waitFor(() => expect(menuItem("Delete row")).toBeTruthy());
    expect(defaultIds).toEqual(["cut", "copy", "paste", "sep-clipboard", "clear-contents", "sep-rows", "delete-rows"]);
  });

  it("a fully custom spec set renders through the spec renderer (label, destructive, click)", async () => {
    const onClick = vi.fn();
    await renderGrid({
      getCellMenuItems: () => [
        { id: "custom", label: "Custom item", onClick },
        { id: "custom-danger", label: "Danger item", destructive: true, onClick: () => {} },
      ],
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));

    await vi.waitFor(() => expect(menuItem("Custom item")).toBeTruthy());
    await vi.waitFor(() => expect(menuItem("Danger item")).toBeTruthy());
    expect(document.querySelectorAll('[role="menuitem"]').length).toBe(2);
    const danger = menuItem("Danger item")!;
    expect(danger.getAttribute("data-variant")).toBe("destructive");
    menuItem("Custom item")!.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("a disabled spec without tooltip renders hard-disabled (data-disabled, no click)", async () => {
    const onClick = vi.fn();
    await renderGrid({
      getCellMenuItems: () => [
        { id: "off", label: "Disabled item", disabled: true, onClick },
      ],
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));

    await vi.waitFor(() => expect(menuItem("Disabled item")).toBeTruthy());
    const item = menuItem("Disabled item")!;
    expect(item.hasAttribute("data-disabled")).toBe(true);
    item.click();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("a disabled spec with a tooltip renders aria-disabled and never runs its onClick", async () => {
    const onClick = vi.fn();
    await renderGrid({
      getCellMenuItems: () => [
        { id: "hinted", label: "Hinted item", disabled: true, tooltip: "Not now", onClick },
      ],
    });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    rightClick(gridCell("Alice", "name"));

    await vi.waitFor(() => expect(menuItem("Hinted item")).toBeTruthy());
    const item = menuItem("Hinted item")!;
    expect(item.getAttribute("aria-disabled")).toBe("true");
    item.click();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("getHeaderMenuItems receives the header ctx and the built-in defaults, and its return value is the complete item set", async () => {
    const seen: { columnId?: string; scrollRootRole?: string; defaultIds?: string[] } = {};
    await renderGrid({
      getHeaderMenuItems: (ctx, defaults) => {
        seen.columnId = ctx.columnId;
        seen.scrollRootRole = ctx.scrollRoot?.getAttribute("role") ?? "none";
        seen.defaultIds = defaults.map((s) => s.id);
        return defaults.filter((s) => s.id === "hide-column");
      },
    });
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);

    await vi.waitFor(() => expect(menuItem("Hide column")).toBeTruthy());
    expect(seen.columnId).toBe("name");
    expect(seen.scrollRootRole).toBe("grid");
    expect(seen.defaultIds).toEqual(["sort-asc", "sort-desc", "sep-sort", "column-select", "sep-column", "pin-start", "pin-end", "hide-column", "sep-move", "move-toward-start", "move-toward-end", "sep-autosize", "widen-column", "narrow-column", "autosize", "autosize-all"]);
    await expect.element(page.getByRole("menuitem", { name: "Pin to start" })).not.toBeInTheDocument();
  });

  it("a header resolver item runs ctx.actions", async () => {
    await renderGrid({
      getHeaderMenuItems: (ctx) => [{ id: "hide-now", label: "Hide now", onClick: () => ctx.actions.setColumnHidden(ctx.columnId, true) }],
    });
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    rightClick(document.querySelector('[role="columnheader"][data-column-id="name"]')!);
    await vi.waitFor(() => expect(menuItem("Hide now")).toBeTruthy());
    menuItem("Hide now")!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="columnheader"][data-column-id="name"]')).toBeNull());
  });

  it("DataGridHeaderDropdown honors the wrapper's getHeaderMenuItems via context", async () => {
    await renderGrid({
      headerDropdown: true,
      getHeaderMenuItems: (_ctx, defaults) => defaults.filter((s) => s.id === "hide-column"),
    });
    // the chevron trigger joins the columnheader's accessible name, so locate by attribute here
    const trigger = () =>
      document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="name"] [data-slot="dropdown-menu-trigger"]');
    await vi.waitFor(() => expect(trigger()).toBeTruthy());
    trigger()!.click();

    await vi.waitFor(() => expect(menuItem("Hide column")).toBeTruthy());
    expect(document.querySelectorAll('[role="menuitem"]').length).toBe(1);
  });

  // desktop Firefox and WebKit refuse `new Touch`
  describe.skipIf(!touchConstructible())("touch", () => {
    function touchAt(type: "touchstart" | "touchmove" | "touchend", element: Element, dx = 0, dy = 0): void {
      const rect = element.getBoundingClientRect();
      const touch = new Touch({
        identifier: 1,
        target: element,
        clientX: rect.left + rect.width / 2 + dx,
        clientY: rect.top + rect.height / 2 + dy,
      });
      element.dispatchEvent(
        new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch], changedTouches: [touch] }),
      );
    }

    it("a held touch with a small diagonal wiggle does not open a menu on its own", async () => {
      await renderGrid();
      await expect.element(page.getByRole("gridcell").first()).toBeInTheDocument();
      const first = gridCell("Alice", "name");
      rightClick(first);
      await vi.waitFor(() => expect(menuItem("Copy")).toBeTruthy());
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());

      const second = gridCell("Bob", "name");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        touchAt("touchstart", second);
        touchAt("touchmove", second, 9, 9);
        await vi.advanceTimersByTimeAsync(700);
        touchAt("touchend", second);
        expect(document.querySelector('[role="menu"]')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("Shift+F10", () => {
  it("opens the cell menu from a cell", async () => {
    await renderGrid();
    await userEvent.click(gridCell("Alice", "name"));
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(menuItem("Copy")).toBeDefined());
  });

  it("opens the header menu from a focused column header", async () => {
    await renderGrid();
    await userEvent.click(gridCell("Alice", "name"));
    const header = document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="email"]')!;
    header.setAttribute("tabindex", "-1");
    header.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(menuItem("Hide column")).toBeDefined());
    expect(menuItem("Copy")).toBeUndefined();
  });
});

describe("focus after the cell menu", () => {
  it("Escape on a keyboard-opened cell menu returns focus to the active cell", async () => {
    await renderGrid({ keymap: { openCellMenu: ["ctrl+Enter"] } });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(gridCell("Alice", "name"));
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement?.closest(gridAttrSelector("active")) ?? document.activeElement?.closest('[role="grid"]')).not.toBeNull());
    expect(document.activeElement?.closest(gridAttrSelector("active"))).not.toBeNull();
  });
});

describe("right-to-left header menu", () => {
  const emailHeader = () => document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="email"]');
  const moveIconScales = async (open = (header: HTMLElement) => rightClick(header)) => {
    await vi.waitFor(() => expect(emailHeader()).not.toBeNull());
    open(emailHeader()!);
    await vi.waitFor(() => expect(menuItem("Move end")).toBeDefined());
    return ["Move start", "Move end"].map((name) => getComputedStyle(menuItem(name)!.querySelector("svg")!).scale);
  };
  const renderReorderable = (direction?: "rtl") =>
    render(
      <DataGridProvider enableRowDelete data={makeRows()} columns={[...columns, { id: "id", header: "Id", accessorKey: "id", type: "text", width: 80 }]} getRowId={(r) => r.id} enableColumnReorder>
        <DataGridContextMenu>
          <DataGridRoot direction={direction} className="h-[300px]" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridContextMenu>
      </DataGridProvider>,
    );

  it("mirrors the move arrows on a right-to-left page", async () => {
    document.documentElement.dir = "rtl";
    try {
      await renderReorderable();
      expect(await moveIconScales()).toEqual(["-1 1", "-1 1"]);
    } finally {
      document.documentElement.dir = "";
    }
  });

  it("mirrors the move arrows of a right-to-left grid on a left-to-right page", async () => {
    await renderReorderable("rtl");
    expect(await moveIconScales()).toEqual(["-1 1", "-1 1"]);
  });

  it("mirrors the move arrows of the header dropdown in a right-to-left grid on a left-to-right page", async () => {
    await renderReorderable("rtl");
    expect(await moveIconScales((header) => header.querySelector<HTMLElement>(gridAttrSelector("headerMenuTrigger"))!.click())).toEqual(["-1 1", "-1 1"]);
  });

  it("keeps the move arrows as drawn in a left-to-right grid", async () => {
    await renderReorderable();
    expect(await moveIconScales()).toEqual(["none", "none"]);
  });
});
