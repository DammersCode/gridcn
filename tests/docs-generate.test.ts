import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (path: string) => readFileSync(`content/docs/${path}.mdx`, "utf8").replace(/\r\n/g, "\n");
const keyboard = () => page("(reference)/cheatsheets-messages/keyboard-shortcuts");
const MESSAGE_PAGES = ["index", "setup", "data", "grid-parts", "thrown-errors", "server", "addons", "shown-text"];
const messages = () => MESSAGE_PAGES.map((name) => page(`(reference)/cheatsheets-messages/messages/${name}`)).join("\n");
// The generator compiles the blocks with TypeScript: about 1 s alone, several seconds under a parallel run.
const GENERATOR_TIMEOUT_MS = 180_000;

describe("docs-generate check", { timeout: GENERATOR_TIMEOUT_MS }, () => {
  it("finds no stale page and no message without a row", () => {
    expect(() => execFileSync("node", ["scripts/docs-generate.mjs", "--check"], { stdio: "pipe" })).not.toThrow();
  });
});

describe("keyboard shortcuts page", () => {
  it("lists the default keys from the source", () => {
    expect(keyboard()).toContain("`Shift+Alt+Enter`");
    expect(keyboard()).not.toContain("`Ctrl+H`");
    expect(keyboard()).not.toContain("commitDown");
  });

  it("names the keymap of the shortcuts dialog", () => {
    expect(keyboard()).toMatch(/Open the shortcuts dialog \| `\?`[^\n]*\| `openKeybindings`/);
  });

  it("names the add-on of the toolbar search key", () => {
    expect(keyboard()).toMatch(/Focus the toolbar search[^\n]*`focusSearch`/);
    expect(keyboard()).toMatch(/Search | `Mod+F` with `DataGridSearch`\| `Mod\+F` with `DataGridSearch`/);
  });

  it("says that find and replace takes Mod+F from the toolbar search", () => {
    expect(keyboard()).toContain("the toolbar search loses `Mod+F`");
  });

  it("does not claim that Ctrl+F matches on macOS", () => {
    expect(keyboard()).not.toContain("Ctrl+F");
  });

  it("lists the find panel keys", () => {
    expect(keyboard()).toMatch(/Use the find panel/);
  });

  it("warns about Ctrl+Space on macOS and Windows", () => {
    expect(keyboard()).toContain("`Ctrl+Space`");
    expect(keyboard()).toMatch(/input source on macOS and toggle the IME on Windows/);
  });
});

describe("messages page", () => {
  it("has a row for the sort locale warnings of both props", () => {
    expect(messages()).toContain(String.raw`<sortLocale\|locale>`);
  });

  it("has a row for each new development warning", () => {
    for (const fragment of ["has only the default accessible name", "defaultData seeds the grid once", "has not settled after 30 seconds", "before the history plugin mounted", "build() found no grid", "nothing read pager"]) {
      expect(messages(), fragment).toContain(fragment);
    }
  });

  it("has a row for each tree and detail callback that throws", () => {
    for (const name of ["getParentId", "getRowHeight", "detailHeight", "hasDetail"]) expect(messages(), name).toContain(`${name} threw`);
  });

  it("has a row for a duplicate row id in a tree", () => {
    expect(messages()).toContain("getRowId returned one id for more than one row of the tree");
  });

  it("has a row for a duplicate row id outside a tree", () => {
    expect(messages()).toContain("so a write by that id changes only the first of those rows");
  });

  it("has a row for a detail toggle at the open id limit", () => {
    expect(messages()).toContain("so toggleDetail changed nothing");
  });

  it("gives every row an anchor", () => {
    const rows = messages().split("\n").filter((line) => line.startsWith("| <span id="));
    const ids = rows.map((row) => /^\| <span id="([^"]+)" \/>/.exec(row)?.[1]);
    expect(rows.length).toBeGreaterThan(100);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("names the last column of the shown text table by when it shows", () => {
    expect(messages()).toContain("| Message | When it shows | Page |");
  });

  it("has a row for each failure label", () => {
    for (const text of ["Could not read this value.", "rows that are not loaded yet", "the rows no longer exist", "failed validation and", "Showing the first values only."]) expect(messages(), text).toContain(text);
  });

  it("has a row for the rejected fetchRows error", () => {
    expect(messages()).toContain("fetchRows rejected");
  });

  it("has a row for each ServerSpecError reason", () => {
    for (const reason of ["cannot be sorted", "must follow groupBy in order", "nests groups deeper than", "holds more than <max> ids"]) expect(messages(), reason).toContain(reason);
  });

  it("drops the removed class function identity warnings", () => {
    expect(messages()).not.toContain("getRowClassName identity changed");
  });
});

describe("message scan", { timeout: GENERATOR_TIMEOUT_MS }, () => {
  const file = "registry/default/blocks/data-grid/store/create-store.ts";

  it("counts a const line that holds a message call, and skips a bare declaration", async () => {
    const { isMessageSite } = await import("../scripts/docs-generate.mjs");
    expect(isMessageSite(file, '  const warnDup = (id: string) => isTree() || warnStoreOnce("dup", `same id ${id}`);')).toBe(true);
    expect(isMessageSite(file, "export function warnDev(message: string): void {")).toBe(false);
  });

  it("counts a warnerOf(x)( call and a ServerSpecError throw", async () => {
    const { isMessageSite } = await import("../scripts/docs-generate.mjs");
    expect(isMessageSite(file, '    warnerOf(memory)("expanded depth", message);')).toBe(true);
    expect(isMessageSite("registry/default/blocks/data-grid-server/parse-server-spec.ts", '  throw new ServerSpecError("sorts", "must be an array");')).toBe(true);
  });

  it("does not let the next label cover a failure label", async () => {
    const { failureLabelAt } = await import("../scripts/docs-generate.mjs");
    const lines = ['      editorTextRejected: "Could not read this value.",', '      longTextTooLong: (max) => `Too long: max ${max}`,'];
    expect(failureLabelAt(lines, 0)).toEqual({ key: "editorTextRejected", window: lines[0] });
    const wrapped = ["      importFailed: (count) =>", "        `${count} rows failed`,"];
    expect(failureLabelAt(wrapped, 0)?.window).toBe(wrapped.join("\n"));
    const keys = ['  limit: (max) => "x",', '  refused: "x",', '  rowBusyHint: "x",', '  changedByOther: "x",', '  delimiter: "x",'].map((line) => failureLabelAt([line], 0)?.key);
    expect(keys).toEqual(["limit", "refused", "rowBusyHint", "changedByOther", undefined]);
    const limitKeys = ['  printTruncated: (printed, total) =>', '  approximate: (count) => `x`,'].map((line) => failureLabelAt([line], 0)?.key);
    expect(limitKeys).toEqual(["printTruncated", "approximate"]);
  });

  it("finds a label by its use as a state tooltip or title, whatever its key name", async () => {
    const { stateLabelUses } = await import("../scripts/docs-generate.mjs");
    const labelsOf = (src: string) => stateLabelUses(src).map((use: { label: string }) => use.label);
    expect(labelsOf("      tooltip: tree.held ? labels.grouping.heldOpen : undefined,")).toEqual(["grouping.heldOpen"]);
    expect(labelsOf("tooltip: blocked && !readOnly ? hint(labels.contextMenu.pasteBlocked) : undefined")).toEqual(["contextMenu.pasteBlocked"]);
    expect(labelsOf("tooltip: ok ? undefined : labels.contextMenu.rowActionReadOnly,")).toEqual(["contextMenu.rowActionReadOnly"]);
    expect(labelsOf("<Badge title={reasons && labels.io.invalidReasonsTitle(reasons)}>")).toEqual(["io.invalidReasonsTitle"]);
    expect(labelsOf("<Item tooltip={held ? labels.grouping.heldOpen : undefined} />")).toEqual(["grouping.heldOpen"]);
    expect(labelsOf("    confirmHint: undecidedCount > 0 ? labels.io.columnsNotMapped(undecidedCount) : null,")).toEqual(["io.columnsNotMapped"]);
    expect(labelsOf("  const tooltip = held\n    ? labels.grouping.heldOpen\n    : undefined;\n  run();")).toEqual(["grouping.heldOpen"]);
    expect(labelsOf("  const blockedTooltip = all ? labels.contextMenu.rowActionAllMatching : hidden ? labels.contextMenu.rowActionHiddenChecked : undefined;")).toEqual(["contextMenu.rowActionAllMatching", "contextMenu.rowActionHiddenChecked"]);
    expect(labelsOf("<b title={labels.io.close} aria-label={open ? labels.io.open : labels.io.shut} />")).toEqual([]);
    expect(labelsOf("title={selectedLabel ?? labels.io.chooseMapping}")).toEqual([]);
    expect(labelsOf("title={labels.findReplace.previousTitle} disabled={!canStep}")).toEqual([]);
    expect(stateLabelUses("a();\n  tooltip: held ? labels.grouping.heldOpen : undefined,")[0]?.line).toBe(2);
  });

  it("reads the key of a callback that prints as key threw", async () => {
    const { callbackKeyAt } = await import("../scripts/docs-generate.mjs");
    expect(callbackKeyAt('    reportColumnOnce(typeof grid === "object" ? grid : undefined, readOnly, column.id, "readOnly", error);')).toBe("readOnly");
    expect(callbackKeyAt('  const link = callOnce(href, "href", () => href(value), () => null);')).toBe("href");
    expect(callbackKeyAt("    reportOnce(storeApi, name, error);")).toBeNull();
  });
});

describe("props page", { timeout: GENERATOR_TIMEOUT_MS }, () => {
  it("reads the JSDoc of the named type, not the first member of that name", async () => {
    const { jsdocOf } = await import("../scripts/docs-generate.mjs");
    const file = "registry/default/blocks/data-grid/types.ts";
    expect(jsdocOf(file, "ColumnDef", "filter")).toContain("Filter capabilities of this column");
    expect(jsdocOf(file, "CellType", "filter")).toContain("Filter capabilities for this type");
  });

  it("routes a prop to its feature page only when the table entry is the generic all-props row", async () => {
    const { propTarget } = await import("../scripts/docs-generate.mjs");
    const generic = { url: "/docs/components-props/data-grid-props", anchor: "all-props" };
    const own = { url: "/docs/rows-pages-menus/pivot", anchor: "all-props" };
    const specific = { url: "/docs/components-props/data-grid-props", anchor: "rows-and-ids" };
    expect(propTarget(generic, "/docs/a", "/docs/f")).toEqual({ target: "/docs/a", viaFeaturePage: true });
    expect(propTarget(undefined, "/docs/a", "/docs/f")).toEqual({ target: "/docs/a", viaFeaturePage: true });
    expect(propTarget(own, "/docs/a", "/docs/f").target).toBe("/docs/rows-pages-menus/pivot#all-props");
    expect(propTarget(specific, "/docs/a", "/docs/f").viaFeaturePage).toBe(false);
    expect(propTarget(undefined, undefined, "/docs/f").target).toBe("/docs/f");
  });

  it("sets each default value in code font and keeps a thousands separator inside the value", async () => {
    const { codeDefault } = await import("../scripts/docs-generate.mjs");
    expect(codeDefault("Most cells. Default 200,000. `Infinity` lifts it.")).toBe("Most cells. Default `200,000`. `Infinity` lifts it.");
    expect(codeDefault("Sizes. Default 10, 25, 50, 100.")).toBe("Sizes. Default `10`, `25`, `50`, `100`.");
    expect(codeDefault("Wait. Default 200, then commit.")).toBe("Wait. Default `200`, then commit.");
    expect(codeDefault("Flag. Default true.")).toBe("Flag. Default `true`.");
  });

  it("links every provider prop of props-z to a page other than the generic all-props table", () => {
    const page = readFileSync("content/docs/(reference)/cheatsheets-messages/props-z.mdx", "utf8");
    const provider = page.slice(page.indexOf("## Provider props"), page.indexOf("## Root props"));
    expect(provider.split("\n").filter((line) => line.includes("#all-props"))).toEqual([]);
  });

  it("flags a hand-written default that the JSDoc does not carry", async () => {
    const { driftedDefaults, docsMentioning } = await import("../scripts/docs-generate.mjs");
    expect(driftedDefaults("Waits. Default 200.", "Default 200.")).toEqual([]);
    expect(driftedDefaults("Waits. Default 300.", "Default 200.")).toEqual(["300"]);
    expect(driftedDefaults("Sizes. Default 10, 25, 50, 100.", "(default 10, 25, 50, 100)")).toEqual([]);
    expect(docsMentioning("x.ts", "wait", "/** Default 200. */\n  wait?: number;\n/** Other. */\n  other?: number;")).toContain("200");
  });

  it("writes a default as a code span", () => {
    const props = page("(reference)/cheatsheets-messages/props-z");
    expect(props).not.toMatch(/Default (true|false|\d)/);
  });
});

describe("terms page", () => {
  const terms = () => page("(learn)/terms-help/terms");
  const termRows = () => {
    const text = terms();
    const body = text.slice(text.indexOf("## Terms [#terms]"), text.indexOf("## Other words"));
    return body.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Term") && !line.startsWith("| ---"));
  };
  const termOf = (row: string) => row.split(" | ")[0]!.slice(2).replaceAll("`", "");

  it("lists the terms from A to Z", () => {
    const names = termRows().map(termOf);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("keeps the full meaning of a term", () => {
    expect(terms()).toContain("its `id` field, or the value that `getRowId` returns");
    expect(terms()).toContain("`useDataGridServerRows({ mode: \"scroll\", source: \"sequential\" })`");
  });

  it("writes an identifier term as code", () => {
    expect(termRows().map(termOf)).toContain("clearContents");
    expect(terms()).toMatch(/\| `clearContents` \|/);
    expect(terms()).toMatch(/\| `typeToReplace` \|/);
  });

  it("names a word for one term only", () => {
    const text = terms();
    const body = text.slice(text.indexOf("## Other words"), text.indexOf("## Search words"));
    const words = body.split("\n").filter((line) => line.startsWith("| `")).map((line) => line.split(" | ")[0]);
    expect(words.filter((word, i) => words.indexOf(word) !== i)).toEqual([]);
  });

  it("defines the sort locale, push verdict, soft rule, and blocking rule", () => {
    for (const term of ["sort locale", "push verdict", "soft rule", "blocking rule", "filter menu"]) expect(termRows().map(termOf), term).toContain(term);
  });

  it("says start side for the row marker", () => {
    expect(terms()).not.toContain("left edge");
  });
});

describe("task finder page", () => {
  const finder = () => page("(learn)/terms-help/task-finder");

  it("names the data intent as a task", () => {
    expect(finder()).toContain("## Load and save data [#data-fetching]");
  });

  it("offers row markers, the context menu, and keyboard navigation", () => {
    for (const text of ["Show row numbers, checkboxes, and drag handles", "Add a right-click menu to cells", "Move around the grid with the keyboard"]) expect(finder()).toContain(`[${text}]`);
  });

  it("gives every entry a task phrase, not the noun title of its page", () => {
    const entries = [...finder().split("## Related")[0]!.matchAll(/^- \[([^\]]+)\]\(/gm)].map((m) => m[1]!);
    const nouns = ["Sorting", "Filtering", "Quick search", "Find and replace", "URL state", "Saved views", "Validation", "Lookup cell", "Clipboard", "Fill handle", "Undo and redo", "Checked rows", "Column sizing", "Column visibility", "Row operations", "Pinned rows", "Client pagination", "Import", "Export", "Data modes", "Fetch cache"];
    expect(entries.length).toBeGreaterThan(40);
    expect(entries.filter((text) => nouns.includes(text))).toEqual([]);
  });
});

describe("exported types coverage", { timeout: GENERATOR_TIMEOUT_MS }, () => {
  it("reads type names from a barrel", async () => {
    const { exportedTypeNames } = await import("../scripts/docs-generate.mjs");
    const barrel = 'export type { A, B as C } from "./a";\nexport { x, type D } from "./b";\nexport type E = number;';
    expect(exportedTypeNames(barrel).sort()).toEqual(["A", "C", "D", "E"]);
  });

  it("names every exported type of the data-grid barrel on a docs page", () => {
    const types = page("(reference)/types-hooks/exported-types") + page("(reference)/types-hooks/layout-display-types");
    for (const name of ["ColumnPin", "ViewIndex", "CellPatch", "RowActionResult", "HeaderFilterRenderer"]) expect(types, name).toContain("`" + name);
  });
});

describe("hooks page", () => {
  const hooks = () => page("(reference)/cheatsheets-messages/hooks-z");

  it("is generated", () => {
    expect(hooks()).toContain("Generated by scripts/docs-generate.mjs");
  });

  it("lists useDataGridKeybindings and useDataGridRowOps", () => {
    expect(hooks()).toContain("| `useDataGridKeybindings` |");
    expect(hooks()).toContain("| `useDataGridRowOps` |");
  });

  it("names the source item of an add-on hook and says how to import it", () => {
    expect(hooks()).toContain("## Add-on hooks and factories");
    expect(hooks()).toContain("| Hook | Source | Purpose | Page |");
    expect(hooks()).toMatch(/\| `useDataGridHistory` \| `data-grid-history` \|/);
    expect(hooks()).toContain("Import an add-on hook from the barrel of its item");
  });
});

describe("options page", () => {
  it("reports a declared option that no row lists", async () => {
    const { missingOptionNames } = await import("../scripts/docs-generate.mjs");
    const groups = [{ title: "", intro: "", rows: [{ names: ["a"], owners: ["useThing"], page: "" }] }];
    expect(missingOptionNames("UseThingOptions", ["a", "b"], groups)).toEqual(["b"]);
    expect(missingOptionNames("OtherProps", ["a"], groups)).toEqual(["a"]);
  });

  const options = () => page("(reference)/cheatsheets-messages/options-z");

  it("is generated and lists one row per option from A to Z", () => {
    const text = options();
    expect(text).toContain("Generated by scripts/docs-generate.mjs");
    const body = text.slice(text.indexOf("## By name"), text.indexOf("## By add-on"));
    const names = [...body.matchAll(/^\| <span id="[^"]+" \/>`([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(100);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("keeps the view grouped by add-on", () => {
    expect(options()).toContain("## By add-on [#by-add-on]");
    expect(options()).toContain("### Server");
  });
});

describe("docs-generate write mode", { timeout: GENERATOR_TIMEOUT_MS }, () => {
  it("leaves current pages untouched, including CRLF checkouts", () => {
    const file = "content/docs/(reference)/cheatsheets-messages/messages/index.mdx";
    const original = readFileSync(file);
    const crlf = Buffer.from(original.toString("utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
    writeFileSync(file, crlf);
    try {
      execFileSync("node", ["scripts/docs-generate.mjs"], { stdio: "pipe" });
      expect(readFileSync(file).equals(crlf)).toBe(true);
    } finally {
      writeFileSync(file, original);
    }
  });
});

describe("options and actions pages", () => {
  const options = () => page("(reference)/cheatsheets-messages/options-z");
  const classNameRow = (owner: string) => options().split("\n").find((l) => l.includes(`id="classname-${owner.toLowerCase()}"`)) ?? "";

  it("describes each className with the element its own component styles", () => {
    expect(classNameRow("DataGridToolbar")).toContain("toolbar bar");
    expect(classNameRow("DataGridSearch")).toContain("search box wrapper");
    expect(classNameRow("DataGridContextMenu")).toContain("wraps the grid");
    expect(classNameRow("DataGridImportButton")).toContain("import button");
  });

  it("gives a row action that ends in At view row numbers, not a ViewCoord", () => {
    expect(page("(reference)/cheatsheets-messages/actions-z")).toMatch(/row action that ends in `At`[^.]*view row numbers/);
  });
});
