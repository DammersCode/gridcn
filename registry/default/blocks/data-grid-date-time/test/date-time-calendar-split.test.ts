import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ITEM = join(process.cwd(), "registry/default/blocks/data-grid-date-time");

describe("date-time editor bundle", () => {
  it("loads the calendar on demand, so a grid without an open date-time editor ships no date picker", () => {
    for (const file of ["date-time-editor.tsx", "date-time-cell-type.tsx", "date-time-filter.ts", "date-time-model.ts", "zoned-time.ts", "data-grid-date-time.ts"]) {
      expect(readFileSync(join(ITEM, file), "utf8"), file).not.toMatch(/^import[^;]*["']@\/components\/ui\/calendar["']/m);
    }
    expect(readFileSync(join(ITEM, "date-time-editor.tsx"), "utf8")).toMatch(/import\(\s*["']\.\/date-time-calendar["']\s*\)/);
  });

  it("imports the calendar statically in the lazy sibling, so the shadcn CLI rewrites its alias", () => {
    expect(readFileSync(join(ITEM, "date-time-calendar.tsx"), "utf8")).toMatch(/^import \{ Calendar \} from "@\/components\/ui\/calendar";$/m);
    const registry = readFileSync(join(process.cwd(), "registry.json"), "utf8");
    expect(registry).toContain('"path": "registry/default/blocks/data-grid-date-time/date-time-calendar.tsx"');
  });
});
