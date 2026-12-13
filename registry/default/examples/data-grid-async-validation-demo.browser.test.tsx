import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import DataGridAsyncValidationDemo from "./data-grid-async-validation-demo";
import "@/app/global.css";
import { clipboardEvent } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

const skuCells = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="sku"]')];

/** Dispatches a real ClipboardEvent on the grid root, like an OS Ctrl+V. */
function dispatchPaste(text: string): void {
  const dataTransfer = new DataTransfer();
  dataTransfer.setData("text/plain", text);
  document.querySelector<HTMLElement>('[role="grid"]')!.dispatchEvent(clipboardEvent("paste", dataTransfer));
}

describe("async validation demo", () => {
  it("drops the taken SKUs of a paste after the check, commits the free ones, and counts the drops", async () => {
    const errors = vi.spyOn(console, "error");
    await render(<DataGridAsyncValidationDemo />);
    await expect.poll(() => skuCells().length).toBe(6);
    await userEvent.click(skuCells()[0]!);
    dispatchPaste("SKU-001\nSKU-201\nSKU-002");
    expect(skuCells()[1]!.textContent).toBe("SKU-102");
    await expect.poll(() => skuCells()[1]!.textContent, { timeout: 5000 }).toBe("SKU-201");
    expect(skuCells()[0]!.textContent).toBe("SKU-101");
    expect(skuCells()[2]!.textContent).toBe("SKU-103");
    await expect.poll(() => document.body.textContent).toContain("The last paste dropped 2 cells.");
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
