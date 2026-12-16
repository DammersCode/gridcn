import { describe, expect, it, vi } from "vitest";
import { nextDay, startOfLocalDay } from "../../data-grid-server-query/operands";
import { instantOfWall, startOfDay, wallPartsOf, type WallTime } from "../zoned-time";

const wall = (text: string): WallTime => {
  const [day = "", time = "00:00:00.000"] = text.split(" ");
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const [hms = "", ms = "0"] = time.split(".");
  const [hour = 0, minute = 0, second = 0] = hms.split(":").map(Number);
  return { year, month, day: date, hour, minute, second, millisecond: Number(ms) };
};

const iso = (ms: number) => new Date(ms).toISOString();

describe("instantOfWall", () => {
  it.each([
    ["Europe/Berlin", "2026-03-29 02:30", "2026-03-29T01:30:00.000Z"],
    ["Europe/Berlin", "2026-10-25 02:30", "2026-10-25T00:30:00.000Z"],
    ["Europe/Berlin", "2026-10-25 03:30", "2026-10-25T02:30:00.000Z"],
    ["Europe/Berlin", "2026-07-01 12:00", "2026-07-01T10:00:00.000Z"],
    ["America/New_York", "2026-03-08 02:30", "2026-03-08T07:30:00.000Z"],
    ["America/New_York", "2026-11-01 01:30", "2026-11-01T05:30:00.000Z"],
    ["Australia/Lord_Howe", "2026-10-04 02:15", "2026-10-03T15:45:00.000Z"],
    ["+05:30", "2026-01-01 00:00", "2025-12-31T18:30:00.000Z"],
    ["-03:00", "2026-01-01 23:59:59.999", "2026-01-02T02:59:59.999Z"],
    ["UTC", "2026-11-27 14:30:15.250", "2026-11-27T14:30:15.250Z"],
    ["UTC", "0000-01-01 00:00", "0000-01-01T00:00:00.000Z"],
    ["UTC", "0026-06-15 08:00", "0026-06-15T08:00:00.000Z"],
    ["Europe/Berlin", "1969-12-31 23:00", "1969-12-31T22:00:00.000Z"],
  ])("%s %s is %s", (zone, text, expected) => {
    expect(iso(instantOfWall(wall(text), zone))).toBe(expected);
  });

  it("keeps the offset of the replaced instant for a wall time that occurs twice", () => {
    const laterSide = Date.parse("2026-10-25T01:30:00.000Z");
    expect(iso(instantOfWall(wall("2026-10-25 02:45"), "Europe/Berlin", laterSide))).toBe("2026-10-25T01:45:00.000Z");
    expect(iso(instantOfWall(wall("2026-10-25 02:45"), "Europe/Berlin", Date.parse("2026-10-25T00:30:00.000Z")))).toBe("2026-10-25T00:45:00.000Z");
    expect(iso(instantOfWall(wall("2026-07-01 12:00"), "Europe/Berlin", laterSide))).toBe("2026-07-01T10:00:00.000Z");
    expect(iso(instantOfWall(wall("2026-03-29 02:30"), "Europe/Berlin", laterSide))).toBe("2026-03-29T01:30:00.000Z");
  });

  it("throws a RangeError for a zone Intl rejects", () => {
    expect(() => instantOfWall(wall("2026-01-01 00:00"), "Not/AZone")).toThrow(RangeError);
  });
});

describe("wallPartsOf", () => {
  it("reads the wall time with milliseconds, also for years below 100 and before 1970", () => {
    expect(wallPartsOf(Date.parse("2026-10-25T00:30:00.123Z"), "Europe/Berlin")).toEqual(wall("2026-10-25 02:30:00.123"));
    expect(wallPartsOf(Date.parse("2026-10-25T01:30:00.000Z"), "Europe/Berlin")).toEqual(wall("2026-10-25 02:30"));
    expect(wallPartsOf(Date.parse("0000-01-01T00:00:00.000Z"), "UTC")).toEqual(wall("0000-01-01 00:00"));
    expect(wallPartsOf(Date.parse("0026-06-15T08:00:00.000Z"), "+05:30")).toEqual(wall("0026-06-15 13:30"));
    expect(wallPartsOf(Date.parse("1969-12-31T23:59:59.999Z"), "America/New_York")).toEqual(wall("1969-12-31 18:59:59.999"));
  });

  it("reads UTC with the zero offset that Intl gives at every instant, without asking Intl", () => {
    const texts = ["0000-01-01T00:00:00.000Z", "0026-06-15T08:00:00.000Z", "1900-06-15T12:34:56.789Z", "1970-01-01T00:00:00.000Z", "2026-03-29T01:30:00.000Z", "9999-12-31T23:59:59.999Z"];
    const instants = texts.map(Date.parse);
    const utcOffset = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", timeZoneName: "longOffset", year: "numeric" });
    for (const ms of instants) expect(utcOffset.formatToParts(ms).find((part) => part.type === "timeZoneName")?.value).toMatch(/^GMT(?:[+-]00:00)?$/);
    const formatToParts = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    try {
      expect(instants.map((ms) => wallPartsOf(ms, "UTC"))).toEqual(texts.map((text) => wall(text.slice(0, 23).replace("T", " "))));
      expect(instants.map((ms) => instantOfWall(wallPartsOf(ms, "UTC"), "UTC"))).toEqual(instants);
      expect(formatToParts).not.toHaveBeenCalled();
    } finally {
      formatToParts.mockRestore();
    }
  });
});

describe("startOfDay", () => {
  it("starts a day with a gap at midnight at the transition", () => {
    expect(iso(startOfDay("2024-03-10", "America/Havana"))).toBe("2024-03-10T05:00:00.000Z");
    expect(iso(startOfDay("2026-03-29", "Europe/Berlin"))).toBe("2026-03-28T23:00:00.000Z");
  });

  it("starts a day the zone skips at the transition, an empty day", () => {
    // Samoa skipped 2011-12-30; the server's startOfLocalDay answers the start of 12-29 there.
    expect(iso(startOfDay("2011-12-30", "Pacific/Apia"))).toBe("2011-12-30T10:00:00.000Z");
    expect(iso(startOfDay("2011-12-31", "Pacific/Apia"))).toBe("2011-12-30T10:00:00.000Z");
  });

  it("equals the server's startOfLocalDay over a table of zones and days", () => {
    const zones = ["UTC", "Europe/Berlin", "America/New_York", "America/Havana", "America/Santiago", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Apia", "Asia/Tehran", "+05:30", "-09:30"];
    const days = ["2024-03-10", "2024-03-31", "2024-09-08", "2024-11-03", "2026-03-29", "2026-10-25", "2011-12-28", "2011-12-31", "1970-01-01", "1969-12-31", "2000-02-29"];
    for (const zone of zones) {
      for (const day of days) {
        expect(iso(startOfDay(day, zone)), `${zone} ${day}`).toBe(startOfLocalDay(day, zone));
        expect(iso(startOfDay(nextDay(day), zone)), `${zone} after ${day}`).toBe(startOfLocalDay(nextDay(day), zone));
      }
    }
  });
});
