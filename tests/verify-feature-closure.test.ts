import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyChunks, FEATURES } from "../scripts/verify-feature-closure.mjs";

const ENTRY = "registry/default/blocks/data-grid/data-grid.tsx";
const LAZY = "registry/default/blocks/data-grid/cell-types/date-calendar.tsx";
const OTHER = "registry/default/blocks/data-grid/cell-types/other-part.tsx";

type Output = { entryPoint?: string; inputs: Record<string, unknown>; imports: { path: string; kind: string }[] };
const output = (inputs: string[], imports: [string, string][] = [], entryPoint?: string): Output => ({
  ...(entryPoint ? { entryPoint } : {}),
  inputs: Object.fromEntries(inputs.map((input) => [input, {}])),
  imports: imports.map(([path, kind]) => ({ path, kind })),
});

describe("classifyChunks", () => {
  it("counts the entry and its static chunks as the first load, and accepts a listed import() chunk", () => {
    const outputs = {
      "out/data-grid.js": output([ENTRY], [["out/chunk-a.js", "import-statement"], ["out/date-calendar.js", "dynamic-import"]], ENTRY),
      "out/chunk-a.js": output(["registry/default/blocks/data-grid/root.tsx"]),
      "out/date-calendar.js": output([LAZY], [["out/chunk-a.js", "import-statement"]], LAZY),
    };
    const { firstLoad, problems } = classifyChunks(outputs, "out/data-grid.js", [LAZY]);
    expect([...firstLoad]).toEqual(["out/data-grid.js", "out/chunk-a.js"]);
    expect(problems).toEqual([]);
  });

  it("fails an import() chunk that LAZY_CHUNKS does not list", () => {
    const outputs = {
      "out/data-grid.js": output([ENTRY], [["out/other-part.js", "dynamic-import"]], ENTRY),
      "out/other-part.js": output([OTHER], [], OTHER),
    };
    expect(classifyChunks(outputs, "out/data-grid.js", []).problems).toEqual([`${OTHER} loads by import() but is not in LAZY_CHUNKS, so the budget does not see it`]);
  });

  it("fails a listed module that a static import puts in the first load", () => {
    const outputs = { "out/data-grid.js": output([ENTRY, LAZY], [], ENTRY) };
    expect(classifyChunks(outputs, "out/data-grid.js", [LAZY]).problems).toEqual([`${LAZY} must stay a dynamic-import chunk of its own; a static import puts it in the first load`]);
  });
});

describe("FEATURES", () => {
  it("names only files that exist, so a rename cannot untag a feature file", () => {
    const missing = Object.values(FEATURES).flat().filter((file) => !existsSync(`registry/default/blocks/data-grid/${file}`));
    expect(missing).toEqual([]);
  });
});
