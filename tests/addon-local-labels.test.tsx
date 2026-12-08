import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { useDataGridFindReplace, type UseDataGridFindReplaceResult } from "@/registry/default/blocks/data-grid-find-replace/data-grid-find-replace";
import { DataGridExportButton, DataGridImportButton, DataGridPrintButton } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { DataGridKeybindingsDialog } from "@/registry/default/blocks/data-grid-keybindings/data-grid-keybindings";
import { DataGridSortList } from "@/registry/default/blocks/data-grid-sort-list/data-grid-sort-list";
import { DataGridSearch, DataGridToolbar } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [{ id: "r1", name: "a" }];

afterEach(cleanup);

const inGrid = (children: ReactNode, plugins?: never[]) =>
  render(
    <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id} plugins={plugins}>
      {children}
    </DataGridProvider>,
  );

describe("the local labels override of an add-on", () => {
  it("reaches the toolbar and the search inside it", () => {
    inGrid(
      <DataGridToolbar labels={{ toolbarAriaLabel: "Leiste", searchAriaLabel: "Suche" }}>
        <DataGridSearch />
      </DataGridToolbar>,
    );
    expect(screen.getByRole("group", { name: "Leiste" })).toBeTruthy();
    expect(screen.getByLabelText("Suche")).toBeTruthy();
  });

  it("names the sort list button", () => {
    inGrid(<DataGridSortList labels={{ sortAriaLabel: "Sortieren" }} />);
    expect(screen.getByRole("button", { name: "Sortieren" })).toBeTruthy();
  });

  it("titles the keybindings dialog, and merges a nested category", () => {
    inGrid(<DataGridKeybindingsDialog defaultOpen labels={{ title: "Tasten", categories: { navigation: "Bewegen" } }} />);
    expect(screen.getByRole("dialog", { name: "Tasten" })).toBeTruthy();
    expect(screen.getByText("Bewegen")).toBeTruthy();
  });

  it("names the export, import, and print buttons", () => {
    inGrid(
      <>
        <DataGridExportButton labels={{ exportButtonAriaLabel: "Ausgabe" }} />
        <DataGridImportButton createRow={() => ({ id: "n", name: "" })} labels={{ importButton: "Einlesen" }} />
        <DataGridPrintButton labels={{ printButtonAriaLabel: "Drucken" }} />
      </>,
    );
    expect(screen.getByRole("button", { name: "Ausgabe" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Einlesen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Drucken" })).toBeTruthy();
  });

  it("names the find and replace panel", async () => {
    let findReplace!: UseDataGridFindReplaceResult;
    function Harness() {
      findReplace = useDataGridFindReplace({ labels: { dialogLabel: "Suchen und ersetzen" } });
      return (
        <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id} plugins={[findReplace.plugin]}>
          <DataGridRoot />
        </DataGridProvider>
      );
    }
    render(<Harness />);
    await act(async () => findReplace.open("find"));
    expect(screen.getByRole("dialog", { name: "Suchen und ersetzen" })).toBeTruthy();
  });

  it("names the items of the cell menu", () => {
    inGrid(
      <DataGridContextMenu labels={{ copy: "Kopieren" }}>
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("gridcell", { name: /a/ }));
    expect(screen.getByRole("menuitem", { name: /Kopieren/ })).toBeTruthy();
  });
});
