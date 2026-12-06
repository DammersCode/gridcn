// @vitest-environment node
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A production server's /benchmark, for example BENCHMARK_URL=http://localhost:3000/benchmark.
const url = process.env["BENCHMARK_URL"];

type Watch = { bursts: number[][]; what: string[] };
declare global {
  interface Window {
    benchmarkWatch?: Watch;
  }
}

/** Records the times of DOM changes in the page outside the grid stage; changes of a grid that has gone are not counted. */
function watchOutsideStage() {
  const main = document.querySelector("main");
  const stage = main?.querySelector("[data-benchmark-stage]");
  if (!main || !stage) throw new Error("no stage");
  const watch: Watch = { bursts: [], what: [] };
  window.benchmarkWatch = watch;
  new MutationObserver((records) => {
    const outside = records.filter((record) => record.target.isConnected && !stage.contains(record.target));
    if (outside.length === 0) return;
    const now = performance.now();
    const last = watch.bursts.at(-1);
    if (last && now - (last.at(-1) ?? 0) < 100) last.push(now);
    else {
      watch.bursts.push([now]);
      const first = outside[0]?.target;
      watch.what.push(first instanceof Element ? `${first.tagName}.${first.className}`.slice(0, 80) : String(first?.nodeName));
    }
  }).observe(main, { subtree: true, childList: true, attributes: true, characterData: true });
}

async function pickOnly(page: Page, kind: string) {
  for (const box of await page.getByRole("group", { name: "Table kinds" }).getByRole("checkbox").all()) {
    const label = (await box.locator("xpath=..").textContent()) ?? "";
    const checked = (await box.getAttribute("aria-checked")) === "true";
    if (label.startsWith(kind) !== checked) await box.click();
  }
}

describe.skipIf(!url)("benchmark page", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser.close();
  });

  it("runs the picked steps, keeps the page quiet, and fills the results table", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(url as string);
    await pickOnly(page, "Pinned rows");
    // The banner measures the display refresh rate once after load.
    await page.getByText(/Hz display/).waitFor();
    await page.evaluate(watchOutsideStage);
    await page.getByRole("button", { name: "Run benchmark" }).click();
    await expect.poll(() => page.getByText("Benchmark finished").count(), { timeout: 120_000 }).toBe(1);

    const what = await page.evaluate(() => window.benchmarkWatch?.what ?? []);
    // One burst when the run starts (Stop replaces Run), one when the results land.
    expect(what.length, what.join(" | ")).toBeLessThanOrEqual(2);

    await page.getByRole("button", { name: "Details" }).click();
    const rows = page.locator("#benchmark-results tbody tr");
    await expect.poll(() => rows.count()).toBe(5);
    const fps = await page.locator("#benchmark-results tbody tr td:nth-child(4)").allTextContents();
    expect(fps.filter((text) => Number(text) > 0)).toHaveLength(4);

    const first = await rows.nth(1).textContent();
    const second = await rows.nth(2).textContent();
    await page.getByRole("button", { name: /^Rerun Pinned: Fast fling/ }).click();
    await expect.poll(() => page.getByRole("button", { name: "Run benchmark" }).count(), { timeout: 60_000 }).toBe(1);
    expect(await rows.nth(1).textContent()).toBe(first);
    expect(await rows.nth(2).textContent()).not.toBe(second);
    await page.close();
  }, 240_000);

  it("stops a run from the toast", async () => {
    const page = await browser.newPage();
    await page.goto(url as string);
    await page.getByRole("button", { name: "Run benchmark" }).click();
    await page.getByRole("button", { name: "Stop" }).last().click();
    await expect.poll(() => page.getByText(/^Benchmark stopped/).count(), { timeout: 10_000 }).toBe(1);
    await page.close();
  }, 60_000);
});
