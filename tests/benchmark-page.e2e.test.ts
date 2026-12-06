// @vitest-environment node
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A production server's /benchmark, for example BENCHMARK_URL=http://localhost:3000/benchmark.
const url = process.env["BENCHMARK_URL"];

type Watch = { page: number; toast: number; what: string[] };
declare global {
  interface Window {
    benchmarkWatch?: Watch;
  }
}

/** Counts DOM change batches outside the grid stage: in the page, and in the toaster. Changes of a grid that has gone, or of the grid's live region portal, are not counted. */
function watchOutsideStage() {
  const stage = document.querySelector("[data-benchmark-stage]");
  if (!stage) throw new Error("no stage");
  const watch: Watch = { page: 0, toast: 0, what: [] };
  window.benchmarkWatch = watch;
  new MutationObserver((records) => {
    const gridPortal = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest("[data-grid-live-region]") != null;
    const ofGrid = (record: MutationRecord) =>
      stage.contains(record.target) || gridPortal(record.target) || (record.type === "childList" && [...record.addedNodes, ...record.removedNodes].every(gridPortal));
    const outside = records.filter((record) => record.target.isConnected && !ofGrid(record));
    const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);
    const inToaster = outside.filter((record) => elementOf(record.target)?.closest("section[aria-live]"));
    if (inToaster.length > 0) watch.toast++;
    const inPage = outside.filter((record) => !inToaster.includes(record));
    if (inPage.length === 0) return;
    watch.page++;
    const first = inPage[0]?.target;
    const element = first ? elementOf(first) : null;
    watch.what.push(element ? `${element.tagName}.${element.className}`.slice(0, 60) : String(first?.nodeName));
  }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
}

async function pickOnly(page: Page, kind: string) {
  for (const box of await page.getByRole("group", { name: "Step groups" }).getByRole("checkbox").all()) {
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
    const started = Date.now();
    await page.getByRole("button", { name: "Run benchmark" }).click();
    // The settings hide during the run; Stop and Copy markdown stay.
    await expect.poll(() => page.getByRole("group", { name: "Step groups" }).isVisible()).toBe(false);
    expect(await page.getByRole("button", { name: "Copy markdown" }).isVisible()).toBe(true);
    await expect.poll(() => page.getByText(/· Now: \d+ fps, [\d.]+ ms slowest frame/).count(), { timeout: 30_000 }).toBe(1);
    await expect.poll(() => page.getByText("Benchmark finished").count(), { timeout: 240_000 }).toBe(1);
    const seconds = (Date.now() - started) / 1000;

    const watch = await page.evaluate(() => window.benchmarkWatch);
    // One change batch when the run starts (Stop replaces Run), one when the results land; none per frame.
    expect(watch?.page, watch?.what.join(" | ")).toBeLessThanOrEqual(2);
    // The toast updates every 500 ms and at each step and pass end, far below one batch per frame.
    expect(watch?.toast).toBeLessThan(seconds * 4 + 20);
    expect(await page.locator("section[aria-live]").count()).toBe(1);

    expect(await page.getByRole("button", { name: "Details" }).count()).toBe(0);
    expect(await page.locator("section[aria-live]").getByRole("button", { name: "Stop" }).count()).toBe(0);
    // The page scrolls to the results table by itself.
    const inView = () =>
      page.evaluate(() => {
        const box = document.getElementById("benchmark-results")?.getBoundingClientRect();
        // A short table near the page end stops short of the top; it must still be fully in view.
        return window.scrollY > 0 && box !== undefined && box.top >= 0 && (box.top < 100 || box.bottom <= window.innerHeight);
      });
    await expect.poll(inView).toBe(true);
    expect(await page.getByRole("group", { name: "Step groups" }).isVisible()).toBe(true);
    const rows = page.locator("#benchmark-results tbody tr");
    await expect.poll(() => rows.count()).toBe(6);
    const fps = await page.locator("#benchmark-results tbody tr td:nth-child(3)").allTextContents();
    expect(fps.filter((text) => Number(text) > 0)).toHaveLength(5);

    const first = await rows.nth(1).textContent();
    const second = await rows.nth(2).textContent();
    await page.getByRole("button", { name: /^Rerun Pinned: Fast fling at 10,000 rows/ }).click();
    await expect.poll(() => page.getByRole("button", { name: "Run benchmark" }).count(), { timeout: 60_000 }).toBe(1);
    expect(await rows.nth(1).textContent()).toBe(first);
    expect(await rows.nth(2).textContent()).not.toBe(second);
    await page.close();
  }, 240_000);

  it("runs the key and typing steps headless, also when Copy markdown is clicked during typing", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(url as string);
    await pickOnly(page, "Keys and typing");
    await page.getByText(/Hz display/).waitFor();
    await page.getByRole("button", { name: "Run benchmark" }).click();
    await page.getByText(/^Type into cells ·/).waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: /^(Copy markdown|Copied|Copy failed)$/ }).click();
    await expect.poll(() => page.getByText("Benchmark finished").count(), { timeout: 240_000 }).toBe(1);
    const rows = page.locator("#benchmark-results tbody tr");
    // The group header, three phase rows of the held keys, typing, and click to edit.
    await expect.poll(() => rows.count()).toBe(6);
    expect(await page.locator("#benchmark-results tbody").textContent()).not.toMatch(/error/);
    await page.close();
  }, 300_000);

  it("stops a run from the toast", async () => {
    const page = await browser.newPage();
    await page.goto(url as string);
    await page.getByRole("button", { name: "Run benchmark" }).click();
    await page.getByRole("button", { name: "Stop" }).last().click();
    await expect.poll(() => page.getByText(/^Benchmark stopped/).count(), { timeout: 10_000 }).toBe(1);
    await page.close();
  }, 60_000);

  it("stops a run from the Stop button at the top of the page", async () => {
    const page = await browser.newPage();
    await page.goto(url as string);
    await page.getByRole("button", { name: "Run benchmark" }).click();
    await page.locator("main").getByRole("button", { name: "Stop" }).click();
    await expect.poll(() => page.getByText(/^Benchmark stopped/).count(), { timeout: 10_000 }).toBe(1);
    await expect.poll(() => page.getByRole("button", { name: "Run benchmark" }).count()).toBe(1);
    await page.close();
  }, 60_000);
});
