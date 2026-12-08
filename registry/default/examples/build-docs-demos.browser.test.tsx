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
import "@/app/global.css";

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
    await userEvent.dblClick(await firstCell("title", "first-title"));
    await expect.element(page.getByText("Asking the server for the lock...")).toBeVisible();
    await expect.poll(() => document.querySelector('[role="grid"] input')).not.toBeNull();
  });

  it("gate-timeout: the slow server runs past the timeout, so the editor stays closed and onGateAborted logs it", async () => {
    await render(<GateTimeoutDemo />);
    await userEvent.click(page.getByRole("button", { name: "Server 4000 ms" }));
    await userEvent.dblClick(await firstCell("title", "first-title"));
    await expect.element(page.getByText("Asking the server for the lock...")).toBeVisible();
    await expect.element(page.getByText('onGateAborted: onBeforeEditStart, "timeout"'), { timeout: 4_000 }).toBeVisible();
    expect(page.getByText("Asking the server for the lock...").query()).toBeNull();
    expect(document.querySelector('[role="grid"] input')).toBeNull();
  });

  it("gate-timeout: Escape cancels the wait, so the editor stays closed and onGateAborted logs it", async () => {
    await render(<GateTimeoutDemo />);
    await userEvent.click(page.getByRole("button", { name: "Server 4000 ms" }));
    await userEvent.dblClick(await firstCell("title", "first-title"));
    await expect.element(page.getByText("Asking the server for the lock...")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText('onGateAborted: onBeforeEditStart, "cancelled"')).toBeVisible();
    expect(document.querySelector('[role="grid"] input')).toBeNull();
  });

  it("clipboard-process: a pasted ' $8.75 ' is trimmed, loses its $, and lands as 8.75", async () => {
    await render(<ClipboardProcessDemo />);
    const cell = await firstCell("price", "first-price");
    await userEvent.click(cell);
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", " $8.75 ");
    cell.element().dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, composed: true, clipboardData }));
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

  it("tree-checks: checking a closed parent checks its six descendants", async () => {
    await render(<TreeChecksDemo />);
    await page.getByRole("checkbox", { name: /row 1/i }).first().click();
    await expect.element(page.getByText("7 rows checked.", { exact: false })).toBeVisible();
  });
});
