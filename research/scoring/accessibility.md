# Accessibility scoring: branch feat/w6-tree-heights-detail (main...HEAD)

Rule (rubric): score = 10 - 2 per axe violation class - 1 per missing keyboard path - 1 per unverified screen-reader case.

## Measured

- Existing axe tests (color-contrast off): `test/tree-rows.browser.test.tsx:92`, `detail-rows.browser.test.tsx:94,138,273,288`, `detail-keyboard.browser.test.tsx:90,446,514`. All assert zero violations.
- Probe on the three demo DOMs (axe 4.13, color-contrast ON, closed and with a row open; probe in `.crew/scratch/a11y/a11y-probe.browser.test.tsx`):
  - master-detail: 1 flagged class, `region` on the test harness wrapper div (no `<main>` in the probe, not a grid node).
  - tree-data: `region` on the filter input outside a landmark (harness again).
  - variable-heights: `region` on the demo wrapper (harness).
  - Real grid violation classes: 0. Contrast is "incomplete" (needs a human): 1-2 nodes in master-detail and tree-data.
- Toggle hit area: 24 x 24 px (measured, all demos). Meets WCAG 2.2 AA 2.5.8 (24 px minimum); below the 44 px AAA target (2.5.5).
- Roles measured: treegrid root for tree-data (`aria-label="Project files"`), grid for the others. Tree rows carry `aria-level`/`aria-posinset`/`aria-setsize` (e.g. `2/1/10`); `aria-expanded` sits on the tree cell, `false`/`true` correct after a click.
- Detail: opened by `Mod+Enter`, focus lands on the detail cell named "Detail of SO-10001"; `Escape` returns focus to the active data cell (measured, `tabindex=0`).

## ARIA decision: aria-expanded on cell or row

APG treegrid (w3.org/WAI/ARIA/apg/patterns/treegrid) says `aria-expanded` is set "on either the row element or on a cell contained in the row", and for the cell-focus variant Enter on "the first cell with aria-expanded" toggles. gridcn uses cell focus only (`research/tree-data-spec.md:9`), so the state belongs on the cell that holds focus. Decision: keep it on the cell (`cell.tsx:394`). It also lets a tree parent carry the tree state while the detail state lives in the toggle name. No change needed.

Inconsistency (low): group rows put it on the row (`rows/group-row.tsx:153`), tree rows on the cell. Valid by APG, but a consumer reading the DOM sees two rules.

## Findings

| # | file:line | Finding | Severity |
|---|---|---|---|
| 1 | `rows/expand-toggle.tsx:21` | Toggle is `tabIndex={-1}`: no Tab stop. Keyboard path exists elsewhere (tree: ArrowRight/Left in tree column, `interaction/event-ownership.ts:25`; detail: `Mod+Enter`, `keyboard/default-keymap.ts:81`). Documented (`master-detail.mdx:96`). Valid for the cell-focus model; counted as 0 missing paths. | info |
| 2 | `keyboard/default-keymap.ts:81` | Detail has one key, `Mod+Enter`. `Enter`/`Space` edit the cell, so no plain key. It can clash with a host or AT chord and is not discoverable in the UI (no label on the cell). | low |
| 3 | `store/detail-rows.ts` (no `nextAnnouncement`) | Detail open/close by pointer announces nothing; only tree/group toggles announce (`store/tree-label.ts:42`). Mouse or touch screen-reader users get only the button name flipping (`rows/detail-toggle.tsx:60`). Keyboard open is covered by the focus move. | medium |
| 4 | `rows/expand-toggle.tsx:32` | Chevron `transition-transform` has no `motion-reduce:transition-none`. A 150 ms icon rotate; not blocking, but the repo gates other motion (`rows/loading-skeleton.tsx:86`, `cell.tsx:332`). | low |
| 5 | `components/ui/button.tsx:7` | Focus ring is `ring-3` (box-shadow), dropped in forced colors; it relies on the `border-ring` change on a transparent border. Toggles are only focused by click, so low reach. Cell and detail rings do handle forced colors (`overlays.tsx:454`, `rows/detail-row.tsx:21`). Not measured. | low |
| 6 | `rows/tree-toggle.tsx:34` | Toggle disabled while a filter holds a parent open (`tree.held`), while the cell keeps `aria-expanded="true"`. No text says why. | low |
| 7 | `rows/detail-row.tsx:111` | Detail row has `aria-level` only; no `aria-posinset`/`aria-setsize`. Allowed; reads as a child of its data row only in treegrid. | info |
| 8 | `body.tsx:100,327` | `aria-rowindex` is rewritten straight in the DOM for variable heights and open details. `aria-rowcount` follows it (502 with the demo's first detail open, 501 after closing it), but the write is outside React. | info |
| 9 | tree failed load | `groupFailed` live message and `retryLoad` button name exist (`live-region.tsx:28`, `label-defaults.ts:246`). Not re-measured here. | info |

Reduced motion: skeleton and sweep are gated; chevron is not (finding 4). RTL: chevron mirrors with `rtl:rotate-180` (`expand-toggle.tsx:32`), arrow keys mirror, tested at `tree-rows.browser.test.tsx:191`.

## Unverified (screen reader only)

1. NVDA, JAWS, VoiceOver announce "expanded/collapsed" from the focused tree cell (`aria-expanded` on the cell, not the row).
2. Level, position, set size read in a treegrid with cell focus (virtualized rows, `aria-rowindex` rewritten in the DOM).
3. The detail row (sibling `role=row`, one cell spanning all columns, name "Detail of X") is reachable and read in order; focus move on `Mod+Enter` is announced.
4. Live-region messages for expand, collapse, count unknown, failed load, and too-many-open are spoken once and not doubled with the focus change.
5. The toggle button inside a cell that also has `aria-expanded` is not read twice or in a confusing order, and the name flip "Expand detail of X" / "Collapse detail of X" without `aria-expanded` on the button is clear.
6. `aria-controls` on an open detail toggle (only set while open) is followed or at least ignored cleanly.
7. Disabled toggle under a filter hold and a failed-load "Retry" name are understood.

## Score

axe classes: 0 (-0). Missing keyboard paths: 0 (-0; finding 1 has an alternative, finding 2 is low). Unverified SR cases: 7 (-7).
**Score: 3 / 10.** Without the SR line the code scores 10; the rule counts what cannot be proven here.

## Fix list

| Fix | Where | Effort | Risk |
|---|---|---|---|
| Announce detail open/close (reuse `groupExpanded`/`groupCollapsed` or add a detail kind) | `store/detail-rows.ts`, `live-region.tsx`, labels | S | low (new text in labels) |
| `motion-reduce:transition-none` on the chevron | `rows/expand-toggle.tsx:32` | S | none |
| Forced-colors focus outline on the toggle (`forced-colors:focus-visible:outline-*`) | `rows/expand-toggle.tsx` | S | low |
| Say why a held toggle is disabled (label or `aria-description`) | `rows/tree-toggle.tsx:34` | S | low |
| Put `aria-expanded` on group rows the same way as tree rows, or document the split | `rows/group-row.tsx:153`, docs | M | medium (existing tests) |
| Run NVDA, JAWS, VoiceOver passes on the 7 cases above and record results | manual | M | none |
| Show the `Mod+Enter` hint (cell title or docs header) | demo/docs | S | none |
