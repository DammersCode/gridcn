import { afterEach, describe, expect, it, vi } from "vitest";
import { buildViewIndex } from "./build-view-index";
import { presortForCollator } from "./collator-presort";
import { sortCollator, withSortLocale } from "./sort-collator";

const collator = sortCollator("en-US");

const FIRST = ["Anna", "ben", "CARLA", "Émile", "émile", "Zoë", "zoe", "Ångström", "naïve", "O'Neil", "Jörg", "jorg"];
const LAST = ["Smith", "Müller", "muller", "Núñez", "de la Cruz", "Van Dyk", "Černý", "x_y", "a-b"];

function latinTexts(): string[] {
  const texts = new Set<string>();
  for (let i = 0; i < 4000; i++) {
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
    texts.add(i % 3 === 0 ? `${name} ${(i * 7919) % 5003}` : i % 3 === 1 ? `item-${String((i * 31) % 997).padStart(i % 2 ? 4 : 1, "0")}` : name);
  }
  return [...texts];
}

describe("presortForCollator", () => {
  it("orders Latin names, punctuation, and digit runs the way the numeric collator does", () => {
    const texts = latinTexts();
    const order = presortForCollator(texts, collator);
    expect(order).not.toBeNull();
    const ordered = Array.from(order ?? [], (id) => texts[id] ?? "");
    const misordered = ordered.findIndex((text, i) => i > 0 && collator.compare(ordered[i - 1] ?? "", text) > 0);
    expect(misordered).toBe(-1);
    expect([...(order ?? [])].sort((a, b) => a - b)).toEqual(texts.map((_, id) => id));
  });

  it("orders digit runs by value, ignoring leading zeros", () => {
    const texts = ["a10", "a9", "a010", "a0", "a", "a00", "a1b", "a1"];
    const order = presortForCollator(texts, collator);
    expect(Array.from(order ?? [], (id) => texts[id])).toEqual(["a", "a0", "a00", "a1", "a1b", "a9", "a10", "a010"]);
  });

  it("declines a text with a character outside the rank table", () => {
    expect(presortForCollator(["abc", "Ω"], collator)).toBeNull();
  });
});

describe("the keyed text sort", () => {
  afterEach(() => vi.restoreAllMocks());

  it("calls the collator about once per distinct text, not n log n times", () => {
    const count = 20_000;
    const texts = Array.from({ length: count }, (_, i) => `item-${(i * 7919) % 1_000_003}`);
    const expected = [...texts].sort(sortCollator("en-GB").compare);
    const describeCompare = Object.getOwnPropertyDescriptor(Intl.Collator.prototype, "compare");
    const readCompare = describeCompare?.get;
    if (!readCompare) throw new Error("Intl.Collator.prototype.compare has no getter");
    let calls = 0;
    vi.spyOn(Intl.Collator.prototype, "compare", "get").mockImplementation(function (this: Intl.Collator) {
      const compare = readCompare.call(this) as Intl.Collator["compare"];
      return (a: string, b: string) => {
        calls++;
        return compare(a, b);
      };
    });
    const view = withSortLocale("en-GB", () => buildViewIndex(count, { getText: (rowIndex) => texts[rowIndex] ?? "" }, { sorts: [{ columnId: "item", direction: "asc" }], filters: [] }));
    expect(view.map((row) => texts[row])).toEqual(expected);
    // the rank table costs a few thousand calls once per collator; a comparison sort would cost about 280,000
    expect(calls).toBeLessThan(count * 2);
  });
});
