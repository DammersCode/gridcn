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
// Read through a group object handed to another file: pivot-columns.ts reads `labels.pivot`, date-calendar.tsx a Pick of `labels.grid`.
const PASSED_ON = new Set(["pivot.columnName", "pivot.empty", "pivot.value", "grid.calendarPreviousMonth", "grid.calendarNextMonth", "grid.calendarDay"]);
// Read by a key held in a string union, so the key itself must appear quoted in the shipped source.
const STRING_KEYED = [
  ...["navigation", "selection", "editing", "clipboardFill", "history", "other"].map((key) => `keybindings.categories.${key}`),
  ...["delimiterComma", "delimiterSemicolon", "delimiterTab", "delimiterPipe", "errorNoRows", "errorUnsupportedExcelFormat", "errorFileTooLarge", "errorPartTooLarge", "errorTooManyCells", "importNeedsOnImport", "importReadOnly", "importBuildFailed"].map((key) => `io.${key}`),
  ...["count", "sum", "avg", "min", "max"].map((key) => `statusBar.${key}`),
];

// Read means `…abels….group.key`, `alias.key` with the alias bound to `…abels….group`, or `{ key } = …abels….group`.
function keysReadOf(group: string): Set<string> {
  const read = new Set<string>();
  const ofGroup = `[^;\\n]*abels[^;\\n]*[.?]${group}\\b`;
  for (const text of files) {
    const aliases = [
      ...Array.from(text.matchAll(new RegExp(`(\\w+) = ${ofGroup}`, "g")), (m) => m[1]!),
      ...(new RegExp(`\\{[^}]*\\b${group}\\b[^}]*\\}\\s*=[^;\\n]*abels`).test(text) ? [group] : []),
    ];
    const dotted = [`(?:abels|ABELS)\\w*(?:\\(\\))?\\)?\\??\\.${group}`, ...aliases].join("|");
    for (const m of text.matchAll(new RegExp(`(?<=(?:${dotted})\\??\\.)\\w+`, "g"))) read.add(m[0]);
    for (const m of text.matchAll(new RegExp(`\\{([^}]*)\\}\\s*=\\s*${ofGroup}`, "g"))) for (const word of m[1]!.match(/\w+/g) ?? []) read.add(word);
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
      .filter((path) => !PASSED_ON.has(path) && !STRING_KEYED.includes(path) && !isRead(path.split(".")));
    expect(unread).toEqual([]);
  });

  it("every label key read by a string names a key that the shipped source quotes", () => {
    const unquoted = STRING_KEYED.filter((path) => !files.some((text) => text.includes(`"${path.split(".").at(-1)}"`)));
    expect(unquoted).toEqual([]);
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
