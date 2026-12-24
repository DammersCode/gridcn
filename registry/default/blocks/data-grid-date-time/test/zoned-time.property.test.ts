import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { wallPartsOf } from "../zoned-time";

describe("wallPartsOf", () => {
  // the instants of an offset change: two in Berlin, two in Lord Howe, one in Sao Paulo, one in Kathmandu, and the LMT end of Amsterdam
  const changes: [string, string][] = [
    ["Europe/Berlin", "2026-03-29T01:00:00.000Z"],
    ["Europe/Berlin", "2026-10-25T01:00:00.000Z"],
    ["Australia/Lord_Howe", "2026-04-04T15:00:00.000Z"],
    ["Australia/Lord_Howe", "2026-10-03T15:30:00.000Z"],
    ["America/Sao_Paulo", "2018-11-04T03:00:00.000Z"],
    ["Asia/Kathmandu", "1985-12-31T18:30:00.000Z"],
    ["Europe/Amsterdam", "1937-06-30T23:40:28.000Z"],
  ];

  it.each(changes)("shows the clock of Intl on every read around the change of %s at %s, in any order", (timeZone, change) => {
    const clock = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    const at = Date.parse(change);
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.integer({ min: -90_000_000, max: 90_000_000 }), fc.integer({ min: -2_000, max: 2_000 })), { minLength: 1, maxLength: 40 }), (offsets) => {
        for (const offset of offsets) {
          const parts = Object.fromEntries(clock.formatToParts(at + offset).map((part) => [part.type, Number(part.value)]));
          const { year, month, day, hour, minute, second } = wallPartsOf(at + offset, timeZone);
          expect({ year, month, day, hour, minute, second }).toEqual({ year: parts["year"], month: parts["month"], day: parts["day"], hour: parts["hour"], minute: parts["minute"], second: parts["second"] });
        }
      }),
      { numRuns: 100 },
    );
  });
});
