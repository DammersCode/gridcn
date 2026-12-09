import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import "@/app/global.css";
import ImportNewColumnsDemo from "./data-grid-import-new-columns-demo";

describe("import new columns demo", () => {
  it("adds a file column as a new grid column with its values", async () => {
    await render(<ImportNewColumnsDemo />);
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    const csv = "Name,Email,Company\nGrace Hopper,grace@example.com,US Navy";
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File([csv], "contacts.csv", { type: "text/csv" }));
    await userEvent.click(page.getByRole("combobox", { name: 'Map "Company" to grid column', exact: false }));
    await userEvent.click(page.getByRole("option", { name: "Add as new column" }));
    await userEvent.click(page.getByRole("button", { name: "Import", exact: true }));
    const grid = page.getByRole("grid", { name: "Contacts" });
    await expect.element(grid.getByRole("columnheader", { name: "Company" })).toBeInTheDocument();
    await expect.element(grid.getByRole("gridcell", { name: "US Navy" })).toBeInTheDocument();
    await expect.element(grid.getByRole("gridcell", { name: "Grace Hopper" })).toBeInTheDocument();
  });
});
