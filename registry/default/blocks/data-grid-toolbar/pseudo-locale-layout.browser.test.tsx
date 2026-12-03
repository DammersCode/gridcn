import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type DeepPartialLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { buildDefaultLabels } from "@/registry/default/blocks/data-grid/label-defaults";
import { DataGridColumnsMenu, DataGridFilterMenu, DataGridSearch, DataGridToolbar } from "./data-grid-toolbar";
import { DataGridImportButton, DataGridExportButton } from "../data-grid-io/data-grid-io";
import { DataGridKeybindingsDialog } from "../data-grid-keybindings/keybindings-dialog";
import "@/app/global.css";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 }] as const);

// guard: every word 150 percent as long, so a fixed width or a clipped label shows up
const grow = (text: string): string => text.replace(/\S+/g, (word) => word + "x".repeat(Math.ceil(word.length / 2)));
function expand(value: unknown): unknown {
  if (typeof value === "string") return grow(value);
  if (typeof value === "function") return (...args: unknown[]) => expand((value as (...a: unknown[]) => unknown)(...args));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expand(entry)]));
  return value;
}
const longLabels = expand(buildDefaultLabels("en-US")) as DeepPartialLabels;

/** The visible elements whose own text is cut: wider content than box, with overflow hidden. */
function clipped(root: Element): string[] {
  return [...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => {
      const style = getComputedStyle(el);
      return el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && (style.overflowX === "hidden" || style.textOverflow === "ellipsis") && el.textContent?.trim();
    })
    .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute("data-slot") ?? el.getAttribute("aria-label") ?? ""}] "${el.textContent?.trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
}

describe("150 percent text (guard)", () => {
  it("toolbar and keybindings dialog do not clip a label", async () => {
    await render(
      <div style={{ width: 900 }}>
        <DataGridProvider data={[{ id: "a", name: "A" }]} columns={columns} getRowId={(r) => r.id} labels={longLabels}>
          <DataGridToolbar>
            <DataGridSearch />
            <DataGridFilterMenu />
            <DataGridColumnsMenu />
            <DataGridImportButton createRow={(): Row => ({ id: "x", name: "" })} />
            <DataGridExportButton />
          </DataGridToolbar>
          <DataGridKeybindingsDialog defaultOpen />
          <DataGridRoot className="h-[200px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain(grow("Keyboard shortcuts"));
    const cutPlaceholders = [...document.querySelectorAll<HTMLInputElement>("input[placeholder]")].filter((input) => {
      const probe = Object.assign(document.createElement("span"), { textContent: input.placeholder });
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:" + getComputedStyle(input).font;
      document.body.append(probe);
      const cut = probe.offsetWidth > input.clientWidth;
      probe.remove();
      return cut;
    });
    expect(cutPlaceholders.map((input) => input.placeholder)).toEqual([]);
    expect(clipped(document.body)).toEqual([]);
  });
});
