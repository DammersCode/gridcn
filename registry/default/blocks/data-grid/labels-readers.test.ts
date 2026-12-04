import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMPARISON_FILTER_OPERATORS, SET_FILTER_OPERATORS, TEXT_FILTER_OPERATORS } from "./cell-types/capabilities";
import { BUILTIN_ACTIONS } from "./keyboard/default-keymap";
import { DEFAULT_LABELS } from "./labels";

const BLOCKS = join(process.cwd(), "registry/default/blocks");

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|type-test)\./.test(entry.name) && !/[\\/]test[\\/]/.test(path) ? [path] : [];
  });
}

function leafPaths(value: object, prefix: string[] = []): string[][] {
  return Object.entries(value).flatMap(([key, child]) =>
    child !== null && typeof child === "object" ? leafPaths(child, [...prefix, key]) : [[...prefix, key]],
  );
}

const files = shippedSources(BLOCKS)
  .filter((file) => !/data-grid[\\/](labels|label-defaults)\.ts$/.test(file))
  .map((file) => readFileSync(file, "utf8"));

// Groups read by a computed key; the tests below check their keys against the key domain instead.
const INDEXED_GROUPS = new Set(["filterOperators", "keybindings.actions"]);
// Read through a group object handed to another file: pivot-columns.ts reads `labels.columnName` of `labels.pivot`.
const PASSED_ON = new Set(["pivot.columnName"]);

// Read means `group.key` or `alias.key` (alias bound to `….group`), `{ key } = ….group`, or `"key"` in a file that names the group.
function keysReadOf(group: string): Set<string> {
  const read = new Set<string>();
  for (const text of files) {
    if (!new RegExp(`\\b${group}\\b`).test(text)) continue;
    const aliases = [group, ...Array.from(text.matchAll(new RegExp(`(\\w+) = [^;\\n]*[.?]${group}\\b`, "g")), (m) => m[1]!)];
    for (const m of text.matchAll(new RegExp(`(?<=\\b(?:${aliases.join("|")})\\??\\.)\\w+`, "g"))) read.add(m[0]);
    for (const m of text.matchAll(new RegExp(`\\{([^}]*)\\}\\s*=\\s*[^;\\n]*\\.${group}\\b`, "g"))) for (const word of m[1]!.match(/\w+/g) ?? []) read.add(word);
    for (const m of text.matchAll(/["'](\w+)["']/g)) read.add(m[1]!);
  }
  return read;
}

const readsByGroup = new Map<string, Set<string>>();
function isRead(path: string[]): boolean {
  const group = path.at(-2)!;
  if (!readsByGroup.has(group)) readsByGroup.set(group, keysReadOf(group));
  return readsByGroup.get(group)!.has(path.at(-1)!);
}

describe("label readers", () => {
  it("every default label key has a reader in the shipped source", () => {
    const unread = leafPaths(DEFAULT_LABELS)
      .filter((path) => !INDEXED_GROUPS.has(path[0]!) && !INDEXED_GROUPS.has(path.slice(0, 2).join(".")))
      .map((path) => path.join("."))
      .filter((path) => !PASSED_ON.has(path) && !isRead(path.split(".")));
    expect(unread).toEqual([]);
  });

  it("filter operator labels name exactly the built-in operators", () => {
    const operators = [...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS];
    expect(Object.keys(DEFAULT_LABELS.filterOperators).sort()).toEqual([...new Set(operators)].sort());
  });

  it("keybinding action labels name only built-in actions or actions an add-on declares", () => {
    const declared = (action: string) => files.some((text) => new RegExp(`^\\s+${action}: true;$`, "m").test(text));
    const unknown = Object.keys(DEFAULT_LABELS.keybindings.actions).filter((action) => !BUILTIN_ACTIONS.includes(action as never) && !declared(action));
    expect(unknown).toEqual([]);
  });
});
