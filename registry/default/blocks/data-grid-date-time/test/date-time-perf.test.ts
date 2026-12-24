import { describe, expect, it } from "vitest";
import { fastestRatio } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { dateTimeCellType } from "../data-grid-date-time";

const ROWS = 20_000;
const YEAR_MS = 365 * 86_400_000;
const instants = Array.from({ length: ROWS }, (_, i) => Date.UTC(2026, 0, 1) + ((i * 7919) % ROWS) * Math.floor(YEAR_MS / ROWS));

describe("dateTime perf", () => {
  it("sorts canonical text in under half the time of the same instants written with an offset", () => {
    const canonical = instants.map((ms) => new Date(ms).toISOString());
    const withOffset = canonical.map((text) => text.replace("Z", "+00:00"));
    const sort = (texts: string[]) => () => [...texts].sort((a, b) => dateTimeCellType.compare!(a, b, undefined));
    const { ratio } = fastestRatio(sort(canonical), sort(withOffset));
    expect(ratio).toBeLessThan(0.5);
  });
});
