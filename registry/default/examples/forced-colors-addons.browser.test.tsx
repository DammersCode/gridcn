import { cdp, page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridKeybindingsDialog } from "@/registry/default/blocks/data-grid-keybindings/keybindings-dialog";
import { SetFilterList } from "@/registry/default/blocks/data-grid-toolbar/set-filter-list";
import { Dropzone, DropzoneEmptyState } from "@/registry/default/blocks/dropzone/dropzone";
import { DataGridBody, DataGridHeader, DataGridRoot } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridFindReplace } from "@/registry/default/blocks/data-grid-find-replace/use-data-grid-find-replace";
import DataGridEventsDemo from "./data-grid-events-demo";
import "@/app/global.css";
import { hasCdp } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

const forcedColors = (value: "active" | "none") => cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value }] });
const NO_ROWS: { id: string }[] = [];
const outlineOf = (el: Element) => getComputedStyle(el).outlineStyle;
const findRows = [{ id: "r0", name: "item" }];
const findColumns = defineColumns<{ id: string; name: string }>()([{ id: "name", header: "Name", accessorKey: "name", type: "text" }] as const);

function FindGrid() {
  const findReplace = useDataGridFindReplace();
  return (
    <DataGridProvider data={findRows} columns={findColumns} getRowId={(r) => r.id} plugins={[findReplace.plugin]}>
      <DataGridRoot className="h-[200px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

afterEach(async () => {
  if (hasCdp) await forcedColors("none");
});

// CDP emulation exists only in Chromium
describe.skipIf(!hasCdp)("forced colors keep the add-on focus and active marks", () => {
  it("outlines the focused keybindings list", async () => {
    await forcedColors("active");
    await render(
      <DataGridProvider data={NO_ROWS} columns={defineColumns<{ id: string }>()([])} getRowId={(r) => r.id}>
        <DataGridKeybindingsDialog defaultOpen />
      </DataGridProvider>,
    );
    const list = await page.getByRole("region").findElement();
    for (let i = 0; i < 3 && document.activeElement !== list; i++) await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(list);
    expect(outlineOf(list.parentElement!)).toBe("solid");
  });

  it("outlines the focused dropzone", async () => {
    await forcedColors("active");
    await render(
      <>
        <button type="button">Before</button>
        <Dropzone onDrop={() => {}}>
          <DropzoneEmptyState />
        </Dropzone>
      </>,
    );
    await userEvent.click(page.getByRole("button", { name: "Before" }));
    await userEvent.keyboard("{Tab}");
    const zone = document.activeElement!;
    expect(zone.getAttribute("role")).toBe("button");
    expect(outlineOf(zone)).toBe("solid");
  });

  it("outlines the active value of the set filter list", async () => {
    await forcedColors("active");
    const options = ["Alpha", "Beta", "Gamma"].map((label) => ({ key: label, label }));
    await render(<SetFilterList options={options} checked={new Set()} onToggle={() => {}} onEnter={() => {}} idPrefix="t" ariaLabel="Values" />);
    page.getByRole("listbox").element().focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => document.querySelector("[role=option][data-active]")).toBeTruthy();
    expect(outlineOf(document.querySelector("[role=option][data-active]")!)).toBe("solid");
  });

  it("outlines the focused event inspector of the events demo", async () => {
    await forcedColors("active");
    await render(<DataGridEventsDemo />);
    const inspector = page.getByRole("region", { name: "Event inspector" }).element();
    await userEvent.click(page.getByRole("heading", { name: "Event inspector" }));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(inspector);
    expect(outlineOf(inspector.parentElement!)).toBe("solid");
  });

  it("outlines the focused find and replace fields", async () => {
    await forcedColors("active");
    await render(<FindGrid />);
    await page.getByRole("gridcell").first().click();
    await userEvent.keyboard("{Shift>}{Alt>}{Enter}{/Alt}{/Shift}");
    const find = page.getByRole("textbox", { name: "Find" }).element();
    await expect.poll(() => document.activeElement).toBe(find);
    expect(outlineOf(find.closest("[data-find-field]")!)).toBe("solid");
    await userEvent.click(page.getByRole("textbox", { name: "Replace with" }));
    const replace = page.getByRole("textbox", { name: "Replace with" }).element();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Tab}");
    expect(document.activeElement).toBe(replace);
    expect(outlineOf(replace.closest("[data-slot=input-group]")!)).toBe("solid");
  });
});
