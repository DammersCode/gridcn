import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import VetoKeysDemo from "@/registry/default/examples/data-grid-veto-keys-demo";
import "@/app/global.css";

const DEMOS = [
  ["veto-keys", <VetoKeysDemo key="veto-keys" />],
] as const;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("build docs demos", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errors = vi.spyOn(console, "error");
  });
  afterEach(() => errors.mockRestore());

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
