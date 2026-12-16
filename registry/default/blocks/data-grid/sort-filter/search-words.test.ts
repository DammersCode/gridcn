import { describe, expect, it } from "vitest";
import { createWordMatchers, findSearchMatches, searchWords, type CellAccessor } from ".";

const rows = [
  { name: "Ada Lovelace", city: "London" },
  { name: "Ada Byron", city: "Paris" },
  { name: "Bob", city: "London" },
  { name: "Cy Twombly", city: "New York" },
];
const accessor: CellAccessor = { getText: (row, columnId) => (rows[row] as Record<string, string>)[columnId] ?? "" };
const hits = (search: string, options?: { byWord?: boolean; wholeCell?: boolean }, max?: number) => findSearchMatches(rows.length, accessor, search, ["name", "city"], max, options).map((m) => `${m.row}:${m.columnId}`);

describe("searchWords", () => {
  it.each([
    ["ada  london", ["ada", "london"]],
    ['"new york" cy', ["new york", "cy"]],
    ['  "  " x', ["x"]],
    ['"open phrase', ['"open', "phrase"]],
    ["   ", []],
    ["“red apple” pie", ["red apple", "pie"]],
    ["”röd äpple” paj", ["röd äpple", "paj"]],
    ["„rote Äpfel“ kuchen", ["rote Äpfel", "kuchen"]],
    ["«pomme rouge» tarte", ["pomme rouge", "tarte"]],
    ["「赤い林檎」 パイ", ["赤い林檎", "パイ"]],
    ["«a «b c»", ["«a", "b c"]],
    ["ada london ada", ["ada", "london"]],
  ])("splits %j into %j", (search, words) => {
    expect(searchWords(search)).toEqual(words);
  });

  it("keeps the first 32 distinct words", () => {
    const words = searchWords(Array.from({ length: 40 }, (_, i) => `w${i}`).join(" "));
    expect(words).toHaveLength(32);
    expect(words.at(-1)).toBe("w31");
  });
});

describe("a search of several words", () => {
  it("keeps a row only when every word matches some cell, and marks the cells of every word", () => {
    expect(hits("ada london")).toEqual(["0:name", "0:city"]);
  });

  it("lets two words match the same cell", () => {
    expect(hits("ada lovelace")).toEqual(["0:name"]);
  });

  it("keeps a quoted phrase as one word", () => {
    expect(hits('"new york"')).toEqual(["3:city"]);
    expect(hits("new york")).toEqual(["3:city"]);
    expect(hits('"york new"')).toEqual([]);
  });

  it("matches no row when one word matches nothing", () => {
    expect(hits("ada tokyo")).toEqual([]);
  });

  it("wholeCell compares each word with a whole cell", () => {
    expect(hits("bob london", { wholeCell: true })).toEqual(["2:name", "2:city"]);
  });

  it("byWord: false matches the whole text as one word", () => {
    expect(hits("ada london", { byWord: false })).toEqual([]);
    expect(hits("ada lov", { byWord: false })).toEqual(["0:name"]);
  });

  it("stops at the cap", () => {
    expect(hits("ada london", undefined, 1)).toEqual(["0:name"]);
  });

  it("gives no matchers for a blank search", () => {
    expect(createWordMatchers("  ")).toBeNull();
  });
});
