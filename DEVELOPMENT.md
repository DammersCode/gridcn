# Local development

How to run, test, and consume this repo on your own machine. Structure/code rules live in
[CONTRIBUTING.md](CONTRIBUTING.md); this file is the day-to-day operations manual.

## Prerequisites

- Node 24+ and **pnpm** (this repo is pnpm — `pnpm-lock.yaml` is the lockfile; never `npm install`).
- One-time: `pnpm install`, then `git config core.hooksPath .githooks`. The `commit-msg` hook rejects AI attribution in commit messages.

## Run the docs site

```powershell
pnpm dev            # Next.js (Turbopack) on http://localhost:3000
```

| Page | What it is for |
|---|---|
| `/` | Landing page (animated hero background, embedded grid demo) |
| `/docs` | The full documentation site |
| `/dev` | Feature playground: every core feature + toggles (density, markers, header click, German labels, sort/filter popovers) |
| `/dev/examples` | Every registry example demo on one page |

## Tests & gates

All gates must be green before you commit. Run them in order:

```powershell
pnpm types:check && pnpm types:check:ts5                       # repo TypeScript, then consumer TypeScript 5.9
pnpm lint                                                      # oxlint + the repo check scripts
pnpm lint:typed                                                # type-checked no-unsafe-* on registry source (slow)
npx vitest run registry tests --exclude "**/*.browser.test.*" --project unit --project unit-perf --coverage
npx vitest run --project browser --bail=1                      # real-Chromium tests, about 2 minutes
```

`BROWSER_ENGINE=firefox` or `BROWSER_ENGINE=webkit` runs the `browser` and `browser-compiled` projects in that engine. Firefox runs one file at a time, so a full run takes much longer than Chromium. CI runs both engines.

Before you push, also mirror the rest of `.github/workflows/ci.yml`: `pnpm test:compiler`,
`pnpm build`, `pnpm registry:build`, `node scripts/normalize-payload-eol.mjs`, `git add public/r`,
and `pnpm registry:verify`. If a registry payload changed, run `pnpm test:e2e-install` too.

Single file: `npx vitest run --project=browser sort-list` (substring-matches the path).

### Gotchas (all real, all hit before)

- **Uppercase drive letter.** If the browser suite fails at *import* with doubled-drive-letter
  paths (`c:\C:\...`, usually via a fumadocs typography resolve error), your shell's cwd uses a
  lowercase drive letter. Run suites from the repo root spelled with a capital drive letter
  (for example `cd C:/path/to/gridcn`).
- **Stale Vite cache.** A different flavor of the same doubled-drive-letter error is cache
  corruption: `Remove-Item -Recurse -Force node_modules/.vite`, rerun.
- **Stale Turbopack CSS.** If a CSS change doesn't show up in the browser (even after restart),
  delete `.next` and restart `pnpm dev` — Turbopack's persistent cache can serve old CSS.
- **perf.browser.test.tsx is load-sensitive.** Under concurrent machine load it can dip below
  its FPS floor. Rerun it isolated (`npx vitest run --project=browser perf`) and compare;
  **never lower the thresholds**. If it fails isolated too, verify against a clean checkout
  (`git stash`) before blaming your change.

## The registry (how the shipped components are built)

Source of truth: `registry/default/blocks/*` + `registry/default/examples/*`, indexed by
`registry.json`. What consumers actually download are the **payloads** in `public/r/*.json`.

After ANY change to files under `registry/` or to `registry.json`:

```powershell
npx shadcn build                        # regenerate public/r/*.json from registry.json
node scripts/fix-registry-imports.mjs   # rewrite cross-item imports in the payloads
node scripts/normalize-payload-eol.mjs  # discard EOL-only drift before you stage public/r
node scripts/verify-registry.mjs        # must print "All items match the filesystem."
```

Commit `public/r/` together with (or right after) the source change — the payloads are
checked in, so the deployed site serves them statically.

Rules that bite if forgotten:

- Every new shipped file under `registry/` must be listed in `registry.json` (`verify-registry`
  gates it). Test files (`*.test.ts*`, `*.browser.test.tsx`) are never listed.
- npm dependencies a component needs (for example `@dnd-kit/react` for the toolbar/sort-list) are
  declared per item in `registry.json` → consumers get them installed automatically.
- `registry.json` is also the manifest of the **GitHub registry**: the shadcn CLI reads it
  straight from `github.com/DammersCode/gridcn` and consumers install items as
  `npx shadcn add DammersCode/gridcn/<item>` (no namespace, no server). Same-repo
  `registryDependencies` must use the full GitHub item address
  (`DammersCode/gridcn/<item>`), never a `@gridcn/` scope — the CLI resolves only the
  full address without a namespace mapping. After any `registry.json` change, push and validate:

  ```powershell
  npx shadcn@4.21.0 registry validate DammersCode/gridcn   # default branch
  npx shadcn@4.21.0 registry validate DammersCode/gridcn#<branch>
  ```

## Testing the registry install on your own PC

The dev server serves the payloads at `http://localhost:3000/r/<item>.json`. To install into a
**different local project**:

1. Keep `pnpm dev` running here.
2. In the consuming project (any Next/Vite React app with Tailwind v4): initialize shadcn once
   if it isn't (`npx shadcn@4.21.0 init`).
3. Point the `@gridcn` namespace at your local server:

   ```powershell
   npx shadcn@4.21.0 registry add @gridcn=http://localhost:3000/r/{name}.json
   ```

   (or by hand in the consumer's `components.json`:
   `"registries": { "@gridcn": "http://localhost:3000/r/{name}.json" }`)

4. Install exactly like a real consumer:

   ```powershell
   npx shadcn@4.21.0 add @gridcn/data-grid          # core
   npx shadcn@4.21.0 add @gridcn/data-grid-toolbar  # any add-on; each depends on the core, a few also install another gridcn item
   ```

   One-off alternative without the namespace: `npx shadcn@4.21.0 add http://localhost:3000/r/data-grid.json`.

5. Files land under the consumer's alias path (`components/data-grid/*` by default), npm deps
   from the payload are installed, and you use the components per `/docs/learning-path/render-your-first-grid`.

For production there are two equivalent paths (what `/docs/learning-path/install-gridcn` tells real users):

- Hosted registry: `npx shadcn add @gridcn/data-grid` — the CLI resolves the `@gridcn` scope
  from the deployed documentation site (Vercel free plan), which serves the committed `public/r/`
  payloads. This is the primary documented path.
- GitHub registry: `npx shadcn add DammersCode/gridcn/data-grid` — reads the pushed
  repository directly; the only path with ref pinning (`#<ref>`).

This flow is the full end-to-end test of the registry: it exercises the payloads, the
cross-item import rewriting, and the declared dependencies exactly as a consumer would.

## Testing the GitHub registry locally (your own React project)

The real test of the GitHub registry is to install from `github.com` exactly like a consumer
would, into a project you start yourself. The repository is public, so the CLI needs no credentials.

1. Push the branch you want to test, then note the ref (`<branch>`, a tag, or a commit SHA).
   Quick checks without any app:

   ```powershell
   npx shadcn@4.21.0 registry validate DammersCode/gridcn#<branch>   # schema + files exist
   npx shadcn@4.21.0 list  DammersCode/gridcn#<branch>               # every item
   npx shadcn@4.21.0 view  DammersCode/gridcn/data-grid#<branch>     # one item's resolved payload
   ```

2. Start your own Vite + React project (the documented consumer prerequisite: React 19 +
   Tailwind v4 + shadcn):

   ```powershell
   npm create vite@latest gridcn-play -- --template react-ts
   Set-Location gridcn-play
   pnpm install
   pnpm add tailwindcss @tailwindcss/vite
   ```

3. Add the Tailwind plugin to `vite.config.ts` (`plugins: [react(), tailwindcss()]`), replace
   `src/index.css` with `@import "tailwindcss";`, and add the alias mapping to the ROOT
   `tsconfig.json` (`"paths": { "@/*": ["./src/*"] }`) — the shadcn CLI reads that file
   directly and does not follow `references`.

4. Initialize shadcn (same style this repo uses), then install from the GitHub registry — the
   ref goes AFTER the item name:

   ```powershell
   npx shadcn@4.21.0 init -y -b base -p nova -t vite
   npx shadcn@4.21.0 add DammersCode/gridcn/data-grid#<branch>          # core
   npx shadcn@4.21.0 add DammersCode/gridcn/data-grid-history#<branch>  # any add-on
   ```

   Preview without writing: `npx shadcn@4.21.0 add <addr> --dry-run`, or inspect one file with
   `--view src/components/data-grid/data-grid.tsx` after install.

5. Copy the two files from the [quick start](content/docs/(learn)/learning-path/render-your-first-grid.mdx) (`src/columns.ts`,
   `src/people-grid.tsx`) into `src/`, render `<PeopleGrid />` in `src/App.tsx`, then:

   ```powershell
   npx tsc --noEmit -p tsconfig.app.json   # gate: imports + types resolve
   pnpm dev                                # click a cell, type, press Enter
   ```

   What to check: files land in `src/components/data-grid/*` with imports rewritten to your
   `@/components/...` alias (no `@/registry/...` leftovers), declared npm deps (for example `zustand`)
   are in `package.json`, and the grid renders and edits. That is the full consumer experience.

   For a bigger sweep (all items, two consumer flavors, typecheck + build), run
   `pwsh scripts/registry-smoke.ps1` (hosted flow via the local dev server).

## Optional: code search for coding agents

This is optional. The project builds, tests, and works without it.

Two tools help coding agents find code faster: cocoindex-code (semantic search for vague questions) and Serena (symbol lookup: definitions and callers).

1. Install [uv](https://docs.astral.sh/uv/).
2. Install both tools:

   ```bash
   uv tool install -p 3.13 'cocoindex-code[full]'
   uv tool install -p 3.13 serena-agent
   ```

3. In the repo, create the index:

   ```bash
   ccc init
   ccc index
   ```

4. Connect them to your agent.
   - Claude Code:

     ```bash
     claude mcp add --scope user cocoindex-code -- ccc mcp
     claude mcp add --scope user serena -- serena start-mcp-server --context claude-code --project-from-cwd
     ```

   - OpenCode: add the same commands as local MCP servers in its config. Start Serena there with `--context ide`.

Notes:

- cocoindex-code collects usage data. Turn it off with `COCOINDEX_DISABLE_USAGE_TRACKING=1`.
- Serena is licensed under GPL-3.0. This only affects using it as a tool; none of its code ships in this repo.
- Windows: when the Claude desktop app runs as a Store package, `uv` can install tools into a redirected AppData folder. Set `UV_TOOL_DIR` to a path outside AppData, for example `C:\Users\<name>\.uv-tools`.
- The index and Serena's cache live in `.cocoindex_code/` and `.serena/`. Both are ignored by git.

## Benchmarking

Interactive stress test: `pnpm dev`, then `/dev` (100k-row playground — fling the scrollbar,
wheel-scroll hard, hold Shift+ArrowDown, type in search; the failure to look for is bare
background where cells should be) and `/dev/examples` (all registry demos incl. 100k rows).

The measured suites run in real Chromium (jsdom has no layout engine and misses rendering bugs):

```bash
# blank detector + FPS probe + keyboard repro (randomized 200-1500px drag deltas)
npx vitest run registry/default/blocks/data-grid/test/scroll-drag.browser.test.tsx --project=browser

# full-window-swap vs idle FPS ratio + absolute FPS floor (100k rows)
npx vitest run registry/default/blocks/data-grid/test/perf.browser.test.tsx --project=browser
```

More scroll suites, each runnable on its own with `--project=browser`:

```bash
# jump sequence (0 -> 75 -> 50 -> 90 -> 10 -> 100 % of 100k rows): longest frame, frames over 33/50 ms, long tasks
npx vitest run registry/default/blocks/data-grid/test/perf.browser.test.tsx --project=browser --reporter=verbose

# canvas offset and origin rebase after 192 rows, range overlay (fill, presence, fill, presence, and pinned rows run the same check in their own test folders; scroll mode runs it in `data-grid-server/use-data-grid-server-rows.scroll.browser.test.tsx`)
npx vitest run registry/default/blocks/data-grid/test/vertical-scroll-offset.browser.test.tsx --project=browser

# render counts: marker cells stay still during horizontal scroll; row hover has no transition and no :hover rule
npx vitest run registry/default/blocks/data-grid/test/marker-cell-render.browser.test.tsx registry/default/blocks/data-grid/test/row-hover-style.browser.test.tsx --project=browser
```

For a manual frame measurement in a headed browser, run `pnpm dev`, open `/dev/bench` (100k rows, 13 columns,
no docs chrome, 36 px rows, 1216 px wide), and run `node scripts/perf-scroll.mjs --url http://localhost:3000/dev/bench`.
The dev route returns 404 in production builds. Measure on a 60 Hz display: a remote desktop session can run at
32 Hz, which doubles every frame time. Compare two builds back to back on the same machine; one run varies by about two fps.

The perf suites log their measured numbers (`[scroll-drag baseline] ...`, `perf ratio: ...`) so you
can compare machines or changes without touching assertions. Thresholds and their history live in
comment blocks inside the test files — read them before changing anything. Enforced invariants: no
observable blank rows after a 3-tick velocity warm-up, a full-swap FPS floor, and a one-row scroll
step rendering at most two rows' worth of cells.

## Consumer-install troubleshooting

### Vite + a non-default import alias (for example `~/`): set `paths` in both tsconfig files

If your Vite project uses a custom alias like `~/components` instead of the default `@/components`,
you must add the `baseUrl`/`paths` config to **both** `tsconfig.json` (the root, references-only
file) **and** `tsconfig.app.json` — not just the latter. This matches shadcn's own Vite docs, but
it is easy to miss since your editor and `vite dev` both work fine with only `tsconfig.app.json`
configured (Vite reads `tsconfig.app.json` directly; only the shadcn CLI needs the root file too).

```jsonc
// tsconfig.json
{
  "files": [],
  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }],
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "~/*": ["./src/*"] }
  }
}
```

**Why this is required, not optional:** the shadcn CLI resolves your `components.json` aliases via
the `tsconfig-paths` package, which reads `tsconfig.json` directly and does not follow its
`references` array. If `tsconfig.json` has no `paths`, the CLI cannot resolve `~/components` to a
real directory — `shadcn init` will still report success, but `components.json` ends up with the
**literal alias string** unresolved, and the next `shadcn add` will write files into a directory
literally named `~` at your project root (for example `./~/components/ui/button.tsx`) instead of
`src/components/ui/button.tsx`. This is a CLI-side resolution gap (not something a registry can
work around from its own `registry.json`) — the fix has to happen in the consumer project's
tsconfig, as shown above. `scripts/registry-smoke.ps1` in this repo encodes the working
Vite + non-default-alias setup end-to-end, including this fix, and is the fastest way to confirm
a from-scratch consumer install is green.

### Base UI `select` may need `@floating-ui/react-dom`

`data-grid` pulls in shadcn's `select` primitive (used by the `select` cell type). On the Base UI
style, `@base-ui/react`'s select popup imports `@floating-ui/react-dom`. In some fresh consumer
setups this transitive dependency isn't hoisted and a production `next build` fails with
`Module not found: @floating-ui/react-dom`. If you hit this, add it explicitly:

```bash
pnpm add @floating-ui/react-dom
```

This is a Base UI / shadcn packaging gap, not gridcn-specific.
