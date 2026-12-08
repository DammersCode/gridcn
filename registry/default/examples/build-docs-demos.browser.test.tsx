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
import "@/app/global.css";

const DEMOS = [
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

describe("build docs demos", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errors = vi.spyOn(console, "error");
  });
  afterEach(() => {
    errors.mockRestore();
    localStorage.removeItem("gridcn-remember-view-demo");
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
    const cell = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="notes"]');
      if (!found) throw new Error("no notes cell");
      return found;
    });
    cell.dataset["testid"] = "first-notes";
    await userEvent.click(page.getByTestId("first-notes"));
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("region", { name: "Order notes" })).toBeVisible();
    expect(document.querySelector('[role="grid"] input, [role="grid"] textarea')).toBeNull();
  });
});
