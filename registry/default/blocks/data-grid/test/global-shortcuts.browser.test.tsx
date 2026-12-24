import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { type ReactNode, useState } from "react";
import { DataGrid, DataGridBody, DataGridGlobalShortcuts, DataGridHeader, type ColumnDef } from "../data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
// real stylesheet so Tailwind's ring/tint utilities actually apply
import "@/app/global.css";

type Row = { id: string; name: string; age: number };

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, name: `Person ${i}`, age: 20 + i }));
}

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 100 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 100 },
];

function gridCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')];
}

/** One history-backed grid; the toolbar element (outside the grid) is the focus target the global layer must serve. */
function HistoryGrid({ withShortcuts, toolbarId }: { withShortcuts: boolean; toolbarId: string }) {
  const grid = useDataGridState(makeRows(5), { getRowId: (r) => r.id });
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
      <div style={{ width: 40 }}>
        <button id={toolbarId}>toolbar</button>
      </div>
      <div style={{ height: 300 }}>
        <DataGrid
          {...grid}
          columns={columns}
          className="h-[300px]"
        >
          {withShortcuts ? (
            <>
              <DataGridGlobalShortcuts />
              <DataGridHeader />
              <DataGridBody />
            </>
          ) : undefined}
        </DataGrid>
      </div>
    </div>
  );
}

describe("global keyboard shortcuts (focus outside the grid)", () => {
  it("Ctrl+Z on a toolbar button outside the grid undoes the grid's last edit, Ctrl+Y re-applies it", async () => {
    await render(<HistoryGrid withShortcuts toolbarId="toolbar" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[1]!; // "name" column, row 0
    const originalText = cell.textContent;

    await userEvent.click(cell);
    await userEvent.keyboard("Edited"); // type-to-replace opens the editor seeded with it
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Edited")).toBeInTheDocument();

    // focus leaves the grid entirely — the toolbar button owns DOM focus now
    await userEvent.click(document.getElementById("toolbar")!);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[1]!.textContent).toBe(originalText);

    await userEvent.keyboard("{Control>}y{/Control}");
    expect(gridCells()[1]!.textContent).toBe("Edited");
  });

  it("a page listener registered before the grid sees defaultPrevented once the grid handled the key", async () => {
    const seen: boolean[] = [];
    const listener = (event: KeyboardEvent) => seen.push(event.defaultPrevented);
    window.addEventListener("keydown", listener);
    try {
      await render(<HistoryGrid withShortcuts toolbarId="toolbar" />);
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      await userEvent.click(gridCells()[1]!);
      await userEvent.keyboard("Edited");
      await userEvent.keyboard("{Enter}");
      await userEvent.click(document.getElementById("toolbar")!);
      seen.length = 0;
      await userEvent.keyboard("{Control>}z{/Control}");
      expect(seen.at(-1)).toBe(true);
    } finally {
      window.removeEventListener("keydown", listener);
    }
  });

  it("a stationary Ctrl+Z inside the toolbar input does not touch the grid (editable-target guard)", async () => {
    await render(
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <input id="toolbar-input" />
        <div style={{ height: 300 }}>
          <HistoryGrid withShortcuts toolbarId="toolbar" />
        </div>
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[1]!;

    await userEvent.click(cell);
    await userEvent.keyboard("Edited");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Edited")).toBeInTheDocument();

    // the field's native undo/redo must win — the grid stays untouched
    const input = document.getElementById("toolbar-input") as HTMLInputElement;
    await userEvent.click(input);
    await userEvent.type(input, "abc");
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[1]!.textContent).toBe("Edited");
  });

  it("without the opt-in layer, Ctrl+Z outside the grid does nothing to the grid", async () => {
    await render(<HistoryGrid withShortcuts={false} toolbarId="toolbar" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[1]!;

    await userEvent.click(cell);
    await userEvent.keyboard("Edited");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Edited")).toBeInTheDocument();

    await userEvent.click(document.getElementById("toolbar")!);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[1]!.textContent).toBe("Edited"); // no global layer → nothing fires
  });

  it("with two opted-in grids, the last focused one owns the shortcut", async () => {
    await render(
      <div style={{ display: "flex", gap: 16 }}>
        <HistoryGrid withShortcuts toolbarId="toolbar-a" />
        <HistoryGrid withShortcuts toolbarId="toolbar-b" />
      </div>,
    );
    // page-scoped getByRole is strict (one element), so probe the DOM directly for the two grids
    await vi.waitFor(() => expect(document.querySelectorAll('[role="grid"]').length).toBe(2));
    const stride = columns.length;

    // grid A (first 5 rows): edit row 0's name
    const cellA = gridCells()[1]!;
    const originalA = cellA.textContent;
    await userEvent.click(cellA);
    await userEvent.keyboard("EditedA");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("EditedA")).toBeInTheDocument();

    // focus lands in grid B (B claims), then on a toolbar button; Ctrl+Z must NOT undo A
    const cellB = gridCells()[1 + 5 * stride]!; // grid B, row 0, name column
    await userEvent.click(cellB);
    await userEvent.click(document.getElementById("toolbar-b")!);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[1]!.textContent).toBe("EditedA"); // A untouched — B owns focus and has nothing to undo

    // Focus returns to grid A, which re-claims; Ctrl+Z undoes A.
    await userEvent.click(gridCells()[1]!);
    await userEvent.click(document.getElementById("toolbar-a")!);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[1]!.textContent).toBe(originalA);
  });

  it("a focused grid nested in a cell owns the shortcut, not the grid around it", async () => {
    function InnerGrid() {
      const inner = useDataGridState(makeRows(2).map((row) => ({ ...row, name: `Inner ${row.id}` })), { getRowId: (r) => r.id });
      return (
        <DataGrid {...inner} columns={columns.slice(0, 2)} className="h-[140px]">
          <DataGridGlobalShortcuts />
          <DataGridHeader />
          <DataGridBody />
        </DataGrid>
      );
    }
    const outerColumns: readonly ColumnDef<Row, unknown>[] = [
      columns[1]!,
      { id: "nested", header: "Nested", accessorKey: "id", width: 300, renderCell: ({ rowId }) => (rowId === "row-0" ? <InnerGrid /> : null) },
    ];
    function Outer() {
      const outer = useDataGridState(makeRows(3), { getRowId: (r) => r.id });
      return (
        <div>
          <button id="toolbar">toolbar</button>
          <DataGrid {...outer} columns={outerColumns} rowHeight={160} className="h-[500px]">
            <DataGridGlobalShortcuts />
            <DataGridHeader />
            <DataGridBody />
          </DataGrid>
        </div>
      );
    }
    await render(<Outer />);
    await vi.waitFor(() => expect(document.querySelectorAll('[role="grid"]').length).toBe(2));
    const cellWithText = (text: string) => gridCells().find((cell) => cell.textContent === text)!;

    await userEvent.click(cellWithText("Person 1"));
    await userEvent.keyboard("OuterEdit{Enter}");
    await expect.element(page.getByText("OuterEdit")).toBeInTheDocument();
    await userEvent.click(cellWithText("Inner row-0"));
    await userEvent.keyboard("InnerEdit{Enter}");
    await expect.element(page.getByText("InnerEdit")).toBeInTheDocument();

    await userEvent.click(document.getElementById("toolbar")!);
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.element(page.getByText("Inner row-0")).toBeInTheDocument();
    expect(cellWithText("OuterEdit")).toBeDefined();
  });

  it("a keymap override applies to the global gate too (remap undo to mod+u)", async () => {
    function RemappedHistoryGrid(): ReactNode {
      const grid = useDataGridState(makeRows(5), { getRowId: (r) => r.id });
      return (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <button id="toolbar">toolbar</button>
          <div style={{ height: 300 }}>
            <DataGrid {...grid} columns={columns} keymap={{ undo: ["mod+u"] }} className="h-[300px]">
              <>
                <DataGridGlobalShortcuts />
                <DataGridHeader />
                <DataGridBody />
              </>
            </DataGrid>
          </div>
        </div>
      );
    }
    await render(<RemappedHistoryGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[1]!;
    const originalText = cell.textContent;

    await userEvent.click(cell);
    await userEvent.keyboard("Edited");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Edited")).toBeInTheDocument();

    // inside the grid the remap applies too: mod+u undoes, mod+z no longer does
    await userEvent.keyboard("{Control>}u{/Control}");
    expect(gridCells()[1]!.textContent).toBe(originalText);

    // and outside the grid the SAME remapped binding fires
    await userEvent.click(document.getElementById("toolbar")!);
    await userEvent.keyboard("{Control>}y{/Control}"); // redo brings "Edited" back first
    expect(gridCells()[1]!.textContent).toBe("Edited");
    await userEvent.keyboard("{Control>}u{/Control}");
    expect(gridCells()[1]!.textContent).toBe(originalText);
  });

  it("a flagged action (selectAll) fires outside the grid, exactly like its in-grid binding", async () => {
    function SelectAllGrid(): ReactNode {
      const grid = useDataGridState(makeRows(5), { getRowId: (r) => r.id });
      return (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <button id="toolbar">toolbar</button>
          <div style={{ height: 300 }}>
            <DataGrid {...grid} columns={columns} className="h-[300px]">
              <>
                <DataGridGlobalShortcuts selectAll />
                <DataGridHeader />
                <DataGridBody />
              </>
            </DataGrid>
          </div>
        </div>
      );
    }
    await render(<SelectAllGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cells = gridCells();
    expect(cells.some((c) => c.getAttribute("aria-selected") === "true")).toBe(false);

    // focus lands in the grid (the ownership claim), then leaves it
    await userEvent.click(cells[1]!);
    await userEvent.click(document.getElementById("toolbar")!);
    await userEvent.keyboard("{Control>}a{/Control}");

    // the window layer dispatched the grid's own selectAll: every cell selected
    expect(cells.every((c) => c.getAttribute("aria-selected") === "true")).toBe(true);
  });

  it("flipping the undo/redo flags while focus is inside the grid keeps multi-grid ownership", async () => {
    // An enabled-set change must not take a fresh gridId: with focus already inside, ownsFocus would stay false and the binding die until re-focus.
    function FlipGrid() {
      const [narrow, setNarrow] = useState(false);
      const grid = useDataGridState(makeRows(5), { getRowId: (r) => r.id });
      return (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <button id="flip" onClick={() => setNarrow(true)}>flip</button>
          <button id="toolbar">toolbar</button>
          <div style={{ height: 300 }}>
            <DataGrid {...grid} columns={columns} className="h-[300px]">
              {narrow ? (
                <>
                  <DataGridGlobalShortcuts undo />
                  <DataGridHeader />
                  <DataGridBody />
                </>
              ) : (
                <>
                  <DataGridGlobalShortcuts />
                  <DataGridHeader />
                  <DataGridBody />
                </>
              )}
            </DataGrid>
          </div>
        </div>
      );
    }
    await render(<FlipGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[1]!;
    const originalText = cell.textContent;

    await userEvent.click(cell);
    await userEvent.keyboard("Edited");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Edited")).toBeInTheDocument();

    // flip the layer's config after the grid claimed ownership; the re-render must not drop it
    await userEvent.click(document.getElementById("flip")!);

    // focus leaves the grid; the layer must still own the shortcut the grid claimed
    await userEvent.click(document.getElementById("toolbar")!);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[1]!.textContent).toBe(originalText);
  });

  describe("a flag that changes at runtime", () => {
    function ToggleGrid({ first }: { first: boolean }) {
      const [undo, setUndo] = useState(first);
      const grid = useDataGridState(makeRows(5), { getRowId: (r) => r.id });
      return (
        <div>
          <button id="toggle" onClick={() => setUndo(!undo)}>toggle</button>
          <DataGrid {...grid} columns={columns} className="h-[300px]">
            <DataGridGlobalShortcuts undo={undo} />
            <DataGridHeader />
            <DataGridBody />
          </DataGrid>
        </div>
      );
    }

    async function editThenToggle(first: boolean) {
      await render(<ToggleGrid first={first} />);
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      const originalText = gridCells()[1]!.textContent;
      await userEvent.click(gridCells()[1]!);
      await userEvent.keyboard("Edited");
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByText("Edited")).toBeInTheDocument();
      await userEvent.click(document.getElementById("toggle")!);
      await userEvent.keyboard("{Control>}z{/Control}");
      return originalText;
    }

    it("turned off, the shortcut stops at once", async () => {
      await editThenToggle(true);
      expect(gridCells()[1]!.textContent).toBe("Edited");
    });

    it("turned on, the shortcut works at once", async () => {
      const originalText = await editThenToggle(false);
      expect(gridCells()[1]!.textContent).toBe(originalText);
    });
  });

  it("stays out of the way while a popup edit session is open (Ctrl+Z in the select list undoes nothing)", async () => {
    type RoleRow = { id: string; name: string; role: string };
    const roleColumns: readonly ColumnDef<RoleRow, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
      {
        id: "role",
        header: "Role",
        accessorKey: "role",
        type: "select",
        width: 120,
        options: { choices: [{ value: "admin", label: "Admin" }, { value: "user", label: "User" }] },
      },
    ];
    function RoleGrid(): ReactNode {
      const grid = useDataGridState<RoleRow>([{ id: "1", name: "Ada", role: "admin" }], { getRowId: (r) => r.id });
      return (
        <div style={{ height: 300 }}>
          <DataGrid {...grid} columns={roleColumns} className="h-[300px]">
            <>
              <DataGridGlobalShortcuts />
              <DataGridHeader />
              <DataGridBody />
            </>
          </DataGrid>
        </div>
      );
    }
    await render(<RoleGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(gridCells()[0]!);
    await userEvent.keyboard("Edited");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Edited")).toBeInTheDocument();

    await userEvent.click(gridCells()[1]!);
    await userEvent.keyboard("{Enter}");
    // the select editor loads lazily, so the list lands after the import
    const user = page.getByRole("option", { name: "User" });
    await expect.element(user).toBeInTheDocument();
    (user.element() as HTMLElement).focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(gridCells()[0]!.textContent).toBe("Edited");
  });
});

describe("global keyboard shortcuts in a read-only grid", () => {
  function ReadOnlyGrid() {
    const grid = useDataGridState(makeRows(3), { getRowId: (r) => r.id });
    return (
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <button id="ro-toolbar">toolbar</button>
        <div style={{ height: 300 }}>
          <DataGrid {...grid} columns={columns} readOnly className="h-[300px]">
            <DataGridGlobalShortcuts />
            <DataGridHeader />
            <DataGridBody />
          </DataGrid>
        </div>
      </div>
    );
  }

  it("Ctrl+Z outside the grid is a no-op when readOnly (the history command is gated off)", async () => {
    await render(<ReadOnlyGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[1]!;
    const before = cell.textContent;

    await userEvent.click(document.getElementById("ro-toolbar")!);
    await userEvent.keyboard("{Control>}z{/Control}");

    expect(cell.textContent).toBe(before);
  });
});
