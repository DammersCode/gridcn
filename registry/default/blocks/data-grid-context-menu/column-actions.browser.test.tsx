import { trackRenders } from "@/registry/default/blocks/data-grid/test/render-counter.test-helper";
import { userEvent } from "vitest/browser";
import { describe, expect, it, vi, type Mock } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode, useEffect, useRef, useState } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  type DataGridApi,
  type DataGridColumnActions,
  type DataGridProviderProps,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu, DataGridHeaderDropdown } from "./data-grid-context-menu";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import "@/app/global.css";

type Row = { id: string; name: string; email: string; city: string };
type Column = NonNullable<DataGridProviderProps<Row>["columns"]>[number];

const rows: Row[] = [
  { id: "r0", name: "Ada", email: "ada@example.com", city: "Oslo" },
  { id: "r1", name: "Bo", email: "bo@example.com", city: "Rome" },
];

const startColumns: Column[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 120 },
];

type Calls = { insert: Mock<(side: string, index: number) => void>; rename: Mock<(columnId: string, title: string) => void>; move: Mock<(columnId: string, toIndex: number) => void>; sort: Mock<(next: readonly unknown[]) => void> };

let startRename: (columnId: string) => void = () => {};

function Host({ calls, rtl, nameNew, start = startColumns }: { calls: Calls; rtl: boolean; nameNew?: boolean | undefined; start?: Column[] | undefined }) {
  const [columns, setColumns] = useState(start);
  const gridRef = useRef<DataGridApi<Row>>(null);
  useEffect(() => {
    startRename = (columnId) => gridRef.current?.actions.startColumnRename(columnId);
  }, []);
  const columnActions: DataGridColumnActions<Row> = {
    insert: (at) => {
      calls.insert(at.side, at.index);
      setColumns((list) => [...list.slice(0, at.index), { id: "added", header: "Added", accessorKey: "name", width: 120 }, ...list.slice(at.index)]);
      if (nameNew) gridRef.current?.actions.startColumnRename("added");
    },
    rename: (columnId, title) => {
      calls.rename(columnId, title);
      setColumns((list) => list.map((c) => (c.id === columnId ? { ...c, header: title } : c)));
    },
    move: (columnId, toIndex) => {
      calls.move(columnId, toIndex);
      setColumns((list) => {
        const moved = list.find((c) => c.id === columnId)!;
        const rest = list.filter((c) => c.id !== columnId);
        return [...rest.slice(0, toIndex), moved, ...rest.slice(toIndex)];
      });
    },
  };
  return (
    <DataGridProvider ref={gridRef} data={rows} columns={columns} getRowId={(r) => r.id} enableColumnReorder columnActions={columnActions} onSortStateChange={calls.sort}>
      <DataGridContextMenu>
        <DataGridRoot direction={rtl ? "rtl" : "ltr"} className="h-75" aria-label="Column actions" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridContextMenu>
    </DataGridProvider>
  );
}

async function renderHost(rtl = false, options: { nameNew?: boolean; start?: Column[] } = {}) {
  const calls: Calls = { insert: vi.fn(), rename: vi.fn(), move: vi.fn(), sort: vi.fn() };
  await render(
    <StrictMode>
      <Host calls={calls} rtl={rtl} {...options} />
    </StrictMode>,
  );
  await vi.waitFor(() => expect(header("city")).toBeTruthy());
  return { calls };
}

const header = (id: string) => document.querySelector<HTMLElement>(`[role="columnheader"][data-column-id="${id}"]`)!;
const title = (id: string) => header(id).querySelector<HTMLElement>(gridAttrSelector("headerTitle"))!;
const renameInput = () => document.querySelector<HTMLInputElement>(gridAttrSelector("headerRenameInput"));
const headerTexts = () => [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')].map((h) => h.textContent?.trim());
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const grid = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const menuItem = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(name));

async function openRename(id: string) {
  await userEvent.dblClick(title(id));
  await vi.waitFor(() => expect(document.activeElement).toBe(renameInput()));
}

describe("inserting a column from the header menu in RTL", () => {
  it("puts the column before its anchor in reading order, which is on its right", async () => {
    const { calls } = await renderHost(true);
    await userEvent.click(header("email").querySelector<HTMLElement>("[data-grid-header-menu-trigger]")!);
    await vi.waitFor(() => expect(menuItem("Insert column before")).toBeTruthy());
    await userEvent.click(menuItem("Insert column before")!);
    await vi.waitFor(() => expect(header("added")).toBeTruthy());
    expect(calls.insert.mock.calls).toEqual([["left", 1]]);
    expect(header("added").getBoundingClientRect().left).toBeGreaterThanOrEqual(header("email").getBoundingClientRect().right - 1);
  });
});

describe("inline column rename", () => {
  it("a double tap on the title opens the editor and does not sort", async () => {
    const { calls } = await renderHost();
    const at = (type: string, init: PointerEventInit) => title("name").dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, ...init }));
    for (const detail of [1, 2]) {
      at("pointerdown", {});
      at("pointerup", {});
      at("click", { detail });
    }
    at("dblclick", { detail: 2 });
    await vi.waitFor(() => expect(renameInput()).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(calls.sort).not.toHaveBeenCalled();
  });

  it("a double click on the title opens the editor, Enter renames once and focus goes back to the grid", async () => {
    const { calls } = await renderHost();
    await openRename("name");
    expect(renameInput()!.value).toBe("Name");
    await userEvent.keyboard("{Control>}a{/Control}Full name{Enter}");
    await vi.waitFor(() => expect(renameInput()).toBeNull());
    expect(calls.rename.mock.calls).toEqual([["name", "Full name"]]);
    expect(headerTexts()[0]).toContain("Full name");
    expect(grid().contains(document.activeElement)).toBe(true);
  });

  it("Escape closes the editor without a call", async () => {
    const { calls } = await renderHost();
    await openRename("email");
    await userEvent.keyboard("Mail{Escape}");
    await vi.waitFor(() => expect(renameInput()).toBeNull());
    expect(calls.rename).not.toHaveBeenCalled();
    expect(headerTexts()[1]).toContain("Email");
  });

  it("a blur commits the typed title", async () => {
    const { calls } = await renderHost();
    await openRename("city");
    await userEvent.keyboard("{Control>}a{/Control}Town");
    renameInput()!.blur();
    await vi.waitFor(() => expect(renameInput()).toBeNull());
    expect(calls.rename.mock.calls).toEqual([["city", "Town"]]);
  });

  it("a double click on the resize handle does not open the editor", async () => {
    await renderHost();
    const handle = header("name").querySelector<HTMLElement>(gridAttrSelector("resizeHandle"));
    expect(handle).not.toBeNull();
    await userEvent.dblClick(handle!);
    expect(renameInput()).toBeNull();
  });

  it("a single click on the title still sorts after the double-click wait", async () => {
    const { calls } = await renderHost();
    await userEvent.click(title("name"));
    await vi.waitFor(() => expect(calls.sort).toHaveBeenCalledTimes(1));
    expect(renameInput()).toBeNull();
  });

  it("the header menu opens the editor from the keyboard", async () => {
    const { calls } = await renderHost();
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="2"]')!);
    await userEvent.keyboard("{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}");
    await vi.waitFor(() => expect(menuItem("Rename column")).toBeTruthy());
    menuItem("Rename column")!.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(renameInput()));
    await userEvent.keyboard("{Control>}a{/Control}Mail{Enter}");
    await vi.waitFor(() => expect(calls.rename.mock.calls).toEqual([["email", "Mail"]]));
  });
});

describe("rename renders", () => {
  it("opening and cancelling the editor renders only the renamed header and the active cell", async () => {
    await renderHost();
    // a late size measurement after the mount must not count
    await frames();
    const tracker = trackRenders();
    await openRename("email");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(renameInput()).toBeNull());
    // the active cell takes the focus back
    expect({ cells: tracker.count("DataGridCellImpl"), headers: tracker.count("DataGridHeaderCell") }).toEqual({ cells: 1, headers: 2 });
  });
});

describe("keyboard move with columnActions.move", () => {
  it("Shift+Alt+ArrowRight calls move once and the app's order shows", async () => {
    const { calls } = await renderHost();
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][aria-colindex="1"]')!);
    await userEvent.keyboard("{Shift>}{Alt>}{ArrowRight}{/Alt}{/Shift}");
    await vi.waitFor(() => expect(calls.move.mock.calls).toEqual([["name", 1]]));
    await vi.waitFor(() => expect(headerTexts().map((t) => t?.replace(/[^A-Za-z]/g, ""))).toEqual(["Email", "Name", "City"]));
  });
});

describe("header drag with columnActions.move", () => {
  it("one drag calls move once, and the app's new column order shows", async () => {
    const { calls } = await renderHost();
    const from = header("name");
    const to = header("email").getBoundingClientRect();
    const rect = from.getBoundingClientRect();
    from.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }));
    for (let i = 0; i < 3; i++) {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: to.right - 5, clientY: to.top + to.height / 2 }));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await vi.waitFor(() => expect(calls.move).toHaveBeenCalledTimes(1));
    expect(calls.move.mock.calls[0]).toEqual(["name", 1]);
    await vi.waitFor(() => expect(headerTexts().map((t) => t?.replace(/[^A-Za-z]/g, ""))).toEqual(["Email", "Name", "City"]));
  });
});

describe("naming a new column at once with startColumnRename", () => {
  it.each(["header menu", "context menu"])("opens the rename with the focus after the %s inserts the column, and Enter saves the name", async (menu) => {
    const { calls } = await renderHost(false, { nameNew: true });
    if (menu === "header menu") await userEvent.click(header("city").querySelector<HTMLElement>(gridAttrSelector("headerMenuTrigger"))!);
    else await userEvent.click(header("city"), { button: "right" });
    await vi.waitFor(() => expect(menuItem("Insert column after")).toBeTruthy());
    await userEvent.click(menuItem("Insert column after")!);

    await vi.waitFor(() => expect(header("added")?.contains(document.activeElement)).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(document.activeElement).toBe(renameInput());
    await userEvent.keyboard("Budget{Enter}");

    expect(calls.rename.mock.calls).toEqual([["added", "Budget"]]);
    await vi.waitFor(() => expect(title("added").textContent).toBe("Budget"));
  });

  it.each([false, true])("scrolls a column outside the view into it, and no row moves (rtl %s)", async (rtl) => {
    const wide = Array.from({ length: 30 }, (_, i): Column => ({ id: `c${i}`, header: `C${i}`, accessorKey: "name", width: 160 }));
    await renderHost(rtl, { nameNew: true, start: [...startColumns, ...wide] });
    expect(header("c29")).toBeNull();
    const top = grid().scrollTop;

    const before = grid().scrollLeft;
    startRename("c29");

    await vi.waitFor(() => expect(header("c29")?.contains(document.activeElement)).toBe(true));
    const box = header("c29").getBoundingClientRect();
    const view = grid().getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(view.left - 1);
    expect(box.right).toBeLessThanOrEqual(view.right + 1);
    expect(grid().scrollLeft).not.toBe(before);
    expect(grid().scrollTop).toBe(top);
  });
});
