import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import Tree from "@/registry/default/examples/data-grid-tree-data-demo";
import Multi from "@/registry/default/examples/data-grid-multi-select-demo";
import Status from "@/registry/default/examples/data-grid-status-bar-demo";
import Keys from "@/registry/default/examples/data-grid-keybindings-demo";
import "@/app/global.css";

const active = () => document.activeElement as HTMLElement;
const cellOf = (columnId: string, index = 0) => document.querySelectorAll<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)[index]!;
const focusCell = async (cell: HTMLElement) => {
  await userEvent.click(cell);
  cell.focus();
};

describe("screen reader semantics, read from the accessibility attributes", () => {
  it("a tree cell carries expanded state and the row carries level, position, and size", async () => {
    await render(
      <main>
        <Tree />
      </main>,
    );
    await expect.poll(() => document.querySelector('[role="treegrid"]')).not.toBeNull();
    const cell = document.querySelector<HTMLElement>('[role="gridcell"][aria-expanded]')!;
    const row = cell.closest('[role="row"]')!;
    for (const name of ["aria-level", "aria-posinset", "aria-setsize"]) expect(Number(row.getAttribute(name))).toBeGreaterThan(0);
    expect(Number(row.getAttribute("aria-rowindex"))).toBeGreaterThan(0);
    cell.click();
    cell.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => cell.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.poll(() => cell.getAttribute("aria-expanded")).toBe("false");
    expect(cell.querySelector("[data-grid-tree-toggle]")?.getAttribute("tabindex")).toBe("-1");
  });

  it("the multi-select popup is a named dialog with a labelled combobox and selectable options, and Escape returns focus to the cell", async () => {
    await render(
      <main>
        <Multi />
      </main>,
    );
    await expect.poll(() => cellOf("labels")).toBeTruthy();
    const cell = cellOf("labels");
    await focusCell(cell);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(active().getAttribute("role")).toBe("combobox");
    expect(active().getAttribute("aria-label")).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBeTruthy();
    expect(document.querySelectorAll('[role="option"][aria-selected]').length).toBeGreaterThan(0);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => active().getAttribute("aria-activedescendant")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => cell.contains(active()) || active() === cell).toBe(true);
  });

  it("the status bar is one polite atomic status region with the aggregates in its text", async () => {
    await render(
      <main>
        <Status />
      </main>,
    );
    await expect.poll(() => cellOf("age")).toBeTruthy();
    await focusCell(cellOf("age"));
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{ArrowRight}{/Shift}");
    await expect.poll(() => [...document.querySelectorAll('[role="status"]')].find((node) => node.textContent?.includes("Count"))).toBeTruthy();
    const bar = [...document.querySelectorAll('[role="status"]')].find((node) => node.textContent?.includes("Count"))!;
    expect(bar.getAttribute("aria-live")).toBe("polite");
    expect(bar.getAttribute("aria-atomic")).toBe("true");
  });

  it("the shortcuts dialog is named and described, takes focus, and Escape returns focus to the grid cell", async () => {
    await render(
      <main>
        <Keys />
      </main>,
    );
    await expect.poll(() => document.querySelector('[role="gridcell"][data-column-id]')).not.toBeNull();
    const cell = document.querySelector<HTMLElement>('[role="gridcell"][data-column-id]')!;
    await focusCell(cell);
    await userEvent.keyboard("?");
    await expect.poll(() => document.querySelector('[role="dialog"]')).not.toBeNull();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")?.textContent).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    expect(dialog.contains(active())).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => active()).toBe(cell);
  });
});
