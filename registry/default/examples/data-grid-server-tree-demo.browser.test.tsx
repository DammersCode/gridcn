import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import DataGridServerTreeDemo from "./data-grid-server-tree-demo";
import "@/app/global.css";

const cellOf = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((cell) => cell.textContent === text);

describe("data-grid-server-tree-demo", () => {
  it("loads the projects, then one list per opened folder, and shows a file as a leaf", async () => {
    await render(<DataGridServerTreeDemo />);
    await expect.poll(() => cellOf("project-8")).toBeDefined();
    expect(cellOf("module-1")).toBeUndefined();
    expect(cellOf("project-1")!.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(cellOf("project-1")!);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => cellOf("module-6")).toBeDefined();
    await expect.element(page.getByText('tree: { parentId: "p0" }')).toBeInTheDocument();

    await userEvent.click(cellOf("module-1")!);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => cellOf("file-000.ts")).toBeDefined();
    await expect.element(page.getByText('tree: { parentId: "p0.0" }')).toBeInTheDocument();
    expect(cellOf("file-000.ts")!.hasAttribute("aria-expanded")).toBe(false);
  });

  it("sends the sort to the server, which orders the top-level rows", async () => {
    await render(<DataGridServerTreeDemo />);
    await expect.poll(() => cellOf("project-8")).toBeDefined();
    const header = page.getByRole("columnheader", { name: "Name" });
    await header.click();
    await header.click();
    await expect.poll(() => document.querySelector('[role="gridcell"]')?.textContent).toBe("project-8");
  });
});
