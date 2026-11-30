import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import DataGridDetailPanelDemo from "./data-grid-detail-panel-demo";
import { generateDemoRows } from "./demo-data";
import "@/app/global.css";

describe("data-grid-detail-panel-demo", () => {
  it("shows the edited value of the active row", async () => {
    const first = generateDemoRows(30)[0]!;
    await render(<DataGridDetailPanelDemo />);
    await userEvent.click(page.getByRole("gridcell", { name: first.name, exact: true }).first());
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Control>}a{/Control}Zed{Enter}");
    await expect.element(page.getByRole("gridcell", { name: "Zed", exact: true })).toBeInTheDocument();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(page.getByRole("heading", { level: 3 })).toHaveTextContent("Zed");
  });
});
