import { describe, expect, it } from "vitest";
import { aggregateRows, aggregateValues } from "./aggregate";

const early = new Date("2024-01-05T00:00:00Z");
const late = new Date("2024-09-30T00:00:00Z");

describe("min and max over dates", () => {
  it("give the earliest and latest Date, skipping invalid dates and text", () => {
    const values = [late, "plain text", new Date("nope"), early, null];
    expect(aggregateValues("min", values)).toEqual(early);
    expect(aggregateValues("max", values)).toEqual(late);
  });

  it("read dates the same way for group rows", () => {
    const values = [late, early];
    expect(aggregateRows("max", [0, 1], (row) => values[row])).toEqual(late);
  });

  it("keep numbers as numbers and leave sum, avg, and no dates alone", () => {
    expect(aggregateValues("max", [3, 9])).toBe(9);
    expect(aggregateValues("sum", [early, late])).toBeNull();
    expect(aggregateValues("min", [new Date("nope")])).toBeNull();
  });
});

describe("min and max over ISO date text", () => {
  it("give the earliest and latest text as written", () => {
    const values = ["2024-09-30", "2024-01-05", "not a date", "2024-03-01T10:00:00Z", ""];
    expect(aggregateValues("min", values)).toBe("2024-01-05");
    expect(aggregateValues("max", values)).toBe("2024-09-30");
  });

  it("skip date text for sum and for plain numeric text", () => {
    expect(aggregateValues("sum", ["2024-01-05"])).toBeNull();
    expect(aggregateValues("max", ["12", "7"])).toBeNull();
  });
});
