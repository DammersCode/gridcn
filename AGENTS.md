<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project

gridcn is a React 19 + TypeScript data grid distributed as a shadcn registry (`npx shadcn add @gridcn/data-grid`) and documented on a Fumadocs site. Real DOM cells, Tailwind v4, Base UI primitives, Zustand store per grid instance. Target: smooth at 100k rows.

- `registry/default/blocks/<item>/` — the shipped source; each folder is one registry item. `data-grid` is the core, the other folders are add-ons.
- `registry/default/examples/` — demos the docs embed through `<ComponentPreview>`.
- `content/docs/` — docs pages. `CHANGELOG.md` — user-facing changes.
- `public/r/` — generated registry payloads. Never edit by hand; `pnpm registry:build` writes them.
- `plans/`, `research/`, `PLAN.md` — decision records and specs. Read the one that covers your task before changing behavior.
- `scripts/` — verification scripts that `pnpm lint` and `pnpm registry:verify` run.

## Language

Everything in this repo is written in English: code, comments, docs, plans, research notes,
changelog, commit messages, and PR text. Write new content in English; translate content found
in another language.

## Type Safety

Type safety beats performance: the public API and the code behind it stay fully typed, because typed code is cheaper to maintain.

- No `any` and no implicit or undefined types. An erased generic uses one named alias per family (for example `AnyColumnDef`), with a one-line reason.
- Avoid `as` and `!`. Use a type guard, an assertion function, `satisfies`, a const generic, or a typed helper first. A cast is the last resort and carries a one-line why.
- A small performance loss from a typed helper or guard is accepted. Raise a perf-test budget with its measured number in its own commit instead of keeping a cast.

## Code Comments

Write a comment only when the code cannot say it. The code says *what*; the comment says the *why* the code cannot express.

- Default: no comment. A good name or structure beats any comment.
- Add a comment only for one of: a non-obvious constraint outside the code (browser quirk, platform limit, an invariant the types cannot express); a workaround for an external bug (name the bug); a deliberate simplification and its ceiling (state the upgrade path); a public API's semantics the signature does not show (JSDoc).
- Delete instead of writing: restatements of the line below; pointers to other code ("memoized like X" — read that code instead); history ("used to ..."); references to external tracking (plan, spec, workplan, advisor, or finding IDs such as "G5", "plan 012", "spec 4b", "workplan #80"); commented-out code; markers that name the obvious.
- One idea per comment. Aim for one line. Use up to three lines (about 60 words) for an invariant, an ordering constraint, or a platform quirk that one line cannot hold. If it needs more, simplify the code or move the text to JSDoc or a spec. Short plain English: active voice, condition before statement, no "should", "could", "may".
- JSDoc (`/**`) documents the API for its users; keep it well-formed (tools parse it). The length caps yield only when the API cannot be stated shorter (complex semantics, an invariant the signature cannot show). `//` comments note implementation details for the file's readers only.
- Test names carry the spec. Comment a test only for non-obvious setup or the reason an assertion exists.
- When you edit a comment that no longer earns its place, delete it.

Examples:

- Before: `// Memoized like the overlay node.` → After: (delete)
- Before: `// Quick-search never narrows viewIndex (PLAN §3, perf spec 6).` → After: `// Quick-search highlights and navigates; it never filters.`

## Tests: what a feature must prove

A feature or fix ships the tests that prove its contract, and no more. A test earns its place only if it fails when the behavior breaks.

- Prove each test can fail: break the code once, see it red, restore it. Delete tests that cannot fail, restate the implementation, assert only on mocks, or snapshot a large dump.
- Expected values come from a literal, a worked example or the spec, never from the code under test. A test that recomputes the answer the way the code does proves nothing.
- Write the test first, one behavior at a time: red, then the least code that turns it green. Do not write tests for cases that cannot happen or for future features. Do not chase coverage; a hard-to-reach line is not a reason for a test.
- Test what a user or caller observes (value, DOM, event, request), not private structure. One test per behavior. Use a table for variants; do not add a test per prop combination.
- Re-renders: a feature in the render path (cell, row, header, store subscription, context) has a render-count or commit-count test for its main interaction (`render-counter`, `commit-count`, `paint-parity` helpers in `registry/default/blocks/data-grid/test/`). Assert the count does not grow with row count: hover, resize, select or edit must not re-render unrelated rows.
- Scale: code that walks rows (sort, filter, group, tree, undo, search, paste) has one load-proof perf test. Compare against a same-run reference (fastest of N runs, or 100k versus 1k rows). Never use absolute milliseconds. See `perf-budget.test-helper.ts`, `history-perf.test.ts`.
- A unit test that asserts a time, a same-run ratio or a budget lives in a file whose name ends in `perf.test.ts` or `perf.test.tsx`, such as `sort-perf.test.ts`. The `unit-perf` and `unit-compiled-perf` projects run these files one at a time, after the other projects of the run. CI retries a failed unit test twice, so one slow moment of the runner does not fail a pull request, and a real regression fails all three runs. A timing assertion in any other unit file runs next to parallel files and flakes.
- A browser test that asserts a time, an FPS, a long-task budget or a same-run ratio keeps the default retry of the browser projects. Leave a bound clear room: between the idle value and the value of the regression, not close above the idle one. Put it in a `*perf.browser.test.tsx` file, which CI runs alone in Chromium. Time the grid and a same-run reference in turn with `pairedMedianRatio`, not one after the other.
- Writes (edit, paste, fill, undo, import, export): one property or round-trip test (`fast-check`) for the invariant, such as undo restores the data.
- Cleanup: a feature that adds a timer, listener, observer or cache has a test that a mount and unmount loop leaves none behind, and the cache has a size cap.
- Tests render under StrictMode (`STRICT_MODE=0` turns it off for a one-off check). An effect is idempotent and a request starts once.
- Pick the cheapest level: pure logic in a unit test; gestures, layout and scroll in a browser test. Keep browser tests few and one file at a time.
- Say in the commit or the PR which re-render, scale and integrity tests the change added, or why none applies, and show the command you ran and its result instead of writing "tests pass".

## Docs (content/docs/**)

Write docs prose with the `simple-english` skill (`.agents/skills/simple-english`): short sentences, conditions before commands, one term per concept, no hedges. Run its self-check before delivering.

The reader is external. They never saw our plan, our alternatives, or our IDE:

- State what a prop or feature does, never how its shape was decided. No rejected alternatives or phantom contrasts ("an object, not an array" — the array never existed for them). State properties positively.
- No toolchain-visible behavior: compiler errors for invalid usage and IntelliSense behavior happen in the reader's editor while they type. Cut them.
- JSDoc is exempt: type-level guarantees belong in the IDE, where they show.
- Timeless: no "now", "new", "currently", "latest", "soon", "eventually", "as of this writing". Docs describe the current state; `CHANGELOG.md` is the time-stamped place for "new".
- Reference descriptions state what the thing does ("`onUndo` dispatches the undo entry"), not what the developer uses it to do.
- Introduce a code sample with one sentence ending in a colon. Mark omissions with a comment in the sample's language, never `...`.
- Numbered lists only when item order carries meaning: evaluation order, precedence, display order, or steps the reader runs in sequence. Everything else takes bullets. Never a one-item list — write it as prose.

Docs navigation: the tree, page types, word and screen budgets, titles, and slugs follow `research/docs-navigation-ruleset.md`.

- A page declares `type:` in frontmatter (`landing`, `feature`, `concept`, `task`, `step`, `reference`, `example`, `cheatsheet`). The type sets the budget and the template.
- `node scripts/docs-nav-audit.mjs --check` reports a page that breaks its budget. `--candidate <file>` checks a navigation file.
- A slug is fixed at creation. A moved page or anchor gets a redirect.

Component and addon page structure (match the existing pages):

1. One short paragraph: the problem the add-on solves and the API that solves it.
2. `<ComponentPreview name="data-grid-...-demo" />` — the live demo comes first.
3. `<InstallCommand ... />`.
4. Behavior the reader cannot see until the app runs: defaults, gating rules, cross-feature interaction.
5. Props as a markdown table (`| Prop | ... | Default |`), one table per concern.
6. Warnings as `<Callout type="warn">`: command or condition first, then the risk.
7. `## Related` links at the end.

## API design (registry/default/blocks/**)

Design every public hook, function, and component from the caller's side.

- An `options` parameter whose fields are all optional defaults to `{}`: `useX(opts: XOptions = {})`, so `useX()` compiles. `scripts/verify-optional-options.mjs` (run by `pnpm lint`) enforces this; add a `no-arg.type-test.ts` that calls the API with no arguments.
- The common case needs no arguments and no wrapper: a sensible default beats a required field.
- One options object per concern. Positional parameters are for the data a function acts on (`exportGrid(state, options)`), never for settings.
- A callback with several values of equal rank takes one ctx object: `onFoo({ columnId, width })`. The primary value first with trailing extras (`createRow(index)`, `validateRow(row, rowId)`) is fine.
- Controlled pairs follow React: `value` / `onValueChange` plus a one-shot `defaultValue` seed.
- Boolean options are positive and default `false` (`disabled`, `readOnly`); feature gates are `enableX` and default `true`.
- A hook that mounts a grid plugin returns `{ plugin }`; spreadable state hooks return `plugins`. Both work inline in `plugins={[...]}`.
- A common task takes few lines in the docs example. If an example needs boilerplate every time, the library absorbs it.

### API principles

- Simplify the common case, never take capability away. A simplification is a sensible default plus an override. A capability that must go needs a strong reason in the commit and a fallback.
- A breaking shape change lands before release and fails loudly with a migration note: a type error, or a development warning that names the old and the new form. It never changes meaning silently.
- Every automatic behavior has an opt-out, a manual equivalent (such as `refresh()`), and a policy hook where policies differ (batching, timing, merging).
- Keep escape hatches: callbacks with a ctx object, controlled mode, the ability to take over.
- State in the commit body, or in `research/api-caveat-fixes.md`, what a developer could do before and that they still can.
- Fix the trap in the library before you document it. A warning callout stays only for a limit the library cannot absorb.

## Registry exports (registry/default/blocks/**)

A block's barrel file is the consumer's import surface: what the barrel exports is what a
consumer can import. Keep the surface to the public API.

- Export only what the docs teach the reader to call (for example `useDataGridClipboard`), or
  what IS the add-on's API.
- A hook or utility that only mounts a layer a component already exposes is internal: define it
  next to the component, keep it off the barrel.
- Test: grep `content/docs` for the name. If the docs never tell the reader to call it, do not
  export it. Existing barrel exports are grandfathered; do not add new ones. `scripts/verify-barrel-exports.mjs` (run by `pnpm lint`) enforces this; its baseline `scripts/barrel-exports-baseline.json` lists the grandfathered names that the docs never mention.

## Styling (shadcn compatibility)

gridcn ships through the shadcn registry. Every component, popover, dialog, and demo stays
compatible with the shadcn style system and its presets, so consumers keep their own radius,
base color, theme, font, border, padding, margin, spacing density, and text styling. The repo's
square, colorless site look is its preset, not the library's contract.

- Use semantic tokens only: `bg-background`, `bg-popover`, `bg-muted`, `bg-accent`, `text-foreground`, `text-muted-foreground`, `border`, `border-input`, `ring`, `primary`, `destructive`. Ship no hex, rgb, hsl, or oklch literal and no palette utility (`gray-500`, `zinc-100`).
- A token the shadcn set lacks (for example `--color-search-highlight`) needs a fallback or a `cssVars` entry in `registry.json`.
- Radius follows the theme scale: `rounded-md`, `rounded-lg`, `rounded-[inherit]`, or a derivation of `var(--radius)`. Ship no `rounded-none` and no fixed px radius. A demo that squares the grid does it on its own root, not in the component.
- Spacing and type come from the Tailwind scale and `text-xs`, `text-sm`, `font-medium`. Ship no fixed font family, px font size, px padding, or px margin.
- A fixed size the grid needs (row height, header height) is a prop or a CSS variable with a fallback, never a literal a preset cannot change. Derived math (the autosize cell padding in `measureColumnAutosizeWidth`) reads the same source.
- Build on `components/ui` primitives (Checkbox, Popover, Dialog, Button, Input, Select, DropdownMenu). Do not hand-draw a checkbox, popover, or dialog. An exception (cell display, for scroll cost) carries a one-line comment with the reason.
- Accept `className` on every public component root and merge it with `cn`. Do not hard-code the look of the outermost element where a consumer cannot override it.
- Do not hard-wire a look into the structure: no layout that works only with square corners, tight padding, or a monochrome palette.
- Every element inside a cell or row paints no background of its own, or one derived from the same state tokens as the row and selection layers (`color-mix(in_srgb, ...)` composites like the translucent layers). Verify the selected, active, hovered, and checked states with `expectNoPaintMismatch` from `registry/default/blocks/data-grid/test/paint-parity.test-helper.ts` before a UI change is done.
- Test: before a UI change is done, view it with `--radius 0` and `1rem`, a tinted primary, and a larger base font. A component that breaks in one of them is not done.

## Security

Grid data and imported files are untrusted input.

- Render values with React text nodes or `textContent`. Never pass a cell value to `innerHTML` or `dangerouslySetInnerHTML`. If markup is required, sanitize it first.
- Links come from `safeHref` (`http`, `https`, `mailto` only). Add no new protocol.
- Bound every parse of imported files (XLSX, XLS, CSV, clipboard) through the library's own options. Do not hand-mirror a library parser; it diverges and gets bypassed.
- Neutralize formula-like text on CSV export.
- Add no dependency without a reason in the commit message. `pnpm audit --prod` must show no HIGH finding.
- Never put secrets, tokens, or personal data into code, tests, fixtures, or docs.

## Review lessons

Bugs that shipped or reached review more than once. Check each against your change. `scripts/verify-source-rules.mjs` (run by `pnpm lint`) enforces the ones a pattern can catch.

### Input and gestures

- End a gesture on `pointercancel`, `lostpointercapture`, or blur with teardown only. Commit only on `pointerup`: four drag hooks committed cancelled drags.
- Capture a long drag with `safeSetPointerCapture` on the scroll element. A row that leaves the rendered rows drops its capture, and a refused capture throws.
- Remove every document listener, timer, and deferred retry at gesture end, on a second pointer, and on unmount. Leaked ones fired on dead grids.
- Decide a press at click time: start a drag only after the pointer leaves the pressed target, and cancel the click after a drag or a released modifier. Presses changed the selection and opened links.
- Leave events from inputs, cell editors, portaled popups, and interactive header contents to them, and skip global shortcuts during an edit session. Grid handlers stole their keys, clicks, and clipboard events.
- Scope document-level handlers to the grid that owns the focus or the event. Nested and sibling grids doubled or stole keys, clipboard events, and Mod+F.

### Keyboard and focus

- A removed tab stop gets a keyboard path in the same commit. Taking row marker checkboxes and the header menu trigger out of the Tab order removed their keyboard access.
- Return focus to the grid only when the keyboard opened the thing from the grid, and never over a control the user clicked in the meantime.
- Outside an edit, leave Tab and Shift+Tab to the browser. A Tab commit keeps the browser's focus move: the grid trapped Tab twice.
- Gate a keydown with `isComposingKey`, never with bare `isComposing`. Safari confirms an IME composition with keyCode 229.
- Check a new keyboard chord against browser and OS reservations: Ctrl+Alt is AltGr on Windows, Ctrl+Option+Space is VoiceOver, Ctrl+Shift+E opens DevTools in Firefox and Edge. Give it a docs row.

### State and data

- Honor `sortMode="server"` in every view, row-operation, streaming, and warning path. Read `viewSorts`, not raw `sortState`: three paths reordered or warned on server-sorted data.
- Anchor state that outlives a view rebuild (active cell, checked rows, ranges, edit session, cut, flashes) to row id and column id, never to a view index. Seven fixes moved such state onto other records.
- Change the selection through the compact channel operations, and update every channel that a gesture touches. Never spread or materialize a channel: `Math.min(...rows)` throws at 100k rows.
- Handle lazy holes and band rows in every view-row reader. They have no data index and no row object, and readers threw or passed `undefined` row ids.
- After an `await`, read the store again. Drop the result if a newer request, `readOnly`, or a changed selection or row set replaced it: late parses, cuts, fills, and fetches overwrote newer state.
- Check `readOnly` on every write path: commit, edit start, paste, fill, cut, undo, and redo. Six fixes added the check to paths that lacked it.
- Fire consumer callbacks after the outermost store write, and isolate each call so that one throw cannot drop the rest.
- Skip a controlled-prop sync when the value is unchanged, not only when the reference is. An equal `filterState` rebuilt the view on every sync.
- Warn in development only (`isDev`), once per instance, and only on a proven misuse. False identity and presence warnings took five fixes.
- Render display cells as plain elements with `role` and `aria-*`.
- Check a new row kind or cell element with `expectNoPaintMismatch` (`registry/default/blocks/data-grid/test/paint-parity.test-helper.ts`) in the default, hovered, active, selected, and checked states. An opaque group label showed as a darker box inside a selected range. A mounted control in every cell doubled the scroll cost.

### Speed and store work

Measured in the 2.2 speed trial: Chromium, 740 visible cells, 100k and 1M rows. The store library costs under 1 µs per write. The cost is the number of listeners times their selector work.

- Read a value that every cell shares (cell type registry, locale, column defs) once in the root and pass it on the cell context. One `useDataGridCellTypes()` per cell made 740 of 1,011 listeners and 13–18 % of an edit or arrow-key step.
- Every store subscription runs its selector on every `setState`, and it subscribes again for each row that scrolls in. Count listeners, selector calls and `setState` calls per action (`test/store-probe.test-helper.tsx`) before you add a hook to a cell or a row.
- Live feeds and ticks: one `setState` per tick. Write derived state such as `flashingCells` in the same `set` as the data. Only an expiry timer may write later. The flash feed did three writes per tick.
- A selector that runs per row on each write builds no strings, arrays or objects. Keep a per-row map in the store, as `searchMatchRows` does. `flashingColsForRow` built 760 key strings per tick.
- Do not switch the store library for speed. Find the listener or selector that does the work and fix it.
- Kept caches, such as the sort keys, are keyed weakly on the `data` array identity and released on unmount. They need read-only rows. Never write a row in place, also not in tests or demos. Change rows with `updateCells`, `updateRows`, `commitChange` or a new `data` array.
- Hand rows out as `ReadonlyRow<TData>`, never as `Readonly<TData>`: `Readonly<unknown>` becomes `{}` and broke 74 call sites.
- A client-only speedup (cache, keyed sort, search index) never runs in a server mode. Check `sortMode="server"`, the lazy source and server pagination.
- A speedup with a size threshold gets tests on both sides of it. The keyed sort starts at `KEYED_SORT_MIN_ROWS` (256), so 200 rows gain nothing.
- A development check in a hot path (`process.env.NODE_ENV !== "production"`) is stubbed to production in perf tests. Otherwise the test measures the check.

### Security and untrusted data

- Convert a cell value to text through `toSafeText`, never bare `String(value)`. A null-prototype value crashed display, copy, and export.
- Parse in linear time with anchored regexes, and bound the input length. The number, date, and fill-series parsers froze on hostile digit runs.
- Bound every import, paste, URL value, and export on each dimension before the parse or the build: bytes, rows, cells per row, sheets, list lengths. Each missing dimension shipped as its own fix.
- Validate URL state against the live columns, their visibility, and their choices. Specs for hidden or removed columns reached the view.

### Visual stability

- A change of sort, filter, search, group, pivot, page, or column layout never flashes the grid. Keep the previous rows and columns on screen until the new answer lands, and show progress with the busy state. The empty state appears only after an answer with zero rows.
- A reorder, resize, or toggle never shows an intermediate frame that differs from both the old and the new state: no empty body, no source columns before generated ones, no header without rows.
- Test it with a timeline: sample the rows, the empty state, and the header on every frame across the change, and assert that no frame is empty or mismatched. A test that checks only the final state does not cover a flash.

### Docs and release

- A fix to shipped behavior gets its changelog entry in the fix commit. A fix to unreleased behavior needs none. A release audit found nine fixes without an entry.
- A registry change rebuilds the payloads and declares every import of the item in the same series of commits. A new demo also gets an entry in `components/registry-examples.tsx`.
- `pnpm docs:verify` type-checks every code sample, and a sample declares everything it uses. It limits code lines to 80 characters, sentences to 25 words and reference pages to 2,000 words.
- A `**Breaking:**` changelog entry carries `<!-- row: id -->` and a matching `<span id="id" />` row on a 2.2 breaking-changes page (`scripts/verify-breaking-rows.mjs`).
- A changed default text, attribute value or label is Breaking, even when only a consumer test sees it. Its row names the step that keeps the old text, or says to update the tests, and a test pins the new default.
- A thrown error message or console text is not a label: the `code` (and `path`, where the error has one) is the contract. Changing the text needs a changelog entry, not a Breaking row. Text the grid shows to users stays a label.
- A gzip budget miss raises `BUDGET_GZIP_BYTES` in `scripts/verify-feature-closure.mjs` to the measured value. Do not trim code for bytes.
- Render docs and demos the same on the server and the client: pin locales, read the platform from a server snapshot, and check the server HTML. Hydration mismatches and sidebar flashes took six fixes.

### Process

- Fix a bug class in every sibling in the same series: grep the other drag hooks, cell types, editors, and handlers. Column reorder kept the cancel bug that row reorder had fixed.
- Make sure that each docs and JSDoc claim matches the code or a test. The docs said that a duplicate row id resolves to the last row, but the code takes the first.
- A test that races animation frames dispatches its input synchronously.
- A speed claim comes only from a same-run paired comparison. Build base and trial as production bundles (`NODE_ENV=production`), alternate the runs, and take the median. Run base against base for the noise band (it was 0.88–1.11x). Feed both sides the same deterministic input.
- Report the factor per case and per size, from 200 to 1M rows. Name the cases that gain nothing, such as first sort, mount and edit. Never generalize one case to the whole grid.
- A measuring or research agent changes no code. It reports the case, the number, the `file:line` and a fix idea. A separate agent builds the fix.
- Check an agent's report before you build on it: read the diff, rerun the gates and repeat one paired measurement.
- Edit CRLF files with the editor tool or a script that keeps the line endings. `sed -i` on Windows rewrote the EOL of a whole page.

## Vocabulary

`GLOSSARY.md` is the source of the ubiquitous language. Use its words in code, comments, docs, skills, messages, and commit messages. Add a new term there before you introduce it. `scripts/verify-vocabulary.mjs` (run by `pnpm lint`) rejects the words the glossary replaces; write identifiers such as `ops` in code spans.

## Optional search tools

No setup is required; grep and glob always work. When the tools are installed, use them for the question they answer best:

- cocoindex-code (MCP tool `search` or the `ccc` skill) for vague questions such as "where is X done?".
- Serena for exact symbol questions such as a definition or its callers.

Setup is in `DEVELOPMENT.md`.

## Workflow

### Gates

All green before committing — a red gate gets fixed, not committed around. Run in order:

1. `pnpm types:check`, then `pnpm types:check:ts5` (consumers run TypeScript 5.9, which infers some types differently from the repo's TypeScript 7)
2. `pnpm lint`
3. `pnpm lint:typed`
4. `npx vitest run registry tests --exclude "**/*.browser.test.*" --project unit --project unit-perf --project conformance --coverage`
5. `npx vitest run --project browser --bail=1` (about 2 minutes; `--bail=1` stops a failure cascade early)

`pnpm lint` and `pnpm lint:typed` read the types that `pnpm types:check` generates (`pnpm types:gen` alone), so run that first in a fresh worktree.

Fast check while you work: `npx vitest run <file> --project unit --project unit-perf` for a unit file, `npx vitest run <file> --project browser` for a browser file. `pnpm test:changed` runs only the unit tests that depend on your uncommitted changes. `pnpm gates:fast` runs types, lint and the unit project side by side (no coverage, so it is not the commit gate). Run the full gates before you commit.

Browser runs share one port. Take the lock before a `--project browser` or `browser-compiled` run: loop `mkdir R:/repos/danny/.review-browser-lock` until it succeeds, run, then `rmdir` it, also on failure. Use `--maxWorkers=3` under load.

A single failed test: rerun that one file once before debugging (browser poll and matcher waits flake under machine load; the browser config's `retry: 2` absorbs them). The unit projects retry twice on CI and not at all locally. Still red on the rerun = a real failure. Many failures in one file = shared-state pollution, not flake: look for an un-awaited `render()`/`unmount()` (both return Promises; `pnpm lint:typed` enforces `no-floating-promises` on browser tests).

Before pushing, additionally mirror the remaining `.github/workflows/ci.yml` steps locally: `pnpm test:compiler`, `pnpm build` (stop any running dev server first — shared `.next`), `pnpm registry:build`, then `node scripts/normalize-payload-eol.mjs`, `git add public/r`, and `pnpm registry:verify`. When a registry payload changed, also run `pnpm test:e2e-install` (installs the affected demos into a fresh Next.js app, then type-checks, builds, and renders them; about 5–10 minutes). That run also executes the feature smoke suite (`scripts/e2e-smoke.mjs`, 14 scenarios against `next start` of the installed app, about 30 s) when a demo changed or you pass `--smoke`. `pnpm test:e2e-smoke [app dir]` runs only that suite against an app prepared by `pnpm test:e2e-install --reuse` (default `<tmpdir>/gridcn-e2e-scaffold`), and it needs the browser lock like the other browser runs. The CI-only steps (`shadcn registry validate`, hosted-registry verify — both need the pushed SHA or the deployment) are the final authority: a push is not done until GitHub CI is green on it.

### UI screenshots

A change to anything a user can see (grid, add-on, example, docs site) needs a before and an after screenshot of exactly the changed state, so a person can check it before it is accepted.

- Take "before" on the old code and "after" on the new code: same page, same viewport, same theme, same state (open menu, focused cell, error text).
- Crop each picture to the part that changed (the filter popup, the heading, one menu), with just enough around it to know where it is. Use the same crop for before and after. One pair per changed part.
- Put the pictures and `index.html` in `.crew/screenshots/<change>/`. The page has a title, a short description of the task (what was asked), one line that says what changed, a heading per pair, "Before" on the left and "After" on the right. A click on a picture shows it full screen; a click or Escape closes it. All text is English.
- Show the page to the user before you report the change as done.
- Delete a page folder that nothing has changed for 7 days. Upload its pictures to the pull request before that.
- In a pull or merge request, add the pictures to the description as a table with the columns `Before` and `After`. Upload them as attachments; never commit screenshots.

### Push and commits

- Push only when the user explicitly asks for it.
- Conventional prefixes (`feat:`, `fix:`, `docs:`, `chore:`, `test:`), imperative subject.
- Never add a `Co-Authored-By` trailer. Once per clone, run `git config core.hooksPath .githooks`: its `commit-msg` hook rejects AI attribution in commit messages. PR and issue text is not checked; keep it free of attribution too.

### Releases

Every push or merge to `main` that the user asks for ships a release. Do these steps without a further question:

1. When the work is done, add the commit `release: X.Y.Z`. It raises the version in `package.json` and in `gridcn-version` of every `skills/*/SKILL.md`, holds the output of `node scripts/sync-skills.mjs`, and renames `## Unreleased` in `CHANGELOG.md` to `## X.Y.Z - YYYY-MM-DD`. Without an `Unreleased` section, add the heading with one line on the change.
2. Raise the patch number for fixes, performance, and internal changes, and the minor number for a set of new features. A **Breaking:** entry alone does not raise a higher number. A major number needs the user's word.
3. Open the pull request, wait until every check is green, fix what fails, and merge it with a merge commit.
4. Tag the merge commit `vX.Y.Z`, push the tag, and publish the GitHub release `gridcn X.Y.Z` from the changelog section.
5. Check that the tag, the release, and `package.json` on `main` name the same version.

### Changelog

A user-facing change to the registry (component behavior, props, API, new item, or a removal or rename) or to the docs examples gets an entry under `## Unreleased` in `CHANGELOG.md` (Keep a Changelog style, `**Breaking:**` marker where applicable) in the same commit. Docs prose edits and internal/test-only changes: no entry.

### Client and server modes

Every feature, fix, and spec covers both sides. The grid runs on a local client-side source and
on the consumer's own server: pagination mode, lazy source, controlled `filterState` and
`sortState`, and `sortMode="server"`.

- Before you start, list which modes the change touches. The spec in `research/` and the PR
  checklist name each one and say how it behaves there.
- A change to filters, sorts, selection, row ids, counts, or the data source states what the
  server sends and receives: the request shape, the response, who evaluates it, and the bounds on
  untrusted input.
- A feature that works on the client only, or on the server only, is not done. If a mode stays out
  of scope, the issue says so and links a follow-up issue.
- Tests cover the client path and the server path. A demo shows both when the feature has a server
  contract.
- Update the feature's row in `research/parity-matrix.json` in the same commit, then run `node scripts/verify-parity.mjs --write` to regenerate `content/docs/(server)/data-modes/data-mode-support.mdx` (PR checklist: "matrix row updated").
- A matrix cell is `supported` with evidence paths that mention the mode, `gap` with a tracking id (an issue number, or a short id such as `J` until the issue exists) and a note, `n/a` with a reason, or `unverified` with a note.
- A public option in `DataGridSyncProps` or in the lazy and pagination options that sits in no row fails `pnpm lint`.

### Specs and plans

A non-trivial behavior change (cross-file interaction, new gesture or API semantics) gets a short spec in `research/` before implementation; simple fixes skip it. Keep specs short — they are the decision record, not a novel.

### Environment (local dev machine, Windows)

- nvm-windows can resolve `node` to a stale major; if node misbehaves, prepend the pinned dir:
  `$env:PATH = "C:\Users\dahe\AppData\Roaming\nvm\v24.15.0;" + $env:PATH`
- `node_modules/vitest/dist/chunks/constants.-juJ8b_4.js` carries a local port patch (browser project → 45731) because the default port is blocked by the system. Never commit `node_modules`; if `pnpm install` reverts the patch, re-apply it.
- Registry payloads (`public/r/*.json`) stay on the committed EOL convention: after `pnpm registry:build`, always run `node scripts/normalize-payload-eol.mjs` (discards EOL-only drift, keeps real changes) before staging `public/r` — otherwise the diff bloats to every item.
