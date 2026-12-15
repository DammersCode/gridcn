import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { frame, frames } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import DataGridStreamRateDemo from "./data-grid-stream-rate-demo";
import "@/app/global.css";

const stat = (name: string) => document.querySelector(`[data-stat="${name}"]`)?.textContent ?? "";
const gridText = () => document.querySelector("[role='grid']")?.textContent ?? "";

describe("data-grid-stream-rate-demo", () => {
  it("applies buffered updates in at most one grid call per frame", { timeout: 30_000, retry: 0 }, async () => {
    await render(<DataGridStreamRateDemo />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await page.getByRole("combobox", { name: "Updates per second" }).click();
    await page.getByRole("option", { name: "1,000 per second" }).click();
    const before = gridText();

    // each 20 ms tick buffers 20 patches at 1,000/s and 2 at 100/s, and a call takes at least one tick
    await expect.poll(() => Number(stat("applied")) / Number(stat("calls")), { timeout: 8000 }).toBeGreaterThanOrEqual(10);
    // a 100/s window reports about 100 applied, a 1,000/s window about 900
    await expect.poll(() => Number(stat("applied")), { timeout: 8000 }).toBeGreaterThan(400);

    const calls = Number(stat("calls"));
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(Number(stat("fps")));
    await expect.poll(gridText, { timeout: 8000 }).not.toBe(before);
  });

  it("stops applying updates while paused", { timeout: 30_000 }, async () => {
    await render(<DataGridStreamRateDemo />);
    await expect.poll(() => stat("calls"), { timeout: 8000 }).not.toBe("—");
    await page.getByRole("button", { name: "Pause" }).click();
    await expect.element(page.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    await frame();
    const frozen = gridText();
    await frames(2);
    expect(gridText()).toBe(frozen);
  });
});
