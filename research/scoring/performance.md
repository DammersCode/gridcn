# Scoring loop, axis PERFORMANCE, round 1

Branch `feat/w6-tree-heights-detail` at `b641817c`, compared with `main` (`8b86500a`, the merge base) in a git worktree.
Machine: one Windows 11 dev box, headless Chromium through vitest browser mode, 100k rows x 9 columns, 600 px viewport.
Every number is the median of 5 runs. Ranges show the minimum and maximum of the 5. Scripts live in `.crew/scratch/perf/` (not committed).

## Method and noise

- "sync" is the time inside the call. "to frame" is the time until the next animation frame.
- "scroll N px" is a synchronous loop of 200 scroll events, as in `test/perf-probe.test-helper.ts`. It measures CPU cost per step, not vsync.
- "rAF" is real frame pacing; a gap above 33 ms is a dropped frame.
- Noise: the first run after a cold start is 1.5x to 2x slower (mount 44 ms against 16 to 20 ms later). Two different test files gave different baselines (scroll 800 px: 24 ms in one file, 13 ms in another). Only compare numbers from the same file and the same run. Every feature number below has a baseline from its own run.
- Unit timings that ran in parallel with another file were discarded. The tree numbers come from a rerun that ran alone.

## A. No-feature path against main

Same test file, run in both trees. HEAD and main alternate.

| Case (100k rows unless noted) | HEAD | main | Verdict |
|---|---|---|---|
| Initial render to first frame, 4 later runs (medians) | 15.9 to 20.5 ms | 15.7 to 29.6 ms | pass; the first cold pair (44 vs 27 ms) did not reproduce |
| Initial render at 10k rows | 18.9 ms | 25.4 ms | pass |
| Scroll 800 px/step | 23.9 ms (23.1 to 24.3) | 24.4 ms (24.2 to 25.1) | pass |
| Scroll 8 px/step | 2.24 ms | 2.29 ms | pass |
| Data write (`updateCells`) to frame | 12.6 ms | 12.7 ms | pass |
| Sort, sync | 69.1 ms (62.9 to 86.7) | 68.0 ms (65.3 to 86.2) | pass |
| Sort to frame | 105.8 ms | 105.6 ms | pass |
| Filter, sync | 6.3 ms | 6.1 ms | pass |
| 10k rows: sort sync / write / filter | 8.8 / 6.0 / 1.6 ms | 8.9 / 6.1 / 1.3 ms | pass |
| `computeViewIndex` 100k, sort text (3 alternating runs) | 205, 214, 208 ms | 209, 214, 218 ms | pass |
| `computeViewIndex` 100k, filter+sort (3 alternating runs) | 22.7, 23.2, 22.2 ms | 22.7, 23.5, 24.1 ms | pass |
| `computeViewIndex` 100k, sort number / filter | 4.7 / 4.1 ms | 4.6 / 4.1 ms | pass |

Result: no measurable regression on the path without the three features. Target used: within 10 percent of main and inside the spread. One first reading (filter+sort 43 ms against 23 ms) came from two test files running in parallel; it vanished when run alone.

## B. Tree data (100k rows, 10k parents, every parent open unless noted)

| Case | Measured | Budget or target | Verdict |
|---|---|---|---|
| Cold build, unsorted, open (`computeViewIndex`, node) | 32 ms | none; flat no-sort 1 ms | info |
| Cold build, sorted (`computeViewIndex`, node) | 401 to 430 ms median; min 213 to 227 ms | repo `tree-store-perf`: at most 1.3 x flat (flat 205 to 212 ms) | FAIL (ratio 1.9 to 2.0 on median) |
| Repo test `tree-store-perf` "builds ... within 1.3 same-run flat builds", 5 invocations x 3 retries | failed in 4 of 5 (tree 398 to 448 ms against budget 330 to 369 ms); passed once with a noisy flat reference | budget = 1.3 x flat | FAIL on this machine |
| Repo test `tree-view-perf` (`buildTreeSiblings` only) | 207 to 382 ms against flat 223 to 381 ms; 5 of 5 pass | 1.3 x flat | pass |
| Collapse all, sync / to frame (browser) | 0.5 / 14.4 ms | frame-bound | pass |
| Expand all, sync / to frame | 1.5 / 17.3 ms; unit reflatten 2.5 to 4.4 ms | repo floor 12 ms | pass |
| Toggle one parent, sync / to frame | 0.6 / 18.1 ms; unit reflatten 3.7 to 4.1 ms | repo floor 8 ms | pass |
| Filter keeps ancestors, no active sort (browser) | 4.5 to 5.2 sync, 16.9 to 22 to frame | at most 3 x flat filter | pass |
| Filter keeps ancestors, sort active (node, 100k) | 375 to 417 ms, for one matching leaf | flat filter+sort is 23 to 43 ms; target at most 3 x = 130 ms | FAIL (9x to 17x) |
| Scroll 800 px/step | 14.4 ms | flat baseline in the same run: 13.4 ms (+7%) | pass |
| Scroll 8 px/step | 1.0 ms | baseline 0.99 ms | pass |
| Sort, sync | 41.5 ms | baseline 40.9 ms | pass |
| Data write, sync | 1.9 ms | baseline 4.7 ms | pass |
| Mount | 32.5 ms | baseline 27.3 ms (min 13.1) | pass, noisy |

Why the sorted filter is slow: `buildTreeSiblings` sorts all n rows even when the filter keeps one (`sort-filter/build-tree-view.ts:52`, an existing `shortcut:` comment that already names this upgrade). Why the cold sorted build is bimodal (213 to 227 ms minimum, about 400 ms median): not found. It is not the tree index (31 ms unsorted), so it is probably GC or a second pass in the sort path. A CPU profile is needed.

## C. Variable row heights (`getRowHeight`, mixed 36/72/108 px, 100k rows)

| Case | Measured | Budget or target | Verdict |
|---|---|---|---|
| Geometry build, cache lookup (node) | 1.7 ms (0.6 to 1.9) | repo: 3 ms floor, plain prefix 0.4 ms | pass |
| Geometry build with 500 open details | 3.1 to 3.5 ms | same 3 ms floor, +500 detail reads | pass (at the floor) |
| `indexAt` x1000, variable (binary search) | 0.10 ms; uniform 0.072 ms | repo: 1 ms floor | pass |
| `offsetOf` x1000 / `ariaIndexOf` x1000 | 0.042 / 0.055 ms | none | pass |
| Memory, geometry arrays | 8 B/row prefix; +20 B/row with details; heights cache 8 B/row | none; 1M rows = 16 MB | pass |
| Scroll 800 px/step | 7.3 ms | baseline 13.4 ms; half the rows are mounted (average row is 72 px) | pass |
| Scroll 8 px/step | 0.62 ms | baseline 0.99 ms | pass |
| `refreshRowHeights`, sync / to frame | 0.9 / 2.5 ms | target at most 16 ms | pass |
| Data write (1 row), sync / to frame | 4.9 / 10.4 ms | baseline 4.7 / 7.6 ms | pass |
| Sort, sync | 38.8 ms | baseline 40.9 ms | pass |
| Filter, sync / clear filter, sync | 8.9 / 39.1 ms | baseline 8.1 / 38.7 ms | pass |
| Mount | 25.0 ms | baseline 27.3 ms | pass |
| Repo test `variable-heights-perf` (swap FPS at least 0.9 x uniform) | not rerun; the same numbers show 1.8x the uniform speed | repo | pass |

Browser heap per row was not measured: `performance.memory` returned 0 in headless Chromium. The memory row is typed-array bytes from `process.memoryUsage().arrayBuffers`.

## D. Master-detail (`renderDetail`, 120 px detail, 100k rows)

| Case | Measured | Budget or target | Verdict |
|---|---|---|---|
| Open 1 detail, sync / to frame | 5.4 to 6.0 / 15.1 to 17.2 ms | at most 100 ms | pass |
| Open 50 details | 1.7 / 16.4 to 17.0 ms | at most 100 ms | pass |
| Open 500 details | 2.6 to 3.6 / 12.6 to 20.1 ms | at most 100 ms | pass |
| Scroll 800 px/step, none open | 15.2 and 20.8 ms (two runs); 29.2 ms in the interleaved run against baseline 25.5 ms | at most 1.15 x baseline | WARN: +15%, cannot separate from noise |
| Scroll with 500 plain details open, sync loop | 17.0 ms (second run) | baseline in the same run 13.4 ms | pass |
| Scroll with 500 plain details open, rAF 240 px/step | 0 of 150 frames over 33 ms; gaps 16.7 ms | baseline: 29 of 150 over 33 ms | pass |
| Write / filter with 500 open | 0.8 sync / 8.5 ms | baseline 4.7 / 8.1 ms | pass |
| Sort with 500 open, sync | 40.6 to 52 ms | baseline 40.9 ms | pass (+0 to 27%) |
| Overlay split, `splitRectAtDetails` 500 open, rect of 30 / 1,000 / 100,000 rows | 0.002 / 0.03 / 0.17 ms | at most 1 ms | pass |
| Overlay `rowTracksOf`, same rects | 0.005 / 0.026 / 0.13 ms | at most 1 ms | pass |
| Nested grid: open 1, sync / to frame | 5.6 to 9.7 / 22 to 37 ms | at most 100 ms | pass |
| Nested grid: open 50, to frame | 31 to 62 ms; close 50: 14 to 37 ms | at most 100 ms | pass |
| Nested grid: scroll with 50 open, rAF 240 px/step | 98 of 150 frames over 33 ms; median gap 33.3 ms | baseline 29 of 150; target at most 1.2 x baseline | FAIL (3.4x) |
| Nested grid: scroll with 50 open, rAF 600 px/step | 138 of 150 frames over 33 ms | same | FAIL |
| Nested grid: scroll 800 px/step, sync loop | 42.4 ms | baseline 25.5 ms | FAIL (+66%) |
| Synchronous scroll loop with 500 or 50 plain details open at 800 px/step | React "Maximum update depth exceeded" thrown (3 per run); 0 errors at 100 px/step and with rAF pacing | no uncaught errors | WARN, see fix 4 |

## Overall score: 6.0 / 10

Rule: start at 10. Subtract 1.5 for each repo budget that fails here, 1.0 for each other case that misses its target by more than 25 percent and 5 ms, 0.5 for each warning. Add nothing.

| Item | Penalty |
|---|---|
| `tree-store-perf` build budget fails in 4 of 5 runs | -1.5 |
| Sorted tree filter 9x to 17x slower than flat filter+sort | -1.0 |
| Nested grid detail drops 3.4x more frames while scrolling | -1.0 |
| Synchronous-scroll update-depth error with details open | -0.5 |
| Detail scroll at +15% with no detail open, within noise | 0 (noted) |
| Total | -4.0 |

The no-feature path, geometry, binary search, expand and toggle, and overlay splitting all pass. One caveat on the 6.0: it counts the measured gaps, not whether users hit them. A nested grid in every detail is the documented demo, so the nested-scroll fail is a real use case.

## Ranked fixes

1. `registry/default/blocks/data-grid/sort-filter/build-tree-view.ts:52` - sort only the kept rows when a filter is active. Expected: filter plus sort at 100k falls from about 380 ms to about 40 to 60 ms (flat filter+sort is 23 to 43 ms). This is the upgrade the file's own `shortcut:` comment names.
2. `registry/default/blocks/data-grid/rows/detail-row.tsx:45` (the memoized detail content) and `virtualization/use-row-window.ts` - keep a detail row mounted until it is some rows outside the window (or hold a small cache of mounted detail contents) so a nested `DataGrid` does not mount and unmount while scrolling. Expected: dropped frames with 50 nested details open go from 98 of 150 toward the 29 of 150 baseline. Profile one nested mount first (about 20 to 35 ms, from the open-1 to-frame time).
3. `registry/default/blocks/data-grid/store/tree-view-dispatch.ts:62` (`computeTreeView`) - find why the sorted cold build is bimodal (213 to 227 ms minimum, about 400 ms median) with `node --cpu-prof` on `.crew/scratch/perf/tree.unit.test.ts`. Expected: the repo budget `tree-store-perf` passes again (ratio 1.9x to 1.1x if the extra pass is removed). The cause is not established.
4. `registry/default/blocks/data-grid/virtualization/use-scroll-snapshot.ts:202` - `flushSync` in `drainPendingFlushes` throws "Maximum update depth exceeded" when 50 or more scroll events arrive in one task with open details. It does not happen with real frame pacing, so the risk is low; a test that scrolls in a tight loop with details open will hit it. Expected: no uncaught errors; fall back to a non-sync flush after a depth counter.
5. `registry/default/blocks/data-grid/store/row-heights.ts:106` (`view.some`) and `:64` (`readTouched`) - each toggle or write scans all n rows (about 5 ms sync per open at 100k, about 50 ms at 1M). Expected: toggle and write cost independent of n, 5 ms to under 1 ms. Low priority at 100k.
6. Test hygiene: the budget in `registry/default/blocks/data-grid/store/tree-store-perf.test.ts` (k 1.3) is tighter than this machine achieves. After fix 1 or 3, re-measure; if the sort pass stays, raise k to 2.2 with a note instead of relying on `retry: 2`.

## Not covered

- A real production page load, memory in a real browser, and Firefox or Safari timings.
- Server-side tree (`server-tree-view`), grouped trees, and detail rows under pinned columns.
- The repo's other perf tests (`commit-perf`, `view-index-perf`, `delete-perf`) were not rerun on both trees; the browser and `computeViewIndex` comparisons stand in for them.

The scratch worktree of main is registered at `.crew/scratch/main-perf`. Remove it with `git worktree remove --force .crew/scratch/main-perf` when done.
