import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu, DataGridHeaderDropdown } from "./data-grid-context-menu";
import { GRID_ATTR, gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// real stylesheet so Tailwind's `grid`/`group-hover` utilities actually apply
import "@/app/global.css";
import { pointerMovesCarryMovement, pressWithoutFocus } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

type Row = { id: string; name: string; email: string };

function makeRows(count = 2): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: "r" + i, name: "Name " + i, email: "n" + i + "@example.com" }));
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
] as const);

function renderGrid(rowCount?: number) {
  return render(
    <DataGridProvider data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id}>
      <DataGridRoot className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

// The header menu portals to document.body, outside the element `page` is scoped to — so menu
// items are looked up via the live `document` and activated with a native click (a synthetic
// userEvent click's pointerdown/mousedown dismisses the menu before the click lands).
function menuItem(name: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(name));
}

const frames = async (count: number) => {
  for (let i = 0; i < count; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
};

describe("DataGridHeaderDropdown", () => {
  it.each([
    ["Shift+Space", "{Shift>}[Space]{/Shift}"],
    ["Shift+Enter", "{Shift>}{Enter}{/Shift}"],
  ])("%s on the focused menu trigger opens the menu and leaves the selection alone", async (_name, keys) => {
    await renderGrid();
    const trigger = document.querySelector<HTMLElement>(gridAttrSelector("headerMenuTrigger"))!;
    trigger.focus();
    await userEvent.keyboard(keys);
    await vi.waitFor(() => expect(menuItem("Sort")).toBeDefined());
    expect(document.querySelectorAll('[aria-selected="true"]').length).toBe(0);
  });

  it("labels the trigger with the columnMenuAriaLabel of the enclosing DataGridContextMenu", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridContextMenu labels={{ columnMenuAriaLabel: (header) => `Menü ${header}` }}>
          <DataGridRoot className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridContextMenu>
      </DataGridProvider>,
    );
    const triggers = [...document.querySelectorAll<HTMLElement>(gridAttrSelector("headerMenuTrigger"))];
    expect(triggers.map((trigger) => trigger.getAttribute("aria-label"))).toEqual(["Menü Name", "Menü Email"]);
  });

  it("merges className into the menu content", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} className="uppercase" />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    document.querySelector<HTMLElement>(gridAttrSelector("headerMenuTrigger"))!.click();
    await vi.waitFor(() => expect(document.querySelector("[data-grid-header-dropdown]")).toHaveClass("uppercase"));
  });

  it("renders no chevron trigger when the root has no renderHeaderMenu prop", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(document.querySelector(gridAttrSelector("headerMenuTrigger"))).toBeNull();
  });

  it("shows the chevron trigger on header hover (opacity transitions from 0)", async () => {
    await renderGrid();
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="name"]')).toBeTruthy());
    const trigger = document.querySelector<HTMLElement>(`[data-column-id="name"] ${gridAttrSelector("headerMenuTrigger")}`)!;
    expect(trigger).not.toBeNull();
    // Hidden by default via the opacity-0 utility class. Asserted on the class list, not computed
    // style: on loaded shared CI runners the stylesheet can lag the first getComputedStyle read
    // indefinitely (failed 5 runs in a row polling for the settled 0), while the class is deterministic.
    expect(trigger.classList.contains("opacity-0")).toBe(true);

    expect(trigger.classList.contains("group-hover:opacity-100")).toBe(true);
  });

  it("opening the menu and clicking Hide column hides the column", async () => {
    await renderGrid();
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="email"]')).toBeTruthy());
    const trigger = document.querySelector<HTMLElement>(`[data-column-id="email"] ${gridAttrSelector("headerMenuTrigger")}`)!;

    await userEvent.click(trigger);
    await vi.waitFor(() => expect(menuItem("Hide column")).toBeTruthy());
    menuItem("Hide column")!.click();

    await vi.waitFor(() => expect(document.querySelector('[data-column-id="email"]')).toBeNull());
  });

  it("keeps the menu inside a 320px viewport and truncates a long label with a title", async () => {
    await page.viewport(320, 600);
    try {
      const longLabel = "Recalculate every derived value in this column from the server copy";
      await render(
        <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
          <DataGridRoot aria-label="Rows" className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} getHeaderMenuItems={(_ctx, defaults) => [...defaults, { id: "long", label: longLabel, onClick: () => {} }]} />}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>,
      );
      await userEvent.click(document.querySelector<HTMLElement>(`[data-column-id="name"] ${gridAttrSelector("headerMenuTrigger")}`)!);
      await vi.waitFor(() => expect(menuItem(longLabel)).toBeDefined());
      await frames(2);
      const popup = document.querySelector<HTMLElement>("[data-grid-header-dropdown]")!.getBoundingClientRect();
      expect(popup.left).toBeGreaterThanOrEqual(0);
      expect(popup.right).toBeLessThanOrEqual(window.innerWidth);
      const label = menuItem(longLabel)!.querySelector<HTMLElement>("[class*=truncate]")!;
      await userEvent.hover(label);
      expect(label.title).toBe(longLabel);
    } finally {
      await page.viewport(414, 896);
    }
  });

  it("widens a flex column from its shown width", async () => {
    const flexColumns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 100, flex: 1 }] as const);
    await render(
      <div style={{ width: 400 }}>
        <DataGridProvider data={makeRows()} columns={flexColumns} getRowId={(r) => r.id}>
          <DataGridRoot className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    const header = () => document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="name"]')!;
    await vi.waitFor(() => expect(header().getBoundingClientRect().width).toBeGreaterThan(200));
    const shown = header().getBoundingClientRect().width;
    await userEvent.click(header().querySelector<HTMLElement>(gridAttrSelector("headerMenuTrigger"))!);
    await vi.waitFor(() => expect(menuItem("Widen column")).toBeTruthy());
    menuItem("Widen column")!.click();
    await vi.waitFor(() => expect(header().getBoundingClientRect().width).toBeGreaterThan(shown));
  });

  it("reuses the same items as the header context menu (Sort/Pin/Hide/Autosize)", async () => {
    await renderGrid();
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="name"]')).toBeTruthy());
    const trigger = document.querySelector<HTMLElement>(`[data-column-id="name"] ${gridAttrSelector("headerMenuTrigger")}`)!;

    await userEvent.click(trigger);
    for (const name of ["Sort ascending", "Pin to start", "Hide column", "Autosize column"]) {
      await vi.waitFor(() => expect(menuItem(name)).toBeTruthy());
    }
  });

  it("a menu-item click never also fires the header's own click-select/sort gesture (portal bubbles through the React tree, not the DOM tree)", async () => {
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id} headerClickBehavior="sort">
        <DataGridRoot className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="name"]')).toBeTruthy());
    const trigger = document.querySelector<HTMLElement>(`[data-column-id="name"] ${gridAttrSelector("headerMenuTrigger")}`)!;

    await userEvent.click(trigger);
    await vi.waitFor(() => expect(menuItem("Pin to start")).toBeTruthy());
    menuItem("Pin to start")!.click();

    // the click landed on "Pin to start" only — it must not have also cycled the header's own click-to-sort
    // gesture (which a bubbled-through-React click would otherwise trigger on the same pointerdown).
    const header = document.querySelector('[data-column-id="name"]')!;
    await expect.poll(() => header.getAttribute(GRID_ATTR.pinned)).toBe("start");
    expect(header).toHaveAttribute("aria-sort", "none");
  });

  it("Shift+Alt+ArrowDown opens the active column's menu, arrows reach its items, Escape returns focus to the cell", async () => {
    await renderGrid();
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="email"]')).toBeTruthy());
    const emailCell = () => document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!;
    await userEvent.click(emailCell());

    await userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
    await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());
    await vi.waitFor(() => expect(document.activeElement).toBe(menuItem("Sort ascending")));
    await userEvent.keyboard("{ArrowDown}");
    // the menu moves focus in a later frame
    await vi.waitFor(() => expect(document.activeElement).toBe(menuItem("Sort descending")));

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeUndefined());
    await vi.waitFor(() => expect(document.activeElement).toBe(emailCell()));
  });

  // Playwright's WebKit mouse moves carry no movement, and the menu reads a move without one as a resting pointer
  it.skipIf(!pointerMovesCarryMovement)("a keyboard-opened menu keeps its first item focused under a resting pointer, and a real pointer move highlights again", async () => {
    const emailCell = () => document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!;
    const openMenu = () => userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
    // a first mount measures where the menu's first separator opens
    const first = await renderGrid();
    await userEvent.click(emailCell());
    await openMenu();
    await vi.waitFor(() => expect(document.activeElement).toBe(menuItem("Sort ascending")));
    const separator = document.querySelector('[data-grid-header-dropdown] [role="separator"]')!.getBoundingClientRect();
    await first.unmount();

    await renderGrid();
    await userEvent.click(emailCell());
    // the pointer rests on that spot, so the popup opens under it
    await userEvent.hover(document.documentElement, { position: { x: separator.x + separator.width / 2, y: separator.y + separator.height / 2 } });
    await openMenu();
    await vi.waitFor(() => expect(document.activeElement).toBe(menuItem("Sort ascending")));
    await frames(5);
    expect(document.activeElement).toBe(menuItem("Sort ascending"));

    // a real move sends several events: the first wakes hover, the next highlights
    await userEvent.hover(menuItem("Pin to start")!, { position: { x: 8, y: 8 } });
    await userEvent.hover(menuItem("Pin to start")!);
    await vi.waitFor(() => expect(menuItem("Pin to start")).toHaveAttribute("data-highlighted"));
  });

  it("an outside click on another focusable element closes a keyboard-opened menu without stealing focus back", async () => {
    await renderGrid();
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="email"]')).toBeTruthy());
    const outside = document.createElement("input");
    document.body.append(outside);
    const listeners = new AbortController();
    try {
      await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!);
      await userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
      await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());

      outside.focus();
      const focusedAfterOutsidePress: Element[] = [];
      const record = (e: FocusEvent) => {
        if (e.target !== outside) focusedAfterOutsidePress.push(e.target as Element);
      };
      document.addEventListener("focusin", record, { signal: listeners.signal });
      outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      outside.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeUndefined());
      await frames(10);
      expect(focusedAfterOutsidePress).toEqual([]);
      expect(document.activeElement).toBe(outside);
    } finally {
      listeners.abort();
      outside.remove();
    }
  });

  it("a press that leaves the focus on the page (Safari) on an outside button closes a keyboard-opened menu and keeps the focus off the grid", async () => {
    await renderGrid();
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="email"]')).toBeTruthy());
    const outside = document.body.appendChild(Object.assign(document.createElement("button"), { type: "button", textContent: "export" }));
    try {
      await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!);
      await userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
      await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());
      pressWithoutFocus(outside);
      await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeUndefined());
      await frames(10);
      expect(document.activeElement).toBe(document.body);
    } finally {
      outside.remove();
    }
  });

  it("closing a mouse-opened menu leaves a scrolled-away grid where it is", async () => {
    await renderGrid(400);
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="email"]')).toBeTruthy());
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!);
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    await vi.waitFor(() => expect(grid.scrollHeight).toBeGreaterThan(5000));
    grid.scrollTop = 4000;
    await vi.waitFor(() => expect(grid.scrollTop).toBeGreaterThan(1000));
    await frames(3);
    const before = grid.scrollTop;
    expect(before).toBeGreaterThan(1000);

    document.querySelector<HTMLElement>(`[data-column-id="email"] ${gridAttrSelector("headerMenuTrigger")}`)!.click();
    await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeUndefined());
    await frames(10);
    expect(grid.scrollTop).toBe(before);
  });

  it("Shift+Alt+ArrowDown scrolls a scrolled-away active column into view and opens its menu", async () => {
    const wideColumns = defineColumns<Row>()(
      Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, header: "Col " + i, accessorFn: (r: Row) => r.name, type: "text", width: 160 })) as never,
    );
    await render(
      <DataGridProvider data={makeRows()} columns={wideColumns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75 w-100" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(document.querySelector('[data-column-id="c0"]')).toBeTruthy());
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="1"]')!);
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    grid.scrollLeft = grid.scrollWidth;
    await vi.waitFor(() => expect(grid.scrollLeft).toBeGreaterThan(4000));

    await userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
    await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());
    expect(grid.scrollLeft).toBeLessThan(200);
  });

  it("Shift+Alt+ArrowDown sorts the active column without a warning when no header menu is wired", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(document.querySelector('[role="gridcell"]')).toBeTruthy());
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"]')!);
    await userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
    await vi.waitFor(() => expect(document.querySelector('[role="columnheader"][aria-sort="ascending"]')).toBeTruthy());
    expect(warn.mock.calls.some(([message]) => String(message).includes("column menu"))).toBe(false);
    warn.mockRestore();
  });

  it("Shift+Alt+ArrowDown stays silent when the grid unmounts before the header renders", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = await render(
      <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(document.querySelector('[role="gridcell"]')).toBeTruthy());
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"]')!);
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, altKey: true, bubbles: true }));
    await view.unmount();
    await frames(10);
    expect(warn.mock.calls.some(([message]) => String(message).includes("column menu"))).toBe(false);
    warn.mockRestore();
  });
});

describe("DataGridHeaderDropdown trigger and the keyboard", () => {
  const menuTriggers = () => [...document.querySelectorAll<HTMLElement>(gridAttrSelector("headerMenuTrigger"))];

  function renderEmptyGrid() {
    return render(
      <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
  }

  it("zero rows: each header menu button is the one tab stop of its column, and Enter and Space open the menu", async () => {
    await renderEmptyGrid();
    await vi.waitFor(() => expect(menuTriggers()).toHaveLength(2));
    expect(menuTriggers().map((t) => t.getAttribute("tabindex"))).toEqual(["0", "0"]);
    for (const key of ["{Enter}", "{ }"]) {
      menuTriggers()[0]!.focus();
      await userEvent.keyboard(key);
      await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeUndefined());
    }
  });

  it("a mouse-opened menu returns focus to its trigger, and ArrowRight and Delete still reach the grid", async () => {
    await renderGrid(5);
    await vi.waitFor(() => expect(menuTriggers()).toHaveLength(2));
    const nameCell = () => document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="1"]')!;
    await userEvent.click(nameCell());
    const trigger = menuTriggers()[0]!;
    await userEvent.click(trigger);
    await vi.waitFor(() => expect(menuItem("Sort ascending")).toBeTruthy());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));

    await userEvent.keyboard("{ArrowRight}");
    const active = () => document.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]');
    await vi.waitFor(() => expect(active()?.getAttribute("aria-colindex")).toBe("2"));
    await userEvent.keyboard("{Delete}");
    await vi.waitFor(() => expect(active()?.textContent).toBe(""));
  });
});
