import { describe, expect, it } from "vitest";
import { presortForCollator } from "./collator-presort";
import { sortCollator } from "./sort-collator";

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
