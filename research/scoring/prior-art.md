# Scoring loop, axis PRIOR ART, round 1

Scope: tree data (W6-12), variable row heights (W6-13), master-detail (W6-14). Builds on
`research/w6-prior-art.md` (docs of AG Grid, MUI X, TanStack) and adds MIT source reading.
All source below was read as ideas only; nothing is copied. Our side was checked against the three specs
and a spot check of `registry/default/blocks/data-grid` (`virtualization/row-geometry.ts`,
`virtualization/scroll-anchor.ts`, `root.tsx`, `rows/detail-row.tsx`, `cell.tsx`). Nothing was run in a browser.

## Candidates and licenses

License verified on the repo (GitHub license API plus LICENSE file) before reading.

| Candidate | License | Source read? | Link | What we learn |
|---|---|---|---|---|
| TanStack Virtual | MIT | yes | https://github.com/TanStack/virtual | Offset cache that rebuilds from the first dirty index; binary search; scroll compensation only for rows above the offset and never while scrolling backward; retry when the browser clamps a scroll write; per-frame scrollTo reconciliation; `scrollend` with 150 ms fallback; RTL offset negation |
| TanStack Table | MIT | docs + source layout (v9 repo) | https://github.com/TanStack/table | Expanded state as `true` or a record; toggling from `true` expands into a record of expandable ids; `getRowCanExpand`; `paginateExpandedRows`; `autoResetExpanded`/`manualExpanding`; `filterFromLeafRows`; detail row = extra row with one spanning cell |
| react-window (v2) | MIT | yes (core files) | https://github.com/bvaughn/react-window | Fixed size needs no cache; variable size fills a lazy offset cache up to the requested index; `useDynamicRowHeight` is measured and opt-in; scrollTo stops correcting after two stable frames, a size match within about 1 px, or user input |
| react-virtualized | MIT | yes | https://github.com/bvaughn/react-virtualized | `ScalingCellSizeAndPositionManager`: caps the scroll height and maps scroll position to real offset by proportion, so the end stays reachable; `resetCell(i)` moves the "measured" mark back to i; offset lookup is binary inside the measured range, exponential outside |
| react-data-grid (adazzle) | MIT (file header, GitHub API shows NOASSERTION for the multi-copyright text) | yes | https://github.com/adazzle/react-data-grid | `rowHeight` function builds one prefix pass and merges equal-height runs for the template; binary search; overscan 4; `TreeDataGrid` flatten, aria-level/setsize/posinset, Left/Right/parent-jump keys, subtree selection; tests assert keyboard and aria |
| glide-data-grid | MIT | yes (`row-grouping.ts`) | https://github.com/glideapps/glide-data-grid | Display row to data row mapping returns nothing for header rows (same idea as our "detail rows are not view rows"); group header height is a function only when it differs from the base; own code comments flag a fallback identity mapping as fragile |
| RevoGrid | MIT | partial (`dimension.store.ts`, grouping plugin) | https://github.com/revolist/revogrid | Custom sizes stored in a map and positions derived; grouping collapse is a separate "trimmed" layer from filter trims; collapsing clears focus; reorder across a group header is blocked; `renderOffset` hints at scroll-space compression (not confirmed) |
| mantine-datatable | MIT | not needed | https://github.com/icflorescu/mantine-datatable | Only a row-expansion pattern like TanStack's; no new lesson. Mantine core has no data grid |
| AG Grid Community | Mixed: Community MIT, Enterprise commercial (LICENSE.txt lists both) | docs only | https://www.ag-grid.com/react-data-grid/ | Tree data, master-detail are Enterprise: public docs only. `getRowHeight` + `resetRowHeights`, `groupDefaultExpanded` depth, `keepDetailRows` cache, `enableContentVisibilityAuto`, sticky group rows with a viewport ratio cap, no variable heights in the infinite model |
| MUI X | MIT Community; Pro/Premium commercial | docs only | https://mui.com/x/react-data-grid/master-detail/ | `getDetailPanelHeight` number or auto, memoize the getters, sticky panel recipe, toggle column replaceable, one-open-at-a-time and expand-all recipes, auto height jumps on remount |
| Handsontable | Custom: non-commercial or paid (GitHub API: NOASSERTION; repo ships a non-commercial license PDF) | not read | https://github.com/handsontable/handsontable | Skipped by the license rule |
| W3C APG treegrid | W3C document license, docs only | yes | https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/ | Right expands a collapsed parent; Left collapses an expanded one; Enter toggles from the first cell in cell-focus mode; `aria-expanded` on row or cell; `aria-rowcount`/`aria-rowindex` when rows are not all in the DOM. The page read does not name `aria-level`/`aria-posinset`/`aria-setsize` |

## Lessons per feature

Status: Y = we match, P = partly, N = gap. The lesson list was fixed from the sources before checking our code.
A lesson counts as high-value when two or more candidates agree or a source documents a failure class.

### Tree data

| # | Lesson | Source | Us |
|---|---|---|---|
| T1 | Expand all must be O(1): TanStack uses `true`, we use mode plus exceptions | TanStack Table | Y |
| T2 | Flat parent-id input needs a stable row id | AG Grid docs, RDG `getRowKey` | Y |
| T3 | Filters keep ancestors (leaf-up filtering) | TanStack `filterFromLeafRows` | Y (auto-reveal, no flag) |
| T4 | Bad hierarchy data degrades, never throws (orphans, cycles) | RDG, our spec | Y |
| T5 | Treegrid ARIA: level, position, set size, expanded, rowcount | APG, RDG tests | Y |
| T6 | Keys: Right expand, Left collapse, Left on collapsed moves to parent; Enter toggles from the tree cell in cell-focus mode | APG, RDG | P: arrows and parent jump specified; Enter on the tree cell is not stated |
| T7 | Expanded state survives data changes (TanStack resets it by default and needs `manualExpanding`) | TanStack | Y (id-keyed, persists) |
| T8 | Pagination keeps a subtree together, switchable | TanStack `paginateExpandedRows` | Y (pages by root subtrees, no switch) |
| T9 | Subtree selection: selecting a parent selects descendants, deselecting a child clears the parent | RDG `TreeDataGrid` + tests | N (spec only says collapsed rows leave the selection) |
| T10 | Default expansion by depth or predicate | AG `groupDefaultExpanded`, `isGroupOpenByDefault` | N (`defaultExpanded` takes ids or a mode only) |

Score 7.5 / 10 = **7.5**.

### Variable row heights

| # | Lesson | Source | Us |
|---|---|---|---|
| H1 | Prefix offsets plus binary search, uniform path stays arithmetic | RDG, TanStack, react-window | Y |
| H2 | A function whose identity changes defeats caches; document stable reference | RDG docs, MUI | Y (32-sample identity check) |
| H3 | Manual refresh next to automatic detection | AG `resetRowHeights` | Y (`refreshRowHeights`) |
| H4 | Scroll compensation only for rows above the viewport; skip while the user scrolls back or smooth-scrolls; retry when the browser clamps the write | TanStack Virtual | P: first-visible-row anchor exists (`scroll-anchor.ts`); clamp retry and in-scroll rules are not in the spec |
| H5 | Browser element height cap: scale scroll position to real offset so the end stays reachable | react-virtualized | N (warning at 17.8M px, scaling out of scope; Chromium cap is about 33.5M, Firefox 17.9M) |
| H6 | Sanitize function results (NaN, 0, negative, huge) | our spec; RDG leaves it to the caller | Y |
| H7 | Rebuild offsets from the first changed index, not the whole array | TanStack `pendingMin`, react-virtualized `resetCell` | N (full O(n) `Float64Array` on any height change; budget 3 ms at 100k) |
| H8 | Turn off the browser's own scroll anchoring when the app adjusts `scrollTop` | MDN `overflow-anchor` | Y (`overflowAnchor: "none"` in `root.tsx`) |
| H9 | Known heights remove the estimate-then-measure loop and the scrollTo retry loop | react-window, TanStack reconciliation | Y by design |
| H10 | Row models that cannot know heights ahead (lazy holes) get a default | AG (no variable height in infinite model) | Y (hole takes `rowHeight`) |
| H11 | Print and export with variable heights | none of the sources; own gap | N (`print-spec.md` does not mention row heights, trees, or details) |

Score 7.5 / 11 x 10 = **6.8**.

### Master-detail

| # | Lesson | Source | Us |
|---|---|---|---|
| D1 | Known per-row height, memoized getters | MUI | Y |
| D2 | Detail is an extra row with one full-width cell | TanStack guide | Y (sibling `role="row"`, one gridcell) |
| D3 | Panel stays fixed while columns scroll | MUI sticky recipe | Y (built in) |
| D4 | Controlled open state, API methods, recipes for one-at-a-time and expand-all | MUI recipes | P: state and actions exist; recipes are docs work |
| D5 | Keep nested detail state across collapse and scroll-out | AG `keepDetailRows` (default off, 10 cached) | N (detail unmounts out of the window unless it holds focus) |
| D6 | Host ignores keys and clipboard from nested content | Telerik failure (`w6-prior-art.md`), AG independent grids | Y |
| D7 | Focus goes into the panel on open and returns on Escape | APG grid, our spec | Y |
| D8 | Rows with no detail get no active toggle | MUI (null content disables) | Y (`hasDetail`, spacer) |
| D9 | Detail row ARIA: colspan cell, label, level in a tree, rowcount includes open details | RDG aria tests, APG | Y |
| D10 | Auto-height panels jump on remount; MUI says to cache measured heights | MUI docs | Y by design (no auto) |
| D11 | Toggle works from the keyboard on the toggle cell (Space in MUI) and by chord | MUI, APG Enter | P: chord `mod+Enter`; Space or Enter on the toggle cell not stated |
| D12 | Offscreen details must not stay live; AG warns of slowdown and offers `content-visibility: auto` | AG docs | Y (unmount; the hint is optional) |

Score 10 / 12 x 10 = **8.3**. Not scored, no prior art: splitting overlays at open details (`rowTracks`); every
other grid either has no cell overlays across rows or lives with the shifted lines.

### Scoring rule

Score = 10 x (Y + 0.5 x P) / N, where N is the number of high-value lessons above. Limits: N differs per feature, the
lesson list is my selection, and Y comes from specs plus a code spot check, not from behavior tests.

| Feature | N | Y | P | N (gap) | Score /10 |
|---|---|---|---|---|---|
| Tree data | 10 | 7 | 1 | 2 | 7.5 |
| Variable row heights | 11 | 7 | 1 | 3 | 6.8 |
| Master-detail | 12 | 9 | 2 | 1 | 8.3 |

## Comparison table

| Capability | gridcn (specs + code) | TanStack | RDG | AG Grid | MUI X | glide | RevoGrid |
|---|---|---|---|---|---|---|---|
| Tree input | `getParentId` flat | `getSubRows` nested | `groupBy` columns | path or parent id (Ent.) | path (Pro) | group header rows | group plugin |
| Expand-all in O(1) | yes | yes (`true`) | no | depth option | depth option | no | flag per header |
| Filter keeps ancestors | yes, forced open | opt-in | n/a | flag (Ent.) | yes (Pro) | n/a | headers hide when empty |
| Row heights | known function, prefix | estimate + measure | function, prefix | function, `resetRowHeights` | number, function, auto | number or function | sizes map |
| Scroll anchoring | first visible row | per-item, direction rules | none | none documented | none documented | none | none |
| Height cap | warn at 17.8M | none seen | none | not documented | not documented | none | possible offset compression |
| Detail panel | sibling row, known height | consumer-built row | none | Ent., auto or fixed | Pro, number or auto | none | none |
| Detail focus and key isolation | specified | none | none | independent grid | basic | none | none |
| Treegrid ARIA | yes | none | level, setsize, posinset, expanded | partial | partial | basic | none |
| License of the part we read | n/a | MIT | MIT | docs only | docs only | MIT | MIT |

## Ranked adoptable changes

Ranked by value over effort. Effort: S under half a day, M one to two days, L more.

1. **Tree and detail Enter/Space on the toggle cell** (T6, D11). Add the keys to the specs and tests: Enter on the tree
   cell toggles; Space or Enter on the detail toggle activates it. APG says Enter toggles from the first cell in cell-focus
   mode. Source: https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/, https://mui.com/x/react-data-grid/master-detail/. Effort S.
2. **Expand to depth** (T10): an `expandToDepth(n)` action and a `defaultExpandedDepth` seed that resolves to
   "expanded" mode with the deeper parents as exceptions, computed once from `treeIndex.depth`. Source:
   https://www.ag-grid.com/react-data-grid/tree-data/. Effort S to M.
3. **Subtree selection for tree rows** (T9): optional `selectionScope: "row" | "subtree"`; a parent check selects the
   descendants in the loaded tree, a parent shows mixed state. Source: https://github.com/adazzle/react-data-grid (`TreeDataGrid`
   and its browser tests). Needs a decision on hidden descendants and server trees. Effort M.
4. **Incremental offset rebuild** (H7): on a height change, copy the old prefix up to the first changed view row and
   recompute only the tail; a Fenwick tree is not needed at 100k because the rebuild budget is 3 ms. Do it only if the
   streaming budget fails: the win is a smaller constant for edits near the bottom. Source:
   https://github.com/TanStack/virtual (`pendingMin`), https://github.com/bvaughn/react-virtualized (`resetCell`). Effort M.
5. **Height cap strategy** (H5): keep the warning, and add a page-level decision. Options: document the 15M px
   ceiling with a server-paging hint, or implement react-virtualized's proportional scroll mapping inside `RowGeometry`
   (`indexAt` and `offsetOf` take a scaled scrollTop). The second changes pointer math, anchoring, and overlays, so it
   is L and stays out unless a user hits it. Source: https://github.com/bvaughn/react-virtualized. Effort S (doc) or L (scale).
6. **Anchor edge rules** (H4): copy TanStack's two rules into the spec and tests: skip compensation while a smooth
   scroll runs; retry when the browser clamps the `scrollTop` write (near the end after a shrink). Source:
   https://github.com/TanStack/virtual (`resizeItem`, `_retryClampedAdjustment`). Effort S to M.
7. **Detail retention option** (D5): `keepDetailsMounted?: number` (LRU of N details that stay mounted but hidden), off
   by default, for panels that hold nested grid state. Without it, document that nested state must live outside the panel.
   Source: https://www.ag-grid.com/react-data-grid/master-detail-grids/. Effort M. Doc line first, S.
8. **Docs recipes** (D4): one-open-at-a-time, expand all, toggle on row click, each as a short example using
   `onDetailExpandedChange` and `setDetailExpanded`. Source: MUI recipes page above. Effort S.
9. **Print and export rules** (H11): say in `print-spec.md` what variable heights, tree levels, and open details do
   (all rows at their heights, details only for open ids, indent kept). No source covers it. Effort S.
10. **`content-visibility: auto` on detail panels** (D12) as a hint for tall panels that stay mounted for focus. Source:
    AG Grid docs link above. Measure first; Safari support and layout containment side effects. Effort S.
11. **Equal-height run merge in `gridTemplateRows`** (H1): RDG merges equal heights with `repeat()`. At the 200-track window
    cap this saves little; skip unless style writes show in a profile. Source: https://github.com/adazzle/react-data-grid. Effort S, low value.
12. **Sticky parent rows in a tree** (not scored): AG offers sticky group rows with a viewport ratio cap. Out of
    W6 scope; list it for the roadmap. Effort L.

## Risks and gaps in this research

- Not read: MUI X and AG Grid source (commercial parts), Handsontable (license). Their API notes come from public docs.
- RDG, glide, and RevoGrid files were read in part; RevoGrid offset math sits in plugins I did not open.
- `TanStack Virtual` page 100,000 to 109,833 chars of `index.ts` was not read.
- The APG page did not state `aria-level`, `aria-posinset`, `aria-setsize` guidance; our use follows RDG's tests and the ARIA spec.
- Scores count specs and a spot check of the code. No grid was run, so a Y can still hide a bug.
