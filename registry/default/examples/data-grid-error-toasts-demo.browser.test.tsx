import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import DataGridErrorToastsDemo from "./data-grid-error-toasts-demo";
import "@/app/global.css";
import { untilStable } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";

const toastText = () => document.querySelector("[data-sonner-toast]")?.textContent ?? "";

describe("data-grid-error-toasts-demo", () => {
  it("shows a toast with Retry for a failed load, and a toast for a refused save", async () => {
    await render(<DataGridErrorToastsDemo />);
    await expect.element(page.getByText("Task 2", { exact: true })).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Fail next load" }));
    await expect.poll(toastText, { timeout: 3000 }).toContain("Could not load rows.");
    await expect.element(page.getByText("Could not load rows.").first()).toBeInTheDocument();
    const retry = document.querySelector<HTMLButtonElement>("[data-sonner-toast] button[data-button]")!;
    expect(retry.textContent).toBe("Retry");
    // sonner moves a hovered toast list; in Firefox the press lands before that move ends and hits the page
    await userEvent.hover(retry);
    await untilStable(() => retry.getBoundingClientRect().top);
    await userEvent.click(retry);
    await expect.poll(() => document.querySelector('[role="grid"]')?.textContent?.includes("Could not load rows."), { timeout: 3000 }).toBe(false);
    await expect.element(page.getByText("Task 2", { exact: true })).toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Refuse saves: off" }));
    await userEvent.dblClick(page.getByText("Task 2", { exact: true }));
    await userEvent.keyboard("{Control>}a{/Control}Renamed{Enter}");
    await expect.poll(toastText, { timeout: 3000 }).toContain("1 row not saved");
    await expect.element(page.getByText("Task 2", { exact: true })).toBeInTheDocument();
    expect(document.querySelector('[role="grid"]')?.textContent).not.toContain("Renamed");
  });
});
