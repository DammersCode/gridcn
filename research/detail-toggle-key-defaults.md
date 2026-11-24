# Default keys for toggling a detail panel and opening links in grids

Research date: 2026-11-24. Status key: V = read in the cited page this session, I = inferred or from memory, not verified.
Quotes are paraphrased. Source pages were read through a summarising fetch tool, so exact key wording should be spot-checked before it is copied into docs.

## 1. Expand or collapse a detail panel or row group

| Product | Key | Status | Source |
|---|---|---|---|
| MUI X Data Grid, master-detail | Space on the detail-toggle column cell expands the row. The page names no collapse key. | V | https://mui.com/x/react-data-grid/master-detail/ |
| MUI X Data Grid, accessibility table | Ctrl+Enter on a row toggles the detail panel. Space on a grouping cell expands or collapses its children. The summary of this table is surprising (Ctrl+Enter also opens the column menu on headers), so re-check it. | V (single read, re-check) | https://mui.com/x/react-data-grid/accessibility/ |
| MUI X source (useGridDetailPanel.tsx) | Could not fetch. The two guessed raw and blob URLs returned 404. | not verified | n/a |
| AG Grid | Enter expands or collapses a focused group row. No key is documented for master-detail rows. Custom detail renderers handle their own keys. | V | https://www.ag-grid.com/javascript-data-grid/keyboard-navigation/ |
| WAI-ARIA APG treegrid | Right Arrow expands a collapsed row. Left Arrow collapses an expanded row. Enter on the first cell of an aria-expanded row toggles it, only when focus is cell-only. | V | https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/ |
| Google Sheets, row groups | Alt+Shift+Down expands and Alt+Shift+Up collapses grouped rows (Windows, Chrome OS). Alt+Shift+Right groups and Alt+Shift+Left ungroups. | V | https://support.google.com/docs/answer/181110 |
| Excel | The shortcuts article lists Ctrl+8 to show or hide outline symbols. It lists no key to expand or collapse one group. On Windows the article describes Shift plus mouse wheel over the group. Mac has Cmd+Shift+K and Cmd+Shift+J to group and ungroup. The Alt+Shift+Right/Left outline keys that Excel is known for are not in this article. | V for what is listed, I for the Alt+Shift arrows | https://support.microsoft.com/en-us/office/keyboard-shortcuts-in-excel-1798d9d5-842a-42b8-9c99-9b7213f0040f |
| Notion | Ctrl/Cmd+Enter acts on the current block, including opening or closing a toggle. Ctrl+Alt+T (Cmd+Option+T on Mac) expands or closes all toggles. | V | https://www.notion.com/help/keyboard-shortcuts |
| Gmail | `;` expands and `:` collapses the entire conversation. `o` or Enter opens it. | V | https://support.google.com/mail/answer/6594 |
| VS Code tree | The keybindings docs page has nothing on tree expand or collapse. From memory the tree uses Right and Left Arrow, as in the APG tree pattern. | I | https://code.visualstudio.com/docs/getstarted/keybindings |

Pattern: Arrow keys (APG, VS Code) are used when the row is the focus target. Space or Enter is used when a toggle cell is the focus target (MUI, AG Grid). Ctrl+Enter is used when the key must work from any cell (MUI, Notion). Modifier-arrow chords are used for spreadsheets with outline groups (Sheets, Excel).

## 2. Open a hyperlink in a focused cell

| Product | Key | Status | Source |
|---|---|---|---|
| Google Sheets | Alt+Enter opens the hyperlink (Windows, Chrome OS). | V | https://support.google.com/docs/answer/181110 |
| Excel desktop | The article lists no open-link key. Ctrl+K inserts a link. Ctrl+Enter fills the selection on Windows. Ctrl+Click opens links by mouse, from memory. | V (absence), I (Ctrl+Click) | Excel shortcuts URL above |
| Excel for the web | Ctrl+Enter follows a hyperlink. | V | Excel shortcuts URL above |
| AG Grid | No link shortcut. Links in custom cell renderers must be made tabbable by the app. | V | AG Grid keyboard URL above |
| MUI X | No link shortcut. Focusable elements in renderCell need a tabIndex prop that keeps them out of the tab order until the cell is focused. | V | MUI accessibility URL above |
| Notion | Cmd/Ctrl+Click opens a link in a new Notion tab. No key-only open. | V | Notion URL above |

Note: Alt+Enter as "open link" matches Sheets. Ctrl+Enter as "follow link" in Excel web collides with the MUI and Notion meaning of Ctrl+Enter, which is "act on row or block".

## 3. WAI-ARIA APG: moving into and out of cell content

All from https://www.w3.org/WAI/ARIA/apg/patterns/grid/ (V).

- Enter on a cell with editable content moves focus into the input. On a cell with widgets it focuses the first widget. Grid navigation is off while inside.
- F2 does the same as Enter, and a second F2 restores grid navigation.
- Escape restores grid navigation and can undo an edit.
- While navigation is off and a cell has several widgets, Left and Right Arrow move between widgets.
- The treegrid page says arrow keys do not operate widgets inside a cell. Treegrid keys are in section 1. F2 and Escape are not on the treegrid page.

## 4. Reserved or conflicting chords

| Chord | Where it is taken | Status | Source |
|---|---|---|---|
| Alt+Enter | Chrome, Windows and Linux: search in a new tab, but only while typing in the address bar. Not an in-page key. Excel and Sheets use it in-cell (new line, open link). | V | https://support.google.com/chrome/answer/157179 |
| Ctrl+Enter | Chrome address bar only (adds www and .com). Page-level it is free. | V | Chrome URL above |
| Shift+Alt+letter | Chrome Windows and Linux: Shift+Alt+T toolbar, Shift+Alt+N split view, Shift+Alt+I feedback, Alt+Shift+A dialogs. Shift+Alt+Enter is not listed. | V | Chrome URL above |
| Ctrl+Shift+D | Chrome and Firefox: bookmark all tabs. Page keydown handlers can usually preventDefault, but the browser may win. Avoid. Firefox page failed to load, so the Firefox claim is from memory. | V (Chrome), I (Firefox) | Chrome URL above |
| Alt+Left/Right/Home | Browser back, forward, home on Windows and Linux. Alt+Shift+Arrow is not browser-bound, but Windows Alt+Shift switches keyboard layout when more than one layout is installed. | I | not fetched |
| Option+Enter, Cmd+Enter on macOS | Not found in the pages read. VoiceOver uses Ctrl+Option as its modifier, so any Ctrl+Option+key chord is risky. | I | not fetched |
| Screen readers | NVDA modifier is Insert (and optionally Caps Lock). Insert+Space toggles browse and focus mode. Plain Alt+Enter, Ctrl+Enter and Shift+F2 were not found in NVDA docs. JAWS and Narrator pages could not be confirmed. | V (NVDA modifier), I (the rest) | https://webaim.org/resources/shortcuts/nvda |

Gaps: Linux desktop shells (GNOME and KDE take some Alt and Super chords), Safari, and JAWS were not checked.

## 5. Recommendation for `toggleDetail` default

Current defaults: alt+Enter (openLink), mod+Enter (scrollActiveIntoView), shift+F2 (comments add-on).

1. Default `toggleDetail` to plain `Space` when focus is on a detail-toggle cell, and `Enter` on that same cell. This matches MUI and APG and needs no modifier. It is inert elsewhere, so there is no conflict.
2. For a chord that works from any cell, use `alt+Right` to expand and `alt+Left` to collapse, or `alt+Shift+Down` and `alt+Shift+Up` if you want the Google Sheets group keys. Alt+Left and Right are browser back and forward on Windows and Linux, so prefer the Sheets pair. This is inferred, so test in Chrome and Firefox.
3. Do not use mod+Enter. It is taken inside this grid, and it is MUI's own toggle key, so a clash would surprise users who know MUI. If you must match MUI, make it a documented alias, not the default.
4. Avoid Shift+Alt+Enter, Ctrl+Shift+D and anything with Ctrl+Option on macOS. Shift+Alt+Enter is unlisted in Chrome but is close to Shift+Alt browser chords. Ctrl+Shift+D is a browser bookmark chord.
5. Keep the action name and binding in the keymap, as with the other defaults, so apps can rebind. Document that Escape or F2 return focus from detail content to the grid, per APG, and check that behavior with NVDA and VoiceOver.

## Decision

Decided on 2026-11-24 by the advisor, on the delegation of the user: `toggleDetail` is `mod+Enter` (as in MUI X, verified on its accessibility page). The user rule is: if a default collides, the other action moves. So `scrollActiveIntoView` moves to `mod+Backspace` (Excel scroll to the active cell, per secondary sources) and `openLink` stays on `alt+Enter` (Google Sheets chord). This overrides the recommendation above. Space or Enter on the toggle button works in every case.
