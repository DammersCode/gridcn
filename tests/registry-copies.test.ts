import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// registry items without a dependency on each other ship their own copy of these files
const COPIES = [
  ["registry/default/blocks/data-grid-toolbar/sortable.tsx", "registry/default/blocks/data-grid-sort-list/sortable.tsx"],
  ["registry/default/blocks/data-grid/interaction/is-composing-key.ts", "registry/default/lib/is-composing-key.ts"],
] as const;

const text = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

describe("copied registry files", () => {
  it.each(COPIES)("%s and %s stay the same", (source, copy) => {
    expect(text(copy)).toBe(text(source));
  });
});
