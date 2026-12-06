import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";

type Detector = (values: readonly string[]) => { extrapolate: (index: number) => string } | null;

const page = readFileSync("content/docs/(build)/clipboard-undo/fill-handle.mdx", "utf8");
const sample = [...page.matchAll(/```tsx[^\n]*\n([\s\S]*?)```/g)].map((match) => match[1] ?? "").find((code) => code.includes("const detectDates"));
const source = sample?.slice(sample.indexOf("const ISO_DATE"), sample.indexOf("function MyGrid")) ?? "";
// oxlint-disable-next-line typescript/no-implied-eval -- the test runs the docs sample as written
const detectDates = new Function(`${transformSync(source, { loader: "ts" }).code}; return detectDates;`)() as Detector;

const fill = (values: string[], count: number) => {
  const series = detectDates(values);
  return series ? Array.from({ length: count }, (_, offset) => series.extrapolate(values.length + offset)) : null;
};

describe("fill-handle.mdx detectDates sample", () => {
  it("continues the documented daily series", () => {
    expect(fill(["2026-01-30", "2026-01-31"], 2)).toEqual(["2026-02-01", "2026-02-02"]);
  });

  it("copies a month step instead of continuing it with wrong days", () => {
    expect(fill(["2026-01-01", "2026-02-01"], 1)).toBeNull();
    expect(fill(["2026-01-31", "2026-02-28"], 1)).toBeNull();
  });
});
