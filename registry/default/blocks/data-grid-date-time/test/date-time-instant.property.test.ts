import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { instantMsOf } from "../date-time-model";

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const upTo = (max: number) => fc.integer({ min: 0, max });

describe("instantMsOf", () => {
  it("reads canonical text, real days and impossible ones, as it reads the same instant with an offset", () => {
    fc.assert(
      fc.property(upTo(9999), upTo(14), upTo(33), upTo(25), upTo(61), upTo(61), upTo(999), (year, month, day, hour, minute, second, ms) => {
        const text = `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}.${pad(ms, 3)}`;
        expect(instantMsOf(`${text}Z`)).toBe(instantMsOf(`${text}+00:00`));
      }),
      { numRuns: 5_000 },
    );
  });

  it("reads the canonical text of every instant back", () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.parse("0000-01-01T00:00:00.000Z"), max: Date.parse("9999-12-31T23:59:59.999Z") }), (ms) => {
        expect(instantMsOf(new Date(ms).toISOString())).toBe(ms);
      }),
      { numRuns: 5_000 },
    );
  });

  it.each(["2024-02-29T10:00:00.000Z", "2000-02-29T10:00:00.000Z", "0000-02-29T10:00:00.000Z"])("reads the leap day %s", (text) => {
    expect(instantMsOf(text)).toBe(Date.parse(text));
  });

  it.each(["2026-02-29T10:00:00.000Z", "1900-02-29T10:00:00.000Z", "2026-04-31T10:00:00.000Z", "2026-01-01T24:00:00.000Z", "2026-1-001T10:00:00.000Z"])("reads no instant from %s", (text) => {
    expect(instantMsOf(text)).toBeNaN();
  });
});
