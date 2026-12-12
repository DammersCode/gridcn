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

// Comments are stripped, so a JSDoc mention of a key is no read.
const codeOf = (path: string) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\/|(^|[^:"'`\\])\/\/.*$/gm, "$1");

const files = shippedSources(BLOCKS)
  .filter((file) => !/data-grid[\\/](labels|label-defaults)\.ts$/.test(file))
  .map(codeOf);

// Groups read by a computed key; the tests below check their keys against the key domain instead.
const INDEXED_GROUPS = new Set(["filterOperators", "keybindings.actions"]);
// Read through a group object handed to another file: pivot-columns.ts reads `labels.pivot`, date-calendar.tsx a Pick of `labels.grid`.
const PASSED_ON = new Set(["pivot.columnName", "pivot.empty", "pivot.value", "grid.calendarPreviousMonth", "grid.calendarNextMonth", "grid.calendarDay"]);
// Read by a key held in a string union: each key must stay in the union that indexes its group.
const STRING_KEYED: { group: string; file: string; union: RegExp; keys: string[] }[] = [
  { group: "keybindings.categories", file: "data-grid/types.ts", union: /type CommandGroup = .*/, keys: ["navigation", "selection", "editing", "clipboardFill", "history", "other"] },
  { group: "io", file: "data-grid-io/import-dialog.tsx", union: /DELIMITER_LABEL_KEYS: Record<CsvDelimiter, .*/, keys: ["delimiterComma", "delimiterSemicolon", "delimiterTab", "delimiterPipe"] },
  { group: "io", file: "data-grid-io/use-data-grid-import.ts", union: /type ImportErrorKey = .*/, keys: ["errorParseFailed", "errorNoRows", "errorUnsupportedExcelFormat", "errorFileTooLarge", "errorPartTooLarge", "errorTooManyCells"] },
  { group: "io", file: "data-grid-io/import-dialog.tsx", union: /type AppendBlock = .*/, keys: ["importNeedsOnImport", "importReadOnly"] },
  { group: "io", file: "data-grid-io/import-dialog.tsx", union: /useState<ImportErrorKey \| "importBuildFailed".*/, keys: ["importBuildFailed"] },
  { group: "statusBar", file: "data-grid-status-bar/status-bar.tsx", union: /type StatusBarAggregate = .*/, keys: ["count", "sum", "avg", "min", "max"] },
];
const STRING_KEYED_PATHS = STRING_KEYED.flatMap(({ group, keys }) => keys.map((key) => `${group}.${key}`));

// Read means `…labels….group.key`, `alias.key` with the alias bound to `…labels….group`, or `{ key } = …labels….group`.
function keysReadOf(group: string): Set<string> {
  const read = new Set<string>();
  const ofGroup = `[^;\\n]*(?:abels|ABELS)[^;\\n]*[.?]${group}\\b`;
  for (const text of files) {
    const bound = Array.from(text.matchAll(new RegExp(`(\\w+) = ${ofGroup}`, "g")), (m) => m[1]!);
    // `const { grid, detail } = useDataGridLabels()` binds the group name itself.
    const destructured = new RegExp(`\\{[^}]*\\b${group}\\b[^}]*\\}\\s*=[^;\\n]*(?:abels|ABELS)`).test(text) ? [group] : [];
    const aliases = [...bound, ...destructured].map((alias) => `(?<![\\w.])${alias}`);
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
      .filter((path) => !PASSED_ON.has(path) && !STRING_KEYED_PATHS.includes(path) && !isRead(path.split(".")));
    expect(unread).toEqual([]);
  });

  it("every label key read by a string stays in the union that indexes its group", () => {
    const missing = STRING_KEYED.flatMap(({ group, file, union, keys }) => {
      const line = union.exec(codeOf(join(BLOCKS, file)))?.[0] ?? "";
      return keys.filter((key) => !line.includes(`"${key}"`)).map((key) => `${group}.${key}`);
    });
    expect(missing).toEqual([]);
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
