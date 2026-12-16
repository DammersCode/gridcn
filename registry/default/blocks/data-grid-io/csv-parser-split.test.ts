import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const csv = (text: string) => new File([text], "rows.csv", { type: "text/csv" });

afterEach(() => {
  vi.doUnmock("papaparse");
  vi.resetModules();
});

describe("CSV parser bundle", () => {
  it("loads papaparse on the first CSV parse, so the import button ships no CSV parser", () => {
    const source = readFileSync(join(process.cwd(), "registry/default/blocks/data-grid-io/parse-import-file.ts"), "utf8");
    expect(source).not.toMatch(/^import (?!type )[^;]*["']papaparse["']/m);
    expect(source).toMatch(/import\(\s*["']papaparse["']\s*\)/);
  });

  it("a papaparse chunk that fails to load reaches the import error path", async () => {
    vi.resetModules();
    vi.doMock("papaparse", () => {
      throw new Error("Loading chunk papaparse failed");
    });
    const { parseImportFile } = await import("./parse-import-file");
    const { importErrorKey } = await import("./use-data-grid-import");
    const failure = await parseImportFile(csv("Name\nAda\n")).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).not.toBeNull();
    expect(importErrorKey(failure)).toBe("errorParseFailed");
  });
});
