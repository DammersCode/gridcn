# Test reliability (branch feat/w6-tree-heights-detail, diff main...HEAD)

Score: **4 / 10** (rule: 10 - 2 per flaky test - 1 per fixed sleep - 1 per timing assertion without a calibrated budget = 10 - 2 - 4 - 0).

## Measured

Scope: 50 new `*.test.ts(x)` files, 32 unit and 18 browser. Raw runs are in `.crew/scratch/flake/` (p*.json, c*.json, b_*.json, agg.js, bagg.js).

| Lane | Runs | Tests per run | Failures |
|---|---|---|---|
| Unit, `CI=true`, plain, all 32 new files in one run | 20 | 447 | 0 of 8940 test runs |
| Unit, `CI=true`, `--coverage`, same files | 20 | 447 | 6 of 20 runs failed one test |
| Browser, each of 18 new files alone | 5 each (90 runs) | 1 or more | 0 |

The perf files (row-geometry-perf, row-heights, tree-view-perf, tree-store-perf, tree-lists-perf, server-tree-view-perf) ran inside the 20 plain and 20 coverage runs. There is no pivot perf file among the new files.

### Flake rate per test

- `store/row-heights.test.ts` "row geometry at 100k rows rebuilds the prefix for a new view within the geometry budget and reads no height": plain 0/20, coverage 6/20 (30%). Assertion text: `AssertionError: expected 7.1308 to be less than 6`. The budget is `budget({floor 3, cap 30, k 4, reference plainPrefixMs})`. On CI the floor is 3 x 2 = 6 ms, and `plainPrefixMs` is so small that `k x reference` is below the floor. Coverage instrumentation slows only the code under test, not the plain reference loop, so the reference does not track the slowdown.
- Every other test: 0 failures in 20 plain runs. Under coverage, all other perf tests also passed 20/20.
- Browser: all 18 files pass 5/5, including `variable-heights-perf.browser.test.tsx` (FPS ratio test, 1 test).

## Findings

1. **Flaky under coverage (1 test):** `store/row-heights.test.ts:211-225`. The budget floor is too tight when the reference is near zero. See fix 1.
2. **Fixed sleeps (4):** all in `test/event-ownership.browser.test.tsx`.
   - `:128` and `:146`, `setTimeout(r, 0)`, flush one macrotask after a dispatched `cut`/event. Zero delay, but still a tick that assumes the handler has run.
   - `:160` and `:267`, `setTimeout(r, 100)`, wait 100 ms after `rightClick` to assert that no context menu opened and the host's active cell did not change. This is a negative assertion, so a slow machine can pass it before a late handler fires. Passed 5/5 here.
   - Not counted: `use-data-grid-server-rows.tree-consistency.test.tsx:11` `frame()` waits on `requestAnimationFrame`, not a duration.
3. **Timing assertions without a calibrated budget (0 strict, 2 weak):**
   - All `performance.now` assertions go through `budget()` with a same-run reference, which is the calibrated pattern. Pixel tolerances (`toBeLessThan(0.02)`, `<= box + 1`) are geometry, not timing.
   - Weak: `sort-filter/tree-view-perf.test.ts:54-63` ("toggles one parent", "expands all"). `flatMs` (`:27`) is measured once at describe-collection time, not paired with the test run. On a hybrid CPU the collection and the test can land on different cores, which is the P/E core effect. The two tests before them use `pairedMedian` and are fine.
   - Weak: `test/variable-heights-perf.browser.test.tsx:39-41`. The FPS check mixes a fixed `ratio >= 0.06` with `swap >= uniform.swap * 0.9`. The second is same-run relative. The first is an absolute constant. It has a 240 s timeout and passed 5/5.
   - `store/tree-store-perf.test.ts:36-46` has the same shape as `tree-view-perf`: `flatMs` is computed outside the test body, so the same weak point applies.
4. **Order and shared module state:**
   - `sort-filter/tree-view-perf.test.ts:14-27` and `store/tree-store-perf.test.ts` build `rows`, `tree`, `siblings` and `flatMs` at module or describe level. The tests share them. Source caches keyed by array identity (`store/tree-view-dispatch.ts:41,52,54` use WeakMaps on `viewIndex` and `data`) make the first test cold and later tests warm. Reordering or `.only` changes the measured work. All passed in file order across 20 runs. No `sequence.shuffle` run was done.
   - `data-grid-presence/test/presence-detail-rows.browser.test.tsx:13` and `data-grid-server/tree-count.test.ts:17` hold module-level mutable state (`setHighlights`, `stamp`). Fine inside one file, but not reset between tests.
5. **Machine-dependent (P/E core):** every budget-based test depends on core placement. `bestMs` (min of runs) and `pairedMedian` reduce this. The tests with an unpaired reference (finding 3) and the near-zero reference test (finding 1) are the exposed ones. All other perf tests held under 20 runs with 16 logical cores, running in parallel with the other 31 files.
6. **Implementation-detail assertions:** about 60 hits for `toHaveBeenCalledTimes`, `tracker.count(...)` and `mock.calls`. Most are deliberate render-count contracts (`detail-render-count.browser.test.tsx:65-103`, `tree-render-count.browser.test.tsx:45` asserts `DataGridTreeLead <= 2` by component name). These break on a component rename or a legitimate extra render, not on a behavior change. Treat as brittle, not flaky.
7. **Unseeded randomness and time:** none found (`Math.random`, `Date.now`, `new Date(` all absent from the new tests). No `.only`, `.skip`, or `.concurrent`.

## Fix list

| # | Where | Change | Effort | Risk |
|---|---|---|---|---|
| 1 | `store/row-heights.test.ts:224` | Raise `floor` to about 8 ms, or measure the reference through the same instrumented path (time a `vi.fn` plain prefix inside the test, not a bare loop). Re-run with `--coverage` 20 times. | S | Low. A looser floor could hide a 2x regression on a fast machine. The same-run `k` term still guards that. |
| 2 | `test/event-ownership.browser.test.tsx:160,267` | Replace the 100 ms sleep with a positive signal, such as `expect.poll` on a state flag or `await userEvent` for a follow-up action. Keep a short settle only if no event exists to wait on. | S | Low |
| 3 | `test/event-ownership.browser.test.tsx:128,146` | Use `await vi.waitFor` or `expect.poll` on the asserted state instead of a 0 ms tick. | S | Low |
| 4 | `sort-filter/tree-view-perf.test.ts:54-63`, `store/tree-store-perf.test.ts:36-46` | Measure the flat reference inside each test (or use `pairedMedian`) instead of at collection time. | S | Low |
| 5 | `test/variable-heights-perf.browser.test.tsx:39` | Replace the absolute `ratio >= 0.06` with a same-run reference, or document the calibration. | S | Low. Changes pass threshold. |
| 6 | the perf files above | Run once with `--sequence.shuffle` to prove they do not depend on order or warm WeakMap caches. | S | None |
| 7 | `*render-count.browser.test.tsx` | Keep as contracts but assert through the public `renderDetail` / row callbacks where possible, not component display names. | M | Medium. Loses coverage of internal re-render regressions. |

## Notes

- If the 2 zero-delay ticks (`:128`, `:146`) are not counted as sleeps, the score is 6.
- The browser lock directory `R:/repos/danny/.review-browser-lock` was taken with `mkdir` before the runs. It no longer existed when I tried to remove it at the end, so another process removed it first. Browser runs were not overlapped with the unit runs.
- Not measured: browser files under load or with coverage, and unit runs file by file (the 32 files ran together, which is a harsher load).
