# Scoring loop for a new feature

Run this loop once, after a feature is built and merged, before it ships. Each axis gets a score from 0 to 10 and a ranked fix list. Fix the list, then score again. Stop when a round gains nothing.

## Axes

| Axis | What it measures | How it scores | Report |
|---|---|---|---|
| Performance | Frame cost, build cost, and the path without the feature | Measured numbers (median of 5 runs) against the repo budget. Score = share of cases within budget, minus a penalty for any regression on the no-feature path | `performance.md` |
| Prior art | Lessons from MIT and Apache-2.0 grids and libraries | Score = 10 x (matches + 0.5 x partials) / high-value lessons. A lesson is high-value when two or more sources agree or one documents a failure class | `prior-art.md` |
| Type safety | Types of the new public API | Counts of `any`, `as`, `!`, `@ts-*` per 1,000 lines against the baseline, plus type probes (inference and `@ts-expect-error` misuse cases) on TS 7 and TS 5, plus the export surface | `type-safety.md` |
| API, docs, demos | What a new user hits | A new user builds three small things from the docs only. Every friction gets a severity from 1 to 3. Score each of API consistency, docs, and demos on five criteria | `api-docs-friction.md` |
| Code quality | Function size, file split, folders, names, comments, tests | Measured counts per sub-area (long functions, duplicates, global state, cycles, ceilings, comment rule, vacuous tests), then a score per sub-area | `code-quality.md` |

## Rules for every axis

- The scorer reads and measures. It does not edit source.
- State the scoring rule in the report, so the next round compares like with like.
- Give each fix a file and line, an effort (S, M, L), and a risk.
- Only MIT and Apache-2.0 code may be read for prior art. Check the license first. For paid tiers, read the public docs only.
- A fix needs a test that fails before it and passes after it.
- Run the full gates after each merged fix round. Do not run two gate runs at the same time.

## Other checks we used and keep

- Inspector pass per chunk, two passes at most.
- Prober for tricky behavior: throwaway tests written to break the code.
- Final cross-feature review of the whole branch before the loop.
- Mutation check: make the key function return nothing and confirm the new tests go red.
- Every Breaking entry has a row on the breaking-changes page (`verify-breaking-rows`).
- Parity matrix row with test evidence for each feature.
