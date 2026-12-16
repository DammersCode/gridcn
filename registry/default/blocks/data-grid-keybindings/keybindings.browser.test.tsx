import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
  type Keymap,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/use-data-grid-history";
import { useDataGridFindReplace } from "@/registry/default/blocks/data-grid-find-replace/use-data-grid-find-replace";
import { DataGridKeybindingsDialog } from "./keybindings-dialog";
import { useDataGridKeybindings } from "./use-data-grid-keybindings";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply
import "@/app/global.css";

type Row = { id: string; name: string };

const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 }] as const);

const ROWS: Row[] = [
  { id: "r0", name: "Alice" },
  { id: "r1", name: "Bob" },
];

const columnsWithHeaderInput = defineColumns<Row>()([
  { id: "name", header: <input aria-label="Header note" />, accessorKey: "name", type: "text", width: 140 },
] as const);

function Harness({ gridColumns = columns }: { gridColumns?: typeof columns | typeof columnsWithHeaderInput }) {
  const keys = useDataGridKeybindings();
  const history = useDataGridHistory();
  return (
    <DataGridProvider data={ROWS} columns={gridColumns} getRowId={(r) => r.id} plugins={[keys.plugin, history.plugin]}>
      <DataGridRoot className="h-[300px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

function gridCell(rowText: string): HTMLElement {
  return [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((c) => c.textContent?.includes(rowText))!;
}

describe("useDataGridKeybindings + DataGridKeybindingsDialog", () => {
  it("'?' opens the dialog while the grid container has focus", async () => {
    await render(<Harness />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await userEvent.click(gridCell("Alice"));
    await userEvent.keyboard("?");

    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    await expect.element(page.getByText("Keyboard shortcuts")).toBeInTheDocument();
  });

  it("'?' does not leak into the grid's type-to-edit fallback and overwrite the active cell", async () => {
    await render(<Harness />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await userEvent.click(gridCell("Alice"));
    await userEvent.keyboard("?");

    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    expect(gridCell("Alice").textContent).toContain("Alice");
    await expect.element(page.getByRole("gridcell", { name: "?" })).not.toBeInTheDocument();
  });

  it("leaves '?' typed into an input a header renders to that input", async () => {
    await render(<Harness gridColumns={columnsWithHeaderInput} />);
    const input = page.getByRole("textbox", { name: "Header note" });
    await expect.element(input).toBeInTheDocument();

    await userEvent.click(input);
    await userEvent.keyboard("?");

    await expect.element(input).toHaveValue("?");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("ignores '?' during an IME composition", async () => {
    await render(<Harness />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(gridCell("Alice"));

    const composing = new KeyboardEvent("keydown", { key: "?", shiftKey: true, isComposing: true, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(composing);

    expect(composing.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("lists a known keymap binding (Undo: mod Z) and the native Copy shortcut", async () => {
    await render(<Harness />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await userEvent.click(gridCell("Alice"));
    await userEvent.keyboard("?");
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();

    const undoRow = document.querySelector('[data-keybindings-action="undo"]');
    expect(undoRow?.textContent).toContain("Undo");
    expect(undoRow?.textContent).toContain("Z");

    const copyRow = document.querySelector('[data-keybindings-action="nativeCopy"]');
    expect(copyRow?.textContent).toContain("Copy");
    expect(copyRow?.textContent).toContain("C");
  });

  it("leaves out Delete rows and Move rows on a grid that allows neither", async () => {
    await render(<Harness />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(gridCell("Alice"));
    await userEvent.keyboard("?");
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    expect(document.querySelector('[data-keybindings-action="moveRowsUp"]')).toBeNull();
    expect(document.querySelector('[data-keybindings-action="undo"]')).not.toBeNull();
  });

  it("lists Open column filter only while a header filter renders", async () => {
    const filterColumns = defineColumns<{ id: string; qty: number }>()([{ id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 140 }] as const);
    for (const withSlot of [false, true]) {
      const screen = await render(
        <DataGridProvider data={[{ id: "r0", qty: 1 }]} columns={filterColumns} getRowId={(r) => r.id}>
          <DataGridKeybindingsDialog trigger={<button type="button">Shortcuts</button>} />
          <DataGridRoot className="h-[300px]" renderHeaderFilter={withSlot ? () => <button type="button" data-grid-header-filter-trigger="" /> : undefined}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: "Shortcuts" }));
      await expect.element(page.getByRole("dialog")).toBeInTheDocument();
      await expect.poll(() => document.querySelector('[data-keybindings-action="openColumnFilter"]') !== null).toBe(withSlot);
      await screen.unmount();
    }
  });

  it("lists a custom command with its label and group", async () => {
    // a real consumer augments GridActions via declaration merging; the repo's tsc program can't
    // host that (it would break the exhaustive GridAction test), so the demo binding is asserted
    const keymap = { saveRow: ["mod+s"] } as Keymap;
    await render(
      <DataGridProvider
        data={ROWS}
        columns={columns}
        getRowId={(r) => r.id}
        commands={{ saveRow: { label: "Save row", group: "editing", run: () => {} } }}
        keymap={keymap}
      >
        <DataGridKeybindingsDialog open />
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );

    const row = document.querySelector('[data-keybindings-action="saveRow"]');
    expect(row?.textContent).toContain("Save row");
    expect(row?.textContent).toContain("S");
    expect(row?.closest('[data-keybindings-category="editing"]')).not.toBeNull();
  });

  it("Escape closes the dialog", async () => {
    await render(<Harness />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await userEvent.click(gridCell("Alice"));
    await userEvent.keyboard("?");
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});

function FindReplaceDialog({ keymap }: { keymap?: Keymap }) {
  const findReplace = useDataGridFindReplace();
  const history = useDataGridHistory();
  return (
    <DataGridProvider data={ROWS} columns={columns} getRowId={(r) => r.id} plugins={[findReplace.plugin, history.plugin]} keymap={keymap}>
      <DataGridKeybindingsDialog open />
      <DataGridRoot className="h-[300px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

function chipLabels(action: string): string[] {
  const row = document.querySelector(`[data-keybindings-action="${action}"]`);
  return [...(row?.querySelectorAll("kbd") ?? [])].map((k) => k.textContent ?? "");
}

describe("find-replace plugin bindings in the dialog", () => {
  it("lists Find and Find and replace with their chips under the selection category", async () => {
    await render(<FindReplaceDialog />);
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();

    const find = document.querySelector('[data-keybindings-action="openFind"]');
    const replace = document.querySelector('[data-keybindings-action="openFindReplace"]');
    expect(find?.textContent).toContain("Find");
    expect(find?.textContent).not.toContain("Open find");
    expect(replace?.textContent).toContain("Find and replace");
    expect(chipLabels("openFind")).toContain("F");
    expect(chipLabels("openFindReplace")).toContain("Enter");
    expect(find?.closest('[data-keybindings-category="selection"]')).not.toBeNull();
    expect(replace?.closest('[data-keybindings-category="selection"]')).not.toBeNull();
    expect(document.querySelector('[data-keybindings-category="other"]')).toBeNull();
  });

  it("reflects keymap overrides for a core action and a plugin action", async () => {
    await render(<FindReplaceDialog keymap={{ redo: ["mod+u"], openFind: ["mod+shift+f"] }} />);
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();

    expect(chipLabels("redo")).toContain("U");
    expect(chipLabels("redo")).not.toContain("Y");
    const findChips = chipLabels("openFind");
    expect(findChips).toContain("F");
    expect(findChips.length).toBe(3);
  });
});
