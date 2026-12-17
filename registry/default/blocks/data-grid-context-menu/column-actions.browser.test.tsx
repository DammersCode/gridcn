import { trackRenders } from "@/registry/default/blocks/data-grid/test/render-counter.test-helper";
import { userEvent } from "vitest/browser";
import { describe, expect, it, vi, type Mock } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode, useState } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  type DataGridColumnActions,
  type DataGridProviderProps,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridHeaderDropdown } from "./data-grid-context-menu";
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

type Calls = { rename: Mock<(columnId: string, title: string) => void>; move: Mock<(columnId: string, toIndex: number) => void>; sort: Mock<(next: readonly unknown[]) => void> };

function Host({ calls }: { calls: Calls }) {
  const [columns, setColumns] = useState(startColumns);
  const columnActions: DataGridColumnActions<Row> = {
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
    <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} enableColumnReorder columnActions={columnActions} onSortStateChange={calls.sort}>
      <DataGridRoot className="h-75" aria-label="Column actions" renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

async function renderHost() {
  const calls: Calls = { rename: vi.fn(), move: vi.fn(), sort: vi.fn() };
  const screen = await render(
    <StrictMode>
      <Host calls={calls} />
    </StrictMode>,
  );
  await vi.waitFor(() => expect(header("city")).toBeTruthy());
  return { calls, screen };
}

const header = (id: string) => document.querySelector<HTMLElement>(`[role="columnheader"][data-column-id="${id}"]`)!;
const title = (id: string) => header(id).querySelector<HTMLElement>(gridAttrSelector("headerTitle"))!;
const renameInput = () => document.querySelector<HTMLInputElement>(gridAttrSelector("headerRenameInput"));
const headerTexts = () => [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')].map((h) => h.textContent?.trim());
const grid = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const menuItem = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(name));

async function openRename(id: string) {
  await userEvent.dblClick(title(id));
  await vi.waitFor(() => expect(document.activeElement).toBe(renameInput()));
}

describe("inline column rename", () => {
  it("a double click on the title opens the editor, Enter renames once and focus goes back to the grid", async () => {
    const { calls } = await renderHost();
    await openRename("name");
    expect(renameInput()!.value).toBe("Name");
    await userEvent.keyboard("{Control>}a{/Control}Full name{Enter}");
    await vi.waitFor(() => expect(renameInput()).toBeNull());
    expect(calls.rename.mock.calls).toEqual([["name", "Full name"]]);
    expect(headerTexts()[0]).toContain("Full name");
    expect(grid().contains(document.activeElement)).toBe(true);
    // the two clicks of the double click do not sort
    expect(calls.sort).not.toHaveBeenCalled();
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

  it("an unmount during the double-click wait drops the pending sort", async () => {
    const { calls, screen } = await renderHost();
    await userEvent.click(title("name"));
    await screen.unmount();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(calls.sort).not.toHaveBeenCalled();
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
