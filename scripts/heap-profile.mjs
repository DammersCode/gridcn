#!/usr/bin/env node
// Opt-in retained-heap profiler for the running dev server's /dev page (npm run perf:heap); not part of CI.
import { chromium } from "playwright";

const BASE_URL = process.env.GRIDCN_DEV_URL ?? "http://localhost:3000/dev";
// Must match app/dev/page.tsx's ROW_OPTIONS exactly (a <select>, no arbitrary value) — workplan
// asked for 10/1k/100k; the dev page's smallest option is 1,000, so that's the floor available.
// 1M included too since the dev page doesn't cap lower (workplan: "skip 1M if the dev page caps lower").
const ROW_COUNTS = process.env.GRIDCN_ROW_COUNTS?.split(",").map(Number) ?? [1_000, 100_000, 1_000_000];
const SCROLL_BURST_TICKS = 60;
const MOUNT_CYCLES = Number(process.env.GRIDCN_MOUNT_CYCLES ?? 5);
// GRIDCN_SESSION_MS > 0 adds a session of that length after the cycles (scroll bursts, sort, search, edit), sampled every minute
const SESSION_MS = Number(process.env.GRIDCN_SESSION_MS ?? 0);
// GRIDCN_WARMUP_CYCLES mount cycles run first and are discarded: the leak delta is measured from after them (JIT code settles)
const WARMUP_CYCLES = Number(process.env.GRIDCN_WARMUP_CYCLES ?? 0);

/** Forces GC (requires --expose-gc-equivalent via CDP; Chromium's HeapProfiler.collectGarbage does this without any launch flag). */
async function collectGarbage(client) {
  await client.send("HeapProfiler.collectGarbage");
}

/** Sums every node's self_size out of a streamed `.heapsnapshot` — avoids a full graph-parser dependency.
 * Chunks are collected into an array and joined once (not `+=`'d) — at 1M rows the serialized
 * snapshot approaches V8's ~1GB string-length ceiling, and repeated `+=` concatenation is O(n^2)
 * on some engines besides being slower; a single join is the cheapest correct way to assemble it. */
async function takeHeapSnapshotBytes(client) {
  const chunks = [];
  const onChunk = (params) => {
    chunks.push(params.chunk);
  };
  client.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await client.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  client.off("HeapProfiler.addHeapSnapshotChunk", onChunk);

  const parsed = JSON.parse(chunks.join(""));
  const meta = parsed.snapshot.meta;
  const nodeFields = meta.node_fields;
  const nodeTypes = meta.node_types[nodeFields.indexOf("type")];
  const selfSizeIdx = nodeFields.indexOf("self_size");
  const typeIdx = nodeFields.indexOf("type");
  const stride = nodeFields.length;
  const nodes = parsed.nodes;

  const detachedIdx = nodeFields.indexOf("detachedness");
  let detachedNodes = 0;
  const nameIdx = nodeFields.indexOf("name");
  const detachedNames = new Map();
  let totalBytes = 0;
  const byType = new Map();
  for (let i = 0; i < nodes.length; i += stride) {
    const size = nodes[i + selfSizeIdx];
    totalBytes += size;
    if (detachedIdx !== -1 && nodes[i + detachedIdx] === 2) {
      detachedNodes++;
      const name = parsed.strings[nodes[i + nameIdx]];
      detachedNames.set(name, (detachedNames.get(name) ?? 0) + 1);
    }
    const typeName = nodeTypes[nodes[i + typeIdx]] ?? String(nodes[i + typeIdx]);
    byType.set(typeName, (byType.get(typeName) ?? 0) + size);
  }
  return { totalBytes, byType, detachedNodes, detachedNames, nodeCount: nodes.length / stride };
}

function fmtMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)}MB`;
}

async function selectRowCount(page, rowCount) {
  await page.selectOption('label:has-text("rows") select', String(rowCount));
  // key={rowCount} on DevGrid forces a clean remount — wait for the grid to reflect the new row count.
  await page.waitForFunction(
    (expected) => {
      const grid = document.querySelector('[role="grid"]');
      return grid && grid.getAttribute("aria-rowcount") === String(expected + 1); // +1: header row
    },
    rowCount,
    { timeout: 30_000 },
  );
}

async function scrollBurst(page, ticks) {
  await page.evaluate(async (n) => {
    const grid = document.querySelector('[role="grid"]');
    if (!grid) return;
    const maxTop = Math.max(1, grid.scrollHeight - grid.clientHeight);
    for (let i = 0; i < n; i++) {
      grid.scrollTop = (i * 733) % maxTop; // 733: irregular stride, avoids resonating with row height
      grid.dispatchEvent(new Event("scroll"));
      await new Promise((r) => setTimeout(r, 8));
    }
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event("scroll"));
  }, ticks);
  // let scrollend/debounce settle (ISSCROLLING_DEBOUNCE_MS=150 in use-row-window.ts) before snapshotting.
  await page.waitForTimeout(400);
}

// One round of what a user does besides scrolling: sort (header click cycles asc, desc, none), search typing and clearing, a cell edit.
let editCounter = 0;
async function sessionActions(page) {
  await page.locator('[role="columnheader"]').first().click();
  const search = page.locator('input[placeholder*="earch" i], input[placeholder*="uchen" i]').first();
  await search.fill("a");
  await page.waitForTimeout(400);
  await search.fill("ab");
  await page.waitForTimeout(400);
  await search.fill("");
  await page.waitForTimeout(400);
  // nth(1) is the Name text column of the first body row; a unique value proves the commit
  const cell = page.locator('[role="row"] [role="gridcell"]').nth(1);
  const value = `edit-${++editCounter}`;
  await cell.dblclick({ timeout: 5000 });
  await page.keyboard.press("Control+A");
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  return ((await cell.textContent()) ?? "").includes(value);
}

function fmtDetached(sample) {
  const top = [...sample.detachedNames].sort((a, b) => b[1] - a[1]).slice(0, 5);
  return top.map(([name, n]) => `${name}x${n}`).join(", ") || "none";
}

async function profileRowCount(browser, rowCount) {
  const page = await browser.newPage();
  const client = await page.context().newCDPSession(page);
  await client.send("HeapProfiler.enable");

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await selectRowCount(page, rowCount);

  await collectGarbage(client);
  const afterMount = await takeHeapSnapshotBytes(client);

  await scrollBurst(page, SCROLL_BURST_TICKS);
  await collectGarbage(client);
  const afterScrollBurst = await takeHeapSnapshotBytes(client);
  let afterWarmup = afterScrollBurst;

  // 5 mount/unmount cycles (leak check): toggle row count away and back, forcing DevGrid's
  // key={rowCount} to unmount/remount the whole grid tree each time.
  const otherRowCount = ROW_COUNTS.find((n) => n !== rowCount) ?? rowCount;
  const cycle = async () => {
    await selectRowCount(page, otherRowCount);
    await selectRowCount(page, rowCount);
  };
  for (let i = 0; i < WARMUP_CYCLES; i++) await cycle();
  if (WARMUP_CYCLES > 0) {
    await collectGarbage(client);
    afterWarmup = await takeHeapSnapshotBytes(client);
  }
  for (let i = 0; i < MOUNT_CYCLES; i++) await cycle();
  await collectGarbage(client);
  const afterMountCycles = await takeHeapSnapshotBytes(client);

  const sessionStart = SESSION_MS > 0 ? await takeHeapSnapshotBytes(client) : null;
  let editsCommitted = 0;
  let editsTried = 0;
  const session = [];
  for (let elapsed = 0; elapsed < SESSION_MS; elapsed += 60_000) {
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      await scrollBurst(page, SCROLL_BURST_TICKS);
      editsTried++;
      if (await sessionActions(page)) editsCommitted++;
    }
    await collectGarbage(client);
    session.push(await takeHeapSnapshotBytes(client));
  }

  await page.close();
  return { rowCount, afterMount, afterScrollBurst, afterWarmup, afterMountCycles, sessionStart, editsCommitted, editsTried, session };
}

async function main() {
  console.log(`gridcn heap profile — target ${BASE_URL} (dev server must already be running)`);
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const rowCount of ROW_COUNTS) {
      console.log(`\n--- ${rowCount.toLocaleString()} rows ---`);
      const result = await profileRowCount(browser, rowCount);
      results.push(result);
      console.log(`  after mount:          ${fmtMB(result.afterMount.totalBytes)} (${result.afterMount.nodeCount.toLocaleString()} nodes)`);
      console.log(`  after scroll burst:   ${fmtMB(result.afterScrollBurst.totalBytes)} (${result.afterScrollBurst.nodeCount.toLocaleString()} nodes)`);
      console.log(`  after ${MOUNT_CYCLES} mount cycles: ${fmtMB(result.afterMountCycles.totalBytes)} (${result.afterMountCycles.nodeCount.toLocaleString()} nodes)`);
      const baseline = result.afterWarmup;
      const leakDeltaBytes = result.afterMountCycles.totalBytes - baseline.totalBytes;
      const leakDeltaPct = (leakDeltaBytes / baseline.totalBytes) * 100;
      console.log(`  detached nodes:       mount ${result.afterMount.detachedNodes}, after cycles ${result.afterMountCycles.detachedNodes}`);
      if (result.sessionStart) console.log(`  session minute 0:     ${fmtMB(result.sessionStart.totalBytes)}, detached ${result.sessionStart.detachedNodes} [${fmtDetached(result.sessionStart)}]`);
      if (result.sessionStart) console.log(`  session edits committed: ${result.editsCommitted} of ${result.editsTried}`);
      if (result.sessionStart && result.editsCommitted < result.editsTried * 0.95) {
        console.error("  FAIL: fewer than 95% of the session edits committed; the session does not exercise editing");
        process.exitCode = 1;
      }
      result.session.forEach((sample, minute) => console.log(`  session minute ${minute + 1}:     ${fmtMB(sample.totalBytes)}, detached ${sample.detachedNodes} [${fmtDetached(sample)}]`));
      console.log(`  mount-cycle delta:    ${leakDeltaBytes >= 0 ? "+" : ""}${fmtMB(leakDeltaBytes)} (${leakDeltaPct.toFixed(1)}%)`);
    }
  } finally {
    await browser.close();
  }

  console.log("\n=== Summary table (retained heap, MB) ===");
  console.log("rows\t\tafter mount\tafter scroll\tafter warm-up\tafter cycles\tcycle delta");
  for (const r of results) {
    const delta = r.afterMountCycles.totalBytes - r.afterWarmup.totalBytes;
    console.log(
      `${r.rowCount.toLocaleString()}\t\t${fmtMB(r.afterMount.totalBytes)}\t${fmtMB(r.afterScrollBurst.totalBytes)}\t${fmtMB(r.afterWarmup.totalBytes)}\t${fmtMB(r.afterMountCycles.totalBytes)}\t${delta >= 0 ? "+" : ""}${fmtMB(delta)}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
