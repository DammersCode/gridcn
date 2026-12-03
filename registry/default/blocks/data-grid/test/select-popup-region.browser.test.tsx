import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import "@/app/global.css";

describe("a Select list outside the grid", () => {
  it("passes axe with the region rule on and carries the name of its trigger", async () => {
    await render(
      <main>
        <Select defaultValue="asc">
          <SelectTrigger aria-label="Direction">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="asc">Ascending</SelectItem>
            <SelectItem value="desc">Descending</SelectItem>
          </SelectContent>
        </Select>
      </main>,
    );
    await userEvent.click(page.getByRole("combobox", { name: "Direction" }));
    await expect.element(page.getByRole("option", { name: "Descending" })).toBeVisible();
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}:${v.nodes.length}`)).toEqual([]);
    expect(document.querySelector('[data-slot="select-content"]')?.closest('[role="dialog"]')?.getAttribute("aria-label")).toBe("Direction");
  });
});
