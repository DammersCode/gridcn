import { describe, expect, it } from "vitest";
import { dateTimeCellType, type DateTimeOptions } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { dateTimeDemoColumns } from "./data-grid-date-time-demo";

const optionsOf = (id: string) => (dateTimeDemoColumns.find((column) => column.id === id) as { options: DateTimeOptions }).options;

describe("date-time demo", () => {
  it("shows one instant as the pinned wall time of each column zone", () => {
    const at = "2026-03-29T00:30:00.000Z";
    expect(dateTimeCellType.toDisplayText!(at, optionsOf("berlin"))).toBe("29 Mar 2026, 01:30");
    expect(dateTimeCellType.toDisplayText!(at, optionsOf("newYork"))).toBe("Mar 28, 2026, 20:30");
  });

  it("stores the Berlin time that the spring-forward gap skips one hour later", () => {
    expect(dateTimeCellType.fromText("2026-03-29 02:30", optionsOf("berlin"))).toBe("2026-03-29T01:30:00.000Z");
  });
});
