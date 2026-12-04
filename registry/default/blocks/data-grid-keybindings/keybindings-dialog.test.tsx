import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/context-menu";
import { DataGridSearch } from "@/registry/default/blocks/data-grid-toolbar/search";
import { DataGridKeybindingsDialog } from "./keybindings-dialog";
import { ACTION_CATEGORY } from "./action-groups";
import { DEFAULT_KEYMAP } from "@/registry/default/blocks/data-grid/keyboard";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [{ id: "r1", name: "a" }];

afterEach(cleanup);

function listedActions(extra: Record<string, unknown> = {}): (string | null)[] {
  render(
    <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id} {...extra}>
      <DataGridKeybindingsDialog defaultOpen />
      <DataGridRoot />
    </DataGridProvider>,
  );
  const dialog = screen.getByRole("dialog");
  return Array.from(dialog.querySelectorAll("[data-keybindings-action]")).map((el) => el.getAttribute("data-keybindings-action"));
}

describe("DataGridKeybindingsDialog", () => {
  it("leaves out actions that do nothing without their add-on or factory", () => {
    const actions = listedActions();
    for (const hollow of ["fillDown", "fillRight", "undo", "redo", "openFind", "insertRowBelow", "insertRowAbove", "duplicateRow", "toggleDetail"]) expect(actions).not.toContain(hollow);
    expect(actions).toContain("moveUp");
  });

  it("leaves out Delete rows and Move rows until the grid allows them", () => {
    const plain = listedActions({ enableRowDelete: false });
    expect(plain).not.toContain("deleteRows");
    expect(plain).not.toContain("moveRowsUp");
    expect(listedActions({ rowMarkers: "reorder" })).toEqual(expect.arrayContaining(["deleteRows", "moveRowsUp", "moveRowsDown"]));
  });

  it("leaves out column keys the grid turns off, and the cell menu key without a context menu", () => {
    const on = listedActions();
    expect(on).toEqual(expect.arrayContaining(["widenColumn", "narrowColumn", "moveColumnTowardStart", "moveColumnTowardEnd", "addSort"]));
    expect(on).not.toContain("openCellMenu");
    const off = listedActions({ enableColumnResize: false, enableColumnReorder: false });
    for (const action of ["widenColumn", "narrowColumn", "moveColumnTowardStart", "moveColumnTowardEnd"]) expect(off).not.toContain(action);
    expect(listedActions({ columns: [{ id: "name", header: "Name", accessorKey: "name", sortable: false }] })).not.toContain("addSort");
  });

  it("lists the cell menu key when a context menu wraps the grid", () => {
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
        <DataGridKeybindingsDialog defaultOpen />
        <DataGridContextMenu>
          <DataGridRoot />
        </DataGridContextMenu>
      </DataGridProvider>,
    );
    const listed = Array.from(screen.getByRole("dialog").querySelectorAll("[data-keybindings-action]")).map((el) => el.getAttribute("data-keybindings-action"));
    expect(listed).toContain("openCellMenu");
  });

  it("reads the cell menu again when its trigger opens it, after the menu mounted later", async () => {
    const grid = (withMenu: boolean) => (
      <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
        <DataGridKeybindingsDialog trigger={<button type="button">Shortcuts</button>} />
        {withMenu ? (
          <DataGridContextMenu>
            <DataGridRoot />
          </DataGridContextMenu>
        ) : (
          <DataGridRoot />
        )}
      </DataGridProvider>
    );
    const { rerender } = render(grid(false));
    rerender(grid(true));
    fireEvent.click(screen.getByRole("button", { name: "Shortcuts" }));
    const dialog = await screen.findByRole("dialog");
    expect(Array.from(dialog.querySelectorAll("[data-keybindings-action]")).map((el) => el.getAttribute("data-keybindings-action"))).toContain("openCellMenu");
  });

  it("leaves out the cell menu key for a grid without a menu when another grid on the page has one", () => {
    render(
      <>
        <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
          <DataGridContextMenu>
            <DataGridRoot />
          </DataGridContextMenu>
        </DataGridProvider>
        <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
          <DataGridKeybindingsDialog defaultOpen />
          <DataGridRoot />
        </DataGridProvider>
      </>,
    );
    const listed = Array.from(screen.getByRole("dialog").querySelectorAll("[data-keybindings-action]")).map((el) => el.getAttribute("data-keybindings-action"));
    expect(listed).not.toContain("openCellMenu");
  });

  it("leaves out search, group row, column filter, and link keys until the grid offers them", () => {
    const plain = listedActions();
    for (const hollow of ["focusSearch", "toggleGroupRow", "expandGroupRow", "collapseGroupRow", "openColumnFilter", "openLink"]) expect(plain).not.toContain(hollow);
    expect(listedActions({ groupBy: ["name"] })).toEqual(expect.arrayContaining(["toggleGroupRow", "expandGroupRow", "collapseGroupRow"]));
    expect(listedActions({ columns: [{ id: "site", header: "Site", accessorKey: "name", type: "url" }] })).toContain("openLink");
  });

  it("lists the search key while a search box is mounted", () => {
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
        <DataGridSearch />
        <DataGridKeybindingsDialog defaultOpen />
        <DataGridRoot />
      </DataGridProvider>,
    );
    const listed = Array.from(screen.getByRole("dialog").querySelectorAll("[data-keybindings-action]")).map((el) => el.getAttribute("data-keybindings-action"));
    expect(listed).toContain("focusSearch");
  });

  it("lists row actions once the grid has the factories", () => {
    const actions = listedActions({ createRow: () => ({ id: "n", name: "" }), duplicateRow: (row: Row) => ({ ...row, id: "d" }) });
    expect(actions).toEqual(expect.arrayContaining(["insertRowBelow", "insertRowAbove", "duplicateRow"]));
  });

  it("lists the detail toggle once the grid renders detail rows", () => {
    expect(listedActions({ detail: detailRows, renderDetail: () => null })).toContain("toggleDetail");
  });

  it("merges className into the dialog content", () => {
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
        <DataGridKeybindingsDialog defaultOpen className="uppercase" />
        <DataGridRoot />
      </DataGridProvider>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("uppercase");
    expect(dialog).toHaveClass("overflow-y-auto");
  });

  it("lists an action that a command wires", () => {
    const actions = listedActions({ commands: { undo: { label: "Undo", run: () => {} } }, keymap: { undo: ["mod+z"] } });
    expect(actions).toContain("undo");
  });

  it("lists the native copy, cut, and paste rows in the clipboard group and no keymap action there", () => {
    const actions = listedActions();
    expect(actions).toEqual(expect.arrayContaining(["nativeCopy", "nativeCut", "nativePaste"]));
    const clipboardActions = Object.entries(ACTION_CATEGORY).filter(([, category]) => category === "clipboardFill").map(([action]) => action);
    expect(clipboardActions.sort()).toEqual(["fillDown", "fillRight", "fillSeriesDown", "fillSeriesRight"]);
    for (const action of clipboardActions) expect(actions).not.toContain(action);
    expect(Object.keys(DEFAULT_KEYMAP).filter((action) => !(action in ACTION_CATEGORY))).toEqual([]);
  });
});

describe("DataGridKeybindingsDialog close button", () => {
  it("is named by labels.keybindings.close, not the English default of the dialog", () => {
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id} labels={{ keybindings: { close: "Schließen" } }}>
        <DataGridKeybindingsDialog defaultOpen />
        <DataGridRoot />
      </DataGridProvider>,
    );
    expect(screen.getByRole("button", { name: "Schließen" })).toBeTruthy();
    expect(screen.queryByText("Close")).toBeNull();
  });
});
