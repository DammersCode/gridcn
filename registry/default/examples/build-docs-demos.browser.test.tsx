import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import BulkActionsDemo from "@/registry/default/examples/data-grid-bulk-actions-demo";
import ClipboardProcessDemo from "@/registry/default/examples/data-grid-clipboard-process-demo";
import DetailFormDemo from "@/registry/default/examples/data-grid-detail-form-demo";
import EditableColumnsDemo from "@/registry/default/examples/data-grid-editable-columns-demo";
import GateTimeoutDemo from "@/registry/default/examples/data-grid-gate-timeout-demo";
import PluginDemo from "@/registry/default/examples/data-grid-plugin-demo";
import RecordUndoDemo from "@/registry/default/examples/data-grid-record-undo-demo";
import RememberViewDemo from "@/registry/default/examples/data-grid-remember-view-demo";
import RenderCellDemo from "@/registry/default/examples/data-grid-render-cell-demo";
import RoleLockDemo from "@/registry/default/examples/data-grid-role-lock-demo";
import RowFormDemo from "@/registry/default/examples/data-grid-row-form-demo";
import TreeChecksDemo from "@/registry/default/examples/data-grid-tree-checks-demo";
import VetoKeysDemo from "@/registry/default/examples/data-grid-veto-keys-demo";
import AnnouncementsDemo from "@/registry/default/examples/data-grid-announcements-demo";
import ColumnLayoutDemo from "@/registry/default/examples/data-grid-column-layout-demo";
import CustomCellDemo from "@/registry/default/examples/data-grid-custom-cell-demo";
import LargeDataDemo from "@/registry/default/examples/data-grid-large-data-demo";
import { watchDom } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import "@/app/global.css";
import { clipboardEvent } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

const pendingShows = () => document.body.textContent?.includes("Asking the server for the lock...") ?? false;

const DEMOS = [
  ["announcements", <AnnouncementsDemo key="announcements" />],
  ["column-layout", <ColumnLayoutDemo key="column-layout" />],
  ["custom-cell", <CustomCellDemo key="custom-cell" />],
  ["large-data", <LargeDataDemo key="large-data" />],
  ["bulk-actions", <BulkActionsDemo key="bulk-actions" />],
  ["clipboard-process", <ClipboardProcessDemo key="clipboard-process" />],
  ["detail-form", <DetailFormDemo key="detail-form" />],
  ["editable-columns", <EditableColumnsDemo key="editable-columns" />],
  ["gate-timeout", <GateTimeoutDemo key="gate-timeout" />],
  ["plugin", <PluginDemo key="plugin" />],
  ["record-undo", <RecordUndoDemo key="record-undo" />],
  ["remember-view", <RememberViewDemo key="remember-view" />],
  ["render-cell", <RenderCellDemo key="render-cell" />],
  ["role-lock", <RoleLockDemo key="role-lock" />],
  ["row-form", <RowFormDemo key="row-form" />],
  ["tree-checks", <TreeChecksDemo key="tree-checks" />],
  ["veto-keys", <VetoKeysDemo key="veto-keys" />],
] as const;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Tags the first cell of a column with a test id and returns its locator. */
async function firstCell(columnId: string, testId: string) {
  const cell = await vi.waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`);
    if (!found) throw new Error(`no ${columnId} cell`);
    return found;
  });
  cell.dataset["testid"] = testId;
  return page.getByTestId(testId);
}

const cellTexts = (columnId: string) => [...document.querySelectorAll(`[role="gridcell"][data-column-id="${columnId}"]`)].map((cell) => cell.textContent);

// The cell of the n-th data row (0-based, view order) in a column.
const cellAt = (row: number, columnId: string) =>
  document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][data-column-id="${columnId}"]`);

/** Clicks a cell, types over its value, and presses Enter; a locked cell opens no editor, so its value stays. */
async function typeInto(row: number, columnId: string, text: string): Promise<void> {
  const cell = await vi.waitFor(() => {
    const found = cellAt(row, columnId);
    if (!found) throw new Error(`no ${columnId} cell in row ${row}`);
    return found;
  });
  cell.dataset["testid"] = `${columnId}-${row}`;
  await userEvent.click(page.getByTestId(`${columnId}-${row}`));
  await userEvent.keyboard(text);
  await userEvent.keyboard("{Enter}");
}

describe("build docs demos", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errors = vi.spyOn(console, "error");
  });
  afterEach(() => {
    errors.mockRestore();
    localStorage.removeItem("gridcn-remember-view-demo");
    localStorage.removeItem("gridcn-column-layout-demo");
  });

  for (const [name, el] of DEMOS) {
    it(`${name} demo renders a grid with rows and no console errors`, async () => {
      await render(el);
      await expect.poll(() => document.querySelectorAll('[role="gridcell"]').length).toBeGreaterThan(0);
      for (let i = 0; i < 5; i += 1) await frame();
      expect(errors).not.toHaveBeenCalled();
    });
  }

  it("veto-keys: Enter on a notes cell opens the panel instead of the editor", async () => {
    await render(<VetoKeysDemo />);
    await userEvent.click(await firstCell("notes", "first-notes"));
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("region", { name: "Order notes" })).toBeVisible();
    expect(document.querySelector('[role="grid"] input, [role="grid"] textarea')).toBeNull();
  });

  it("row-form: saving the form writes the customer into the grid", async () => {
    await render(<RowFormDemo />);
    await userEvent.click(await firstCell("customerName", "first-customer"));
    await page.getByRole("textbox", { name: "Customer" }).fill("Northwind Ltd");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await expect.poll(() => cellTexts("customerName")[0]).toBe("Northwind Ltd");
  });

  it("detail-form: a saved note lands in the row and one detail row stays open", async () => {
    await render(<DetailFormDemo />);
    await userEvent.click(page.getByRole("button", { name: "Expand detail of Blue Harbor Cafe" }));
    await page.getByRole("textbox", { name: "Note" }).fill("Ring twice");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await expect.poll(() => cellTexts("note")).toContain("Ring twice");
    expect(document.querySelectorAll('input[aria-label="Note"]').length).toBe(0);
    await userEvent.click(page.getByRole("button", { name: "Expand detail of Northwind Traders" }));
    await userEvent.click(page.getByRole("button", { name: "Expand detail of Alpine Outfitters" }));
    await expect.poll(() => document.querySelectorAll('input[aria-label="Note"]').length).toBe(1);
    await expect.element(page.getByRole("textbox", { name: "Note" })).toHaveValue("Two boxes");
  });

  it("gate-timeout: the pending line shows while the fast server answers, then the editor opens", async () => {
    await render(<GateTimeoutDemo />);
    const pending = watchDom(pendingShows);
    try {
      await userEvent.dblClick(await firstCell("title", "first-title"));
      await expect.poll(pending.seen).toBe(true);
    } finally {
      pending.stop();
    }
    await expect.poll(() => document.querySelector('[role="grid"] input')).not.toBeNull();
  });

  it("gate-timeout: the slow server runs past the timeout, so the editor stays closed and onGateAborted logs it", async () => {
    await render(<GateTimeoutDemo />);
    await userEvent.click(page.getByRole("button", { name: "Server 4000 ms" }));
    const pending = watchDom(pendingShows);
    try {
      await userEvent.dblClick(await firstCell("title", "first-title"));
      await expect.poll(pending.seen).toBe(true);
    } finally {
      pending.stop();
    }
    await expect.element(page.getByText('onGateAborted: onBeforeEditStart, "timeout"'), { timeout: 4_000 }).toBeVisible();
    expect(page.getByText("Asking the server for the lock...").query()).toBeNull();
    expect(document.querySelector('[role="grid"] input')).toBeNull();
  });

  it("gate-timeout: Escape cancels the wait, so the editor stays closed and onGateAborted logs it", async () => {
    await render(<GateTimeoutDemo />);
    await userEvent.click(page.getByRole("button", { name: "Server 4000 ms" }));
    const cell = await firstCell("title", "first-title");
    // the gate timeout and the server answer wait on frozen timers, so the real Escape lands inside the wait however slow
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await userEvent.dblClick(cell);
      await expect.poll(pendingShows).toBe(true);
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByText('onGateAborted: onBeforeEditStart, "cancelled"')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
    expect(document.querySelector('[role="grid"] input')).toBeNull();
  });

  it("clipboard-process: a pasted ' $8.75 ' is trimmed, loses its $, and lands as 8.75", async () => {
    await render(<ClipboardProcessDemo />);
    const cell = await firstCell("price", "first-price");
    await userEvent.click(cell);
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", " $8.75 ");
    cell.element().dispatchEvent(clipboardEvent("paste", clipboardData, { composed: true }));
    await expect.poll(() => cellTexts("price")[0]).toBe("8.75");
  });

  it("record-undo: Undo removes the guest that record added", async () => {
    await render(<RecordUndoDemo />);
    await userEvent.click(page.getByRole("button", { name: "Add guest" }));
    await expect.poll(() => cellTexts("name")).toContain("New guest");
    await userEvent.click(page.getByRole("button", { name: "Undo" }));
    await expect.poll(() => cellTexts("name")).toEqual(["Ada Becker", "Kofi Mensah", "Yuki Tanaka"]);
  });

  it("bulk-actions: a checked row shows the bar, and Mark shipped writes its status", async () => {
    await render(<BulkActionsDemo />);
    await page.getByRole("checkbox", { name: /row 1/i }).first().click();
    await expect.element(page.getByText("1 checked")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Mark shipped" }));
    await expect.poll(() => cellTexts("status")[0]).toBe("shipped");
  });

  it("editable-columns: a Total takes an edit, while the read-only Email, a locked row, and the frozen row refuse it", async () => {
    await render(<EditableColumnsDemo />);
    await typeInto(0, "email", "x");
    await typeInto(0, "total", "2000");
    await typeInto(1, "total", "1");
    await typeInto(3, "total", "1");
    await expect.poll(() => cellAt(0, "total")?.textContent).toBe("2000");
    expect(cellAt(0, "email")?.textContent).toBe("ada@northwind.example");
    expect(cellAt(1, "total")?.textContent).toBe("345.5");
    expect(cellAt(3, "total")?.textContent).toBe("99.9");
  });

  it("role-lock: a member cannot edit a price, an admin can except on a locked order, and a guest loses the note column", async () => {
    await render(<RoleLockDemo />);
    await typeInto(0, "price", "999");
    await expect.poll(() => cellAt(0, "price")?.textContent).toBe("1280");
    await userEvent.click(page.getByRole("button", { name: "admin" }));
    await typeInto(0, "price", "999");
    await typeInto(1, "price", "1");
    await expect.poll(() => cellAt(0, "price")?.textContent).toBe("999");
    expect(cellAt(1, "price")?.textContent).toBe("345.5");
    expect(document.querySelector('[role="columnheader"][data-column-id="internalNote"]')).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "guest" }));
    await expect.poll(() => document.querySelector('[role="columnheader"][data-column-id="internalNote"]')).toBeNull();
  });

  it("remember-view: a sort, a search, and a hidden column come back after the grid mounts again", async () => {
    const first = await render(<RememberViewDemo />);
    const ageHeader = () => document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="age"]');
    const roleHeader = () => document.querySelector('[role="columnheader"][data-column-id="role"]');
    await userEvent.click(ageHeader()!);
    await expect.poll(() => ageHeader()?.getAttribute("aria-sort")).toBe("ascending");
    await userEvent.click(page.getByRole("button", { name: "Columns" }));
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Role" }));
    await userEvent.keyboard("{Escape}");
    await expect.poll(roleHeader).toBeNull();
    await page.getByRole("textbox", { name: "Search grid" }).fill("an");
    await expect.poll(() => localStorage.getItem("gridcn-remember-view-demo")).toContain('"search":"an"');
    await first.unmount();
    await render(<RememberViewDemo />);
    await expect.poll(() => ageHeader()?.getAttribute("aria-sort")).toBe("ascending");
    await expect.element(page.getByRole("textbox", { name: "Search grid" })).toHaveValue("an");
    expect(roleHeader()).toBeNull();
  });

  it("plugin: a column button paints the band over that column only", async () => {
    await render(<PluginDemo />);
    const band = () => [...document.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find((el) => el.classList.contains("bg-primary/10"));
    await expect.poll(() => cellTexts("age").length).toBeGreaterThan(0);
    expect(band()).toBeUndefined();
    await userEvent.click(page.getByRole("button", { name: "Age", exact: true }));
    await expect.poll(() => band()).toBeDefined();
    const header = document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="age"]')!.getBoundingClientRect();
    const painted = band()!.getBoundingClientRect();
    expect(Math.round(painted.left)).toBe(Math.round(header.left));
    expect(Math.round(painted.width)).toBe(Math.round(header.width));
  });

  it("render-cell: the score draws as a bar, and the editor edits the raw number", async () => {
    await render(<RenderCellDemo />);
    const bar = () => cellAt(0, "score")?.querySelector<HTMLElement>(".bg-primary");
    await expect.poll(() => bar()?.style.width).toBe("92%");
    expect(cellAt(0, "score")?.querySelector(".sr-only")?.textContent).toBe("92");
    cellAt(0, "score")!.dataset["testid"] = "first-score";
    await userEvent.click(page.getByTestId("first-score"));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector<HTMLInputElement>('[role="grid"] input')?.value).toBe("92");
    await userEvent.keyboard("{Escape}");
    await typeInto(0, "score", "50");
    await expect.poll(() => bar()?.style.width).toBe("50%");
  });

  it("tree-checks: checking a closed parent checks its six descendants", async () => {
    await render(<TreeChecksDemo />);
    await page.getByRole("checkbox", { name: /row 1/i }).first().click();
    await expect.element(page.getByText("7 rows checked.", { exact: false })).toBeVisible();
  });
});
