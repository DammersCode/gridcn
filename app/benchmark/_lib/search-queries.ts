import { ADJECTIVES, NOUNS, ROLES } from "./dataset";

const WORDS: readonly string[] = [...ADJECTIVES, ...NOUNS, ...ROLES];
const LETTERS: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz"];

const pick = (items: readonly string[], random: () => number): string => items[Math.floor(random() * items.length)] ?? "";
const digits = (count: number, random: () => number) => Array.from({ length: count }, () => Math.floor(random() * 10)).join("");
const prefixes = (text: string) => Array.from({ length: text.length }, (_, i) => text.slice(0, i + 1));

/** One typed-in search after another: words, an id fragment, a date fragment, a miss, and a clear; random per run so no query can be tuned for. */
export function randomSearchSequence(random: () => number = Math.random): string[] {
  const word = pick(WORDS, random);
  const mixedCase = (text: string) => (random() < 0.5 ? text.toUpperCase() : text);
  const miss = Array.from({ length: 6 }, () => pick(LETTERS, random)).join("");
  return [
    ...prefixes(mixedCase(word)).slice(0, 4),
    word.slice(0, 2),
    ...prefixes(`user${digits(5, random)}`).slice(4),
    ...prefixes(`${2020 + Math.floor(random() * 5)}-${String(Math.floor(random() * 12) + 1).padStart(2, "0")}`).slice(3),
    pick(WORDS, random).slice(0, 2),
    miss,
    "",
  ];
}
