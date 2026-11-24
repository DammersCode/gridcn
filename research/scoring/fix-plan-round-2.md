# Fix plan, scoring round 2

New groups scored for the first time on head 9d6d5ca9 (the four reports of round 1 are in fix-plan-round-1.md).

| Group | Score | Note |
|---|---|---|
| Security | 2 | One exploitable crash (fixed in 3a8974c6) and two missing limits |
| Accessibility | 3 | All loss is 7 screen-reader cases that only a human pass can confirm |
| Docs drift | 0 strict, 5 if SDK tree exports count as internals | 2 mismatches, 8 undocumented |
| Backward compatibility | 10 | 8 if the new required store and labels members count |
| i18n and texts | 10 | Static read only |
| Warnings and messages | 7.3 | 16 of 22 messages good, silent failures listed |
| Test reliability | 4 | `row-heights.test.ts:211` fails 6 of 20 coverage runs with CI=true |
| Robustness | 0 (floored) | 5 defect classes, 1 unbounded input, no data loss |

The robustness agent removed the browser lock of another agent once; browser timings in that window may be off.

## Fix now

Lane E, data layer and detail row (files: store/create-store.ts, store/data-write.ts, store/detail-rows.ts, store/row-heights.ts, store/tree-index.ts, store/group-state.ts, rows/detail-row.tsx):
- D1 `replaceRowId` of a tree parent: the tree `expanded` ids follow the swap and the tree rebuilds.
- D2 a new `hasDetail` re-reads every open id, not only the 32-row sample.
- D3 the user callbacks `getParentId`, `getRowHeight`, `hasDetail`, `detailHeight` are guarded: a throw gives a one-time warning with the fix and a safe fallback.
- A throwing `renderDetail` stays inside an error boundary around the detail content, with a label for the fallback.
- D5 focus returns to the active cell of the row when a focused detail unmounts.
- U1 open ids of removed rows: prune them or warn at the cap.
- Warn on a duplicate row id in a tree and on a `hasChildren` that returns a promise.
- Announce the opening and closing of a detail for mouse and touch users.

Lane F, server, messages, docs, tests (files: data-grid-server/*, sort-filter, content/docs, scripts/docs-generate*, tests):
- L1 a `parseTreeParent` validator for the `tree` request key and docs that tell the server to bound, parameterize and scope `parentId`; M1 the docs line then matches the code.
- L2 bound the child pre-scan in `tree-lists.ts` by the loaded entries; D4 count only the rows the layout accepted in `aria-setsize`.
- Cap the names in the failed-parent announcement.
- Put the fix into the five messages that name only the cause.
- Docs drift: the pivot note (M2), all `RowGeometry` members, `[data-grid-detail]`, the key test table rows, the SDK tree exports on a plugin page.
- Accessibility small fixes: `motion-reduce` on the chevron, a forced-colors focus outline on the toggles, the reason for a disabled toggle.
- Make `grouping.tooManyOpen` neutral and document that trees read the `grouping` labels; add an `Intl.PluralRules` example to the i18n page.
- Test reliability: the floor or the reference of the row-heights budget under coverage, the sleeps in `event-ownership.browser.test.tsx`, the flat reference measured inside each tree perf test, the absolute ratio in `variable-heights-perf`; one `--sequence.shuffle` run on the perf files.
- Compat: a test for the scroll-key migration snippet.

## User decisions

- A separate `tree` label group and tree action names (new API).
- Text and behavior of the error boundary fallback.
- Screen-reader pass (NVDA, VoiceOver) for the 7 cases: needs a human.
- Whether the new required members of the store state and labels count as a break.
