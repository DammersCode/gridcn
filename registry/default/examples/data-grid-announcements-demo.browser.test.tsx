import { page } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import DataGridAnnouncementsDemo from "./data-grid-announcements-demo";
import { gridAttrSelector } from "../blocks/data-grid/data-grid-sdk";
import "@/app/global.css";

describe("data-grid-announcements-demo", () => {
  afterEach(() => document.querySelector("[data-other-region]")?.remove());

  it.each([false, true])("mirrors the live region text of its own grid (another grid on the page: %s)", async (otherGrid) => {
    if (otherGrid) {
      const other = document.body.appendChild(document.createElement("div"));
      other.setAttribute("data-grid-live-region", "");
      other.setAttribute("data-other-region", "");
    }
    await render(<DataGridAnnouncementsDemo />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.element(page.getByText("none yet")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    document.querySelector<HTMLElement>(`[role="row"]${gridAttrSelector("rowIndex")} [role="gridcell"]:not(${gridAttrSelector("markerCell")})`)!.click();
    grid.dispatchEvent(new KeyboardEvent("keydown", { key: " ", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await expect.poll(() => document.querySelector("p span.font-medium")?.textContent, { timeout: 2000 }).toBe("1 row checked");
  });
});
