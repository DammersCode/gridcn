import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  // @shadcn/lint: agent-first Tailwind design-system rules (theme from components.json -> app/global.css).
  "jsPlugins": ["@shadcn/lint", "./scripts/oxlint-plugin-gridcn.mjs"],
  "categories": {
    "correctness": "error"
  },
  "rules": {
    "react-hooks/rules-of-hooks": "error",
    "react-hooks/exhaustive-deps": "warn",
    "typescript/no-namespace": "error",
    "unicorn/no-new-array": "off",
    "typescript/no-useless-empty-export": "off",
    // `typeof import("./x")` types a lazy chunk or vitest's importOriginal without a static import.
    "typescript/consistent-type-imports": ["error", { "disallowTypeAnnotations": false }],
    // `value == null` is the one-step null-or-undefined check.
    "eqeqeq": ["error", "always", { "null": "ignore" }],
    // vitest takes a failure message as the second expect() argument.
    "vitest/valid-expect": ["error", { "maxArgs": 2 }],
    // Style only, no bug class; the churn (thousands of lines) would conflict with every open branch.
    "curly": "off",
    "typescript/array-type": "off",
    "import/consistent-type-specifier-style": "off",
    "unicorn/numeric-separators-style": "off",
    "unicorn/consistent-function-scoping": "off",
    "unicorn/prefer-string-replace-all": "off",
    "unicorn/prefer-string-raw": "off",
    "unicorn/prefer-dom-node-append": "off",
    "unicorn/prefer-number-properties": "off",
    "unicorn/prefer-at": "off",
    "unicorn/prefer-single-call": "off",
    "unicorn/catch-error-name": "off",
    "unicorn/prefer-structured-clone": "off",
    "unicorn/no-useless-promise-resolve-reject": "off",
    "unicorn/prefer-native-coercion-functions": "off",
    "unicorn/no-typeof-undefined": "off",
    "unicorn/text-encoding-identifier-case": "off",
    "unicorn/no-hex-escape": "off",
    "unicorn/prefer-import-meta-properties": "off",
    "unicorn/prefer-top-level-await": "off",
    "object-shorthand": "off",
    // Options objects are the public API style (AG Grid, MUI and TanStack all take one).
    "quality/no-object-parameters": "off",
    // exactOptionalPropertyTypes needs the conditional spread to omit a key instead of setting undefined.
    "quality/no-conditional-empty-object-spread": "off",
    // noUncheckedIndexedAccess already makes Record reads T | undefined.
    "quality/no-unsafe-dictionary-type": "off",
    // Opinions with no bug class here: widened literals, unknown returns on erased adapters, filter+map, Reflect.get, instanceof, effect deps style.
    "quality/no-known-value-widening": "off",
    "quality/no-unknown-returns": "off",
    "quality/no-array-filter-map": "off",
    "quality/no-reflect-get": "off",
    "@nkzw/no-instanceof": "off",
    "@nkzw/require-use-effect-arguments": "off",
    // shadcn/ui files and vi.spyOn on a module need `import * as`.
    "import/no-namespace": "off",
    // Casts follow AGENTS.md (last resort, with a why); the core ratchet below blocks new ones.
    "typescript/no-unsafe-type-assertion": "off",
    "quality/no-chained-type-assertions": "off",
    // Test style: assertions live in shared helpers, property loops branch on cases, and outer variables capture hook values.
    "vitest/expect-expect": "off",
    "vitest/no-conditional-expect": "off",
    "vitest/require-mock-type-parameters": "off",
    "vitest/require-to-throw-message": "off",
    "react/globals": "off",
    "react/button-has-type": "off",
    // An arrow executor such as (resolve) => setTimeout(resolve) returns a value nothing reads.
    "no-promise-executor-return": "off",
    // `return void call()` discards a value on purpose.
    "typescript/no-meaningless-void-operator": "off",
    // The grid, listbox and menus are ARIA composite widgets with roving focus on the root; these per-element rules misfire on that pattern.
    "jsx-a11y/prefer-tag-over-role": "off",
    "jsx-a11y/label-has-associated-control": "off",
    "jsx-a11y/control-has-associated-label": "off",
    "jsx-a11y/click-events-have-key-events": "off",
    "jsx-a11y/no-autofocus": "off",
    "jsx-a11y/no-noninteractive-tabindex": "off",
    "jsx-a11y/no-noninteractive-element-to-interactive-role": "off",
    "jsx-a11y/no-noninteractive-element-interactions": "off",
    "jsx-a11y/interactive-supports-focus": "off",
    "jsx-a11y/no-redundant-roles": "off",
    "jsx-a11y/role-supports-aria-props": "off",
    "jsx-a11y/no-static-element-interactions": "off",
    "jsx-a11y/anchor-is-valid": "off",
    // React Compiler diagnostics; scripts/check-compiler-bailouts.mjs runs the real compiler against a reviewed baseline.
    "react/refs": "off",
    "react/immutability": "off",
    "react/set-state-in-effect": "off",
    "react/static-components": "off",
    "react/preserve-manual-memoization": "off",
    "react/purity": "off",
    "react/incompatible-library": "off",
    // Tests and demos: createElement passes children in props, demo copy uses plain quotes, one inline test component.
    "react/no-children-prop": "off",
    "react/no-unescaped-entities": "off",
    "react/display-name": "off",
    // Cell values are unknown by contract; String(value) is the documented text fallback.
    "typescript/no-base-to-string": "off",
    "typescript/restrict-template-expressions": "off",
    // `unknown | Promise<unknown>` documents that a consumer slot may be async.
    "typescript/no-redundant-type-constituents": "off",
    // `{}` is the empty default of the ExtraCellTypes map in the public column types.
    "typescript/no-empty-object-type": "off",
    // Accessors and cell types are closures typed with method signatures; destructuring them is the hot-path idiom.
    "typescript/unbound-method": "off",
    // Only tests and scripts: navigator stubs, code-point splits, and sorts of id strings (tsgolint ignores ignoreStringArrays).
    "typescript/no-misused-spread": "off",
    "typescript/require-array-sort-compare": "off",
    // Dev-only warnings in the registry (as AG Grid and MUI give) and CLI output in scripts are deliberate.
    "no-console": "off",
    // The flagged lists hold 2 to 10 entries; includes() reads plainer and is as fast.
    "unicorn/prefer-set-has": "off",
    // Test titles come from case tables, and shared helper functions call expect.
    "vitest/valid-title": "off",
    "vitest/no-standalone-expect": "off",
    // It flags React state setters called inside then() in the demos.
    "promise/no-callback-in-promise": "off",
    // `value !== value` is the NaN test in the hot sort and filter paths.
    "no-self-compare": "off",
    // Allowlist: real classes the linter's Tailwind worker cannot verify (external CSS or test
    // fixtures) — each one is generated by a library/theme, not a typo:
    // not-prose (tailwindcss typography, loaded via fumadocs), toaster (sonner CSS),
    // auto-type-table (fumadocs-typescript CSS), rdg-light (react-data-grid CSS),
    // inset-*-start-0 (genuine Tailwind v4 logical utilities, unknown to the linter's grammar),
    // my-custom-class (merge-behavior fixture in data-grid.test.tsx).
    "shadcn/no-unknown-classes": [
      "error",
      {
        "allow": [
          "not-prose",
          "toaster",
          "auto-type-table",
          "rdg-light",
          "inset-block-start-0",
          "inset-inline-start-0",
          "my-custom-class"
        ]
      }
    ],
    "shadcn/no-raw-colors": "error",
    // Layout (margin/width/position) is free; appearance must come from the component's
    // sizes/variants. DataGrid* components forward className via cn() by design, so they
    // intentionally accept restyling (demos rely on e.g. "rounded-none border-none").
    "shadcn/no-restyle": [
      "error",
      {
        "allow": ["layout"],
        "contracts": [
          {
            "pattern": "^DataGrid",
            "allow": ["layout", "color", "typography", "spacing", "shape", "effects", "motion"]
          }
        ]
      }
    ]
  },
  "settings": {
    "shadcn": {
      // ui: components.json aliases.ui; componentImports: gridcn registry components
      "ui": "@/components/ui",
      "componentImports": ["^@/registry(/|$)"]
    }
  },
  "overrides": [
    {
      // The preset turns these off for TypeScript, but tsc does not check descriptor setters or report unreachable code as an error.
      "files": ["**/*.{ts,tsx,mts,cts}"],
      "rules": { "no-setter-return": "error", "no-unreachable": "error", "no-unsafe-negation": "error" }
    },
    // Shipped source: optional properties accept undefined for consumers with exactOptionalPropertyTypes.
    {
      "files": [
        "registry/default/blocks/**/*.ts",
        "registry/default/blocks/**/*.tsx",
        "registry/default/hooks/**/*.ts",
        "registry/default/lib/**/*.ts"
      ],
      "rules": { "gridcn/optional-undefined": "error" }
    },
    // The core has no non-null assertion and no `any` outside the two erasure aliases in store/types.ts; no file outside the list below may gain a type assertion.
    {
      "files": ["registry/default/blocks/data-grid/**/*.ts", "registry/default/blocks/data-grid/**/*.tsx"],
      "rules": { "typescript/no-non-null-assertion": "error", "typescript/no-explicit-any": "error", "typescript/consistent-type-assertions": ["error", { "assertionStyle": "never" }] }
    },
    // Ratchet: a core file not listed here may not add a type assertion. Drop a file once its last cast goes.
    {
      "files": [
        "registry/default/blocks/data-grid/aggregate.ts",
        "registry/default/blocks/data-grid/cell-types/capabilities.ts",
        "registry/default/blocks/data-grid/cell-types/choice-chip.tsx",
        "registry/default/blocks/data-grid/cell-types/date-calendar.tsx",
        "registry/default/blocks/data-grid/cell-types/date.tsx",
        "registry/default/blocks/data-grid/cell-types/number.tsx",
        "registry/default/blocks/data-grid/cell-types/select.tsx",
        "registry/default/blocks/data-grid/cell.tsx",
        "registry/default/blocks/data-grid/clipboard/use-grid-clipboard.ts",
        "registry/default/blocks/data-grid/columns/column-format-helpers.ts",
        "registry/default/blocks/data-grid/columns/column-groups.ts",
        "registry/default/blocks/data-grid/columns/column-helpers.ts",
        "registry/default/blocks/data-grid/columns/legacy-filter-keys.ts",
        "registry/default/blocks/data-grid/data-grid.tsx",
        "registry/default/blocks/data-grid/interaction/history.ts",
        "registry/default/blocks/data-grid/interaction/rollback.ts",
        "registry/default/blocks/data-grid/interaction/use-cell-editor.ts",
        "registry/default/blocks/data-grid/keyboard/default-keymap.ts",
        "registry/default/blocks/data-grid/keyboard/global-shortcuts.ts",
        "registry/default/blocks/data-grid/keyboard/key-syntax.ts",
        "registry/default/blocks/data-grid/keyboard/match-keymap.ts",
        "registry/default/blocks/data-grid/keyboard/platform.ts",
        "registry/default/blocks/data-grid/labels.ts",
        "registry/default/blocks/data-grid/lib/typed.ts",
        "registry/default/blocks/data-grid/root.tsx",
        "registry/default/blocks/data-grid/rows/marker-cell.tsx",
        "registry/default/blocks/data-grid/rows/use-row-reorder.ts",
        "registry/default/blocks/data-grid/sort-filter/build-group-view.ts",
        "registry/default/blocks/data-grid/sort-filter/build-view-index.ts",
        "registry/default/blocks/data-grid/sort-filter/builtin-sort-keys.ts",
        "registry/default/blocks/data-grid/sort-filter/filter-tree.ts",
        "registry/default/blocks/data-grid/sort-filter/incremental-view-index.ts",
        "registry/default/blocks/data-grid/sort-filter/matches-filter.ts",
        "registry/default/blocks/data-grid/store/api.ts",
        "registry/default/blocks/data-grid/store/compute.ts",
        "registry/default/blocks/data-grid/store/create-store.ts",
        "registry/default/blocks/data-grid/store/data-write.ts",
        "registry/default/blocks/data-grid/store/default-column.ts",
        "registry/default/blocks/data-grid/store/feature-slots.ts",
        "registry/default/blocks/data-grid/store/group-actions.ts",
        "registry/default/blocks/data-grid/store/group-patch.ts",
        "registry/default/blocks/data-grid/store/group-readers.ts",
        "registry/default/blocks/data-grid/store/group-state.ts",
        "registry/default/blocks/data-grid/store/group-sync.ts",
        "registry/default/blocks/data-grid/store/group-view.ts",
        "registry/default/blocks/data-grid/store/hooks.ts",
        "registry/default/blocks/data-grid/store/internal-actions.ts",
        "registry/default/blocks/data-grid/store/pivot-view.ts",
        "registry/default/blocks/data-grid/store/plugins.ts",
        "registry/default/blocks/data-grid/store/provider.tsx",
        "registry/default/blocks/data-grid/store/row-validation.ts",
        "registry/default/blocks/data-grid/store/selection-state.ts",
        "registry/default/blocks/data-grid/store/server-group-view.ts",
        "registry/default/blocks/data-grid/store/server-wiring.ts",
        "registry/default/blocks/data-grid/store/stable-labels.ts",
        "registry/default/blocks/data-grid/store/sync-props.ts",
        "registry/default/blocks/data-grid/store/text-accessor.ts",
        "registry/default/blocks/data-grid/store/tree-checks.ts",
        "registry/default/blocks/data-grid/store/types.ts",
        "registry/default/blocks/data-grid/store/view-rows.ts",
        "registry/default/blocks/data-grid/store/write-ack.ts",
        "registry/default/blocks/data-grid/types.ts",
        "registry/default/blocks/data-grid/validation/validate-cell.ts"
      ],
      "rules": { "typescript/consistent-type-assertions": "off" }
    },
    {
      "files": ["tests/**", "registry/**/test/**", "registry/**/*.test.*", "registry/**/*.type-test.*", "registry/**/*.test-helper.*", "registry/**/*.bench.*"],
      "rules": { "gridcn/optional-undefined": "off", "typescript/no-non-null-assertion": "off", "typescript/no-explicit-any": "warn", "typescript/consistent-type-assertions": "off" }
    },
    // gridcn blocks and examples compose ui primitives with deliberate classNames (borderless
    // cell inputs, menu padding, truncated values) — they ARE the design system's building
    // blocks, not consumers of it. @shadcn/lint's own setup doc recommends turning no-restyle
    // off inside a project's component directory for the same reason.
    {
      "files": ["registry/default/**"],
      "rules": { "shadcn/no-restyle": "off" }
    },
    // Stock shadcn/ui files that render their own primitives internally (CalendarDayButton, InputGroupInput
    // renders <Button>, InputGroupButton renders <Button>, InputGroupInput renders <Input>, sub-menus render their own Content). Rewriting them would fork the
    // vendor markup and change the design; the linter's setup doc recommends no-restyle off
    // inside the component directory. The other components/ui files stay fully checked.
    {
      "files": [
        "components/ui/calendar.tsx",
        "components/ui/dropdown-menu.tsx",
        "components/ui/context-menu.tsx",
        "components/ui/input-group.tsx"
      ],
      "rules": { "shadcn/no-restyle": "off" }
    },
    {
      // A sync act() returns a thenable nobody awaits; browser tests, where an un-awaited render breaks the file, stay checked below.
      "files": ["**/*.test.ts", "**/*.test.tsx", "**/*.type-test.ts"],
      "rules": { "typescript/no-floating-promises": "off" }
    },
    {
      // Tests await sync helpers between steps; dropping the await changes microtask timing.
      "files": ["**/*.test.ts", "**/*.test.tsx"],
      "rules": { "typescript/await-thenable": "off" }
    },
    {
      // Tests pass rejecting async callbacks to void slots to prove the grid isolates them.
      "files": ["**/*.test.ts", "**/*.test.tsx"],
      "rules": { "typescript/no-misused-promises": "off" }
    },
    {
      // Type tests never run; renderHook callbacks pick one hook per case and keep it for life.
      "files": ["**/*.test.ts", "**/*.test.tsx", "**/*.type-test.ts"],
      "rules": { "react-hooks/rules-of-hooks": "off" }
    },
    {
      // vitest and testing-library typings return `any` by design.
      "files": ["**/*.test.ts", "**/*.test.tsx"],
      "rules": {
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-argument": "off"
      }
    },
    {
      // An un-awaited render/unmount in a browser test overlaps React act() scopes and breaks every later test in the file.
      "files": ["registry/**/*.browser.test.tsx"],
      "rules": {
        "typescript/no-floating-promises": "error"
      }
    },
    {
      // JavaScript cannot annotate a catch callback parameter as unknown.
      "files": ["**/*.{js,mjs,cjs}"],
      "rules": { "typescript/use-unknown-in-catch-callback-variable": "off" }
    },
    {
      // Benchmark and row-op files were out of scope for the lint migration; each has one redundant cast left.
      "files": ["app/benchmark/**", "registry/default/blocks/data-grid/test/row-ops-editing.browser.test.tsx"],
      "rules": {
        "typescript/no-unnecessary-type-assertion": "off"
      }
    }
  ],
  "ignorePatterns": [
    ...cloudflare.ignorePatterns,
    "**/worktrees/**",
    ".next/**",
    "out/**",
    "dist/**",
    "coverage/**",
    "public/**",
    ".source/**",
    "references/**",
    "tests/server-query/prisma/generated/**",
    "*.tsbuildinfo"
  ]
});
