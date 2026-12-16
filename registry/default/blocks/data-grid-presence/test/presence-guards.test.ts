import { describe, expect, it } from "vitest";
import { isPresenceHighlightEntry, isRowIdPresenceHighlight, isRowIdRangePresenceHighlight, type PresenceHighlightEntry } from "../data-grid-presence";

describe("presence guards on foreign JSON", () => {
  it("isPresenceHighlightEntry keeps the three forms and drops malformed entries", () => {
    expect(isPresenceHighlightEntry({ id: "a", color: "red", rowId: "r1", columnId: "c1" })).toBe(true);
    expect(isPresenceHighlightEntry({ id: "b", color: "red", rowIds: ["r1"], columnIds: ["c1"] })).toBe(true);
    expect(isPresenceHighlightEntry({ id: "c", color: "red", range: { x: 0, y: 0, width: 1, height: 1 } })).toBe(true);
    expect(isPresenceHighlightEntry({ id: "l", color: "red", label: "x".repeat(200), range: { x: 0, y: 0, width: 1, height: 1 } })).toBe(true);
    for (const bad of [null, 1, "x", [], { color: "red" }, { id: "d", rowId: "r1" }, { id: "e", rowIds: ["r1"], columnIds: [1] }, { id: "f", color: "red", range: { x: 0, y: 0, width: Number.NaN, height: 1 } }, { id: "g", color: 42, range: { x: 0, y: 0, width: 1, height: 1 } }, { id: "h", color: "red", label: 7, range: { x: 0, y: 0, width: 1, height: 1 } }]) {
      expect(isPresenceHighlightEntry(bad)).toBe(false);
    }
  });

  it("the form guards route on a non-empty rowId and a string rowIds array", () => {
    const foreign = (value: object): PresenceHighlightEntry => JSON.parse(JSON.stringify(value));
    expect(isRowIdPresenceHighlight(foreign({ id: "a", color: "red", rowId: "r1", columnId: "c1" }))).toBe(true);
    expect(isRowIdPresenceHighlight(foreign({ id: "a", color: "red", rowId: "", range: {} }))).toBe(false);
    expect(isRowIdPresenceHighlight(foreign({ id: "a", color: "red", rowId: null, range: {} }))).toBe(false);
    expect(isRowIdRangePresenceHighlight(foreign({ id: "a", color: "red", rowIds: ["r1"], columnIds: [] }))).toBe(true);
    expect(isRowIdRangePresenceHighlight(foreign({ id: "a", color: "red", rowIds: [1], columnIds: [] }))).toBe(false);
    expect(isRowIdPresenceHighlight(JSON.parse('"rowId"'))).toBe(false);
    expect(isRowIdRangePresenceHighlight(JSON.parse('"rowIds"'))).toBe(false);
  });
});
