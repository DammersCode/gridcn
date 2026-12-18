import { describe, it, expect } from "vitest";
import { DEFAULT_LABELS, defaultLabelsFor, deepMergeLabels, mergeLabelLayers, type DataGridLabels } from "./labels";
import { MAX_VIEWS } from "../data-grid-views/view-state";

/** Recursively walks every leaf of {@link DEFAULT_LABELS}, asserting it's a non-empty string or a function. */
function walkLeaves(value: unknown, path: string, onLeaf: (path: string, leaf: unknown) => void): void {
  if (typeof value === "function" || typeof value === "string") {
    onLeaf(path, value);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) walkLeaves(child, `${path}.${key}`, onLeaf);
    return;
  }
  onLeaf(path, value);
}

describe("DEFAULT_LABELS", () => {
  it("every leaf is a non-empty string or a function (no missing/blank defaults)", () => {
    walkLeaves(DEFAULT_LABELS, "labels", (path, leaf) => {
      const ok = typeof leaf === "function" || (typeof leaf === "string" && leaf.length > 0);
      expect(ok, `${path} should be a non-empty string or function, got ${JSON.stringify(leaf)}`).toBe(true);
    });
  });

  it("context menu declares only the count-aware row labels the menu reads", () => {
    expect(DEFAULT_LABELS.contextMenu).not.toHaveProperty("deleteRow");
    expect(DEFAULT_LABELS.contextMenu).not.toHaveProperty("duplicateRow");
  });

  it("names a nameless imported view Imported view", () => {
    expect(DEFAULT_LABELS.views.importedName).toBe("Imported view");
  });

  it("names the header menu move items Move start and Move end", () => {
    expect(DEFAULT_LABELS.contextMenu.moveTowardStart).toBe("Move start");
    expect(DEFAULT_LABELS.contextMenu.moveTowardEnd).toBe("Move end");
  });

  it("interpolated function labels are callable and return non-empty strings", () => {
    expect(DEFAULT_LABELS.toolbar.searchMatches(3, 17)).toBe("3/17");
    expect(DEFAULT_LABELS.toolbar.searchMatchesCapped(1)).toBe("1/1,000+");
    expect(DEFAULT_LABELS.contextMenu.duplicateRows(1)).toBe("Duplicate row");
    expect(DEFAULT_LABELS.contextMenu.duplicateRows(3)).toBe("Duplicate rows");
    expect(DEFAULT_LABELS.contextMenu.deleteRows(1)).toBe("Delete row");
    expect(DEFAULT_LABELS.contextMenu.deleteRows(3)).toBe("Delete rows");
    expect(DEFAULT_LABELS.contextMenu.columnMenuAriaLabel("Name")).toBe("Name column menu");
    expect(DEFAULT_LABELS.markers.selectRow(4)).toBe("Select row 4");
    expect(DEFAULT_LABELS.statusBar.hiddenChecked(3)).toBe("(plus 3 hidden checked rows)");
    expect(DEFAULT_LABELS.statusBar.hiddenCheckedOnly(3)).toBe("3 hidden checked rows");
    expect(DEFAULT_LABELS.statusBar.hiddenCheckedOnly(1)).toBe("1 hidden checked row");
    expect(DEFAULT_LABELS.toolbar.filterValueAnyOfSummary(0)).toBe("Any value");
    expect(DEFAULT_LABELS.toolbar.filterValueAnyOfSummary(2)).toBe("2 selected");
    expect(DEFAULT_LABELS.toolbar.filterReorderAnnouncement("Name", 2, 3)).toBe("Name filter moved to position 2 of 3");
    expect(DEFAULT_LABELS.toolbar.headerFilterAriaLabel("Name", false)).toBe("Filter Name");
    expect(DEFAULT_LABELS.toolbar.headerFilterAriaLabel("Name", true)).toBe("Filter Name, filtered");
    expect(DEFAULT_LABELS.toolbar.headerFilterLoadedRowsOnly).toBe("From loaded rows");
    expect(DEFAULT_LABELS.toolbar.headerFilterSelectedCount(2, 5)).toBe("2 of 5 selected");
    expect(DEFAULT_LABELS.toolbar.headerFilterTooManySelected(1000)).toBe("Too many values selected. Select at most 1,000.");
    expect(DEFAULT_LABELS.toolbar.headerFilterCapped(1000)).toBe("Showing the first 1,000 values. Type to narrow the list.");
    expect(DEFAULT_LABELS.sort.sortReorderAnnouncement("Age", 1, 4)).toBe("Age sort moved to position 1 of 4");
    expect(DEFAULT_LABELS.io.columnFallback(3)).toBe("Column 3");
    expect(DEFAULT_LABELS.io.mapColumnAriaLabel("Email")).toBe('Map "Email" to grid column');
    expect(DEFAULT_LABELS.io.previewTruncated(50, 1000)).toBe("Showing 50 of 1,000 rows");
    expect(DEFAULT_LABELS.io.sheet).toBe("Sheet");
    expect(DEFAULT_LABELS.io.dropzoneDescription([".csv", ".xlsx"], "up to 50 MB")).toBe("Accepted types: .csv, .xlsx — up to 50 MB");
    expect(DEFAULT_LABELS.io.dropzoneDescription([], "up to 50 MB")).toBe("All file types accepted — up to 50 MB");
    expect(DEFAULT_LABELS.io.emptyDropzoneCaption("up to 50 MB")).toBe("No file chosen — up to 50 MB");
    expect(DEFAULT_LABELS.io.maxFileSize(50 * 1024 * 1024)).toBe("up to 50 MB");
    expect(DEFAULT_LABELS.io.maxFileSize(1536 * 1024)).toBe("up to 1.5 MB");
    expect(DEFAULT_LABELS.io.maxFileSize(512 * 1024)).toBe("up to 512 KB");
    expect(DEFAULT_LABELS.io.maxFileSize(800)).toBe("up to 800 B");
    expect(DEFAULT_LABELS.io.maxFileSize(3 * 1024 ** 4)).toBe("up to 3,072 GB");
    const german = defaultLabelsFor("de-DE");
    expect(german.io.maxFileSize(1536 * 1024)).toBe("up to 1,5 MB");
    expect(german.toolbar.searchMatches(1234, 12345)).toBe("1.234/12.345");
    expect(german.toolbar.searchMatchesCapped(5)).toBe("5/1.000+");
    expect(german.markers.reorderAnnouncement(12345, 1234, 12345)).toBe("Row 12.345 moved to position 1.234 of 12.345");
    expect(german.markers.selectRow(1234)).toBe("Select row 1.234");
    expect(german.io.columnFallback(1234)).toBe("Column 1.234");
    expect(DEFAULT_LABELS.io.importRejectedCells(1)).toBe("1 cell failed validation and was left empty.");
    expect(DEFAULT_LABELS.io.importRejectedCells(3)).toBe("3 cells failed validation and were left empty.");
  });
});

describe("detail labels", () => {
  it("names the text of a detail row whose renderDetail threw, and keeps it overridable", () => {
    expect(DEFAULT_LABELS.detail.error).toBe("Could not show this detail.");
    expect(deepMergeLabels(DEFAULT_LABELS, { detail: { error: "Fehler" } }).detail).toMatchObject({ error: "Fehler", panel: DEFAULT_LABELS.detail.panel });
  });

  it("announces a detail row that opened or closed with the name of its row", () => {
    expect(DEFAULT_LABELS.detail.opened("SO-1")).toBe("Detail of SO-1 opened");
    expect(DEFAULT_LABELS.detail.closed("SO-1")).toBe("Detail of SO-1 closed");
  });
});

describe("label layers", () => {
  it("an undefined override keeps the default instead of replacing it", () => {
    const merged = deepMergeLabels(DEFAULT_LABELS, { toolbar: { searchPlaceholder: undefined } });
    expect(merged.toolbar.searchPlaceholder).toBe(DEFAULT_LABELS.toolbar.searchPlaceholder);
  });

  it("ignores a __proto__ key of parsed labels, so the merge keeps its prototype", () => {
    const parsed = JSON.parse('{"__proto__": {"injected": "x"}, "grid": {"__proto__": {"injected": "y"}}}') as never;
    const deep = deepMergeLabels(DEFAULT_LABELS, parsed) as unknown as Record<string, Record<string, unknown>>;
    const flat = mergeLabelLayers<Record<string, unknown>>({ a: "1" }, parsed);
    expect([Object.getPrototypeOf(deep), Object.getPrototypeOf(deep["grid"]), Object.getPrototypeOf(flat)]).toEqual([Object.prototype, Object.prototype, Object.prototype]);
    expect([deep["injected"], deep["grid"]!["injected"], flat["injected"]]).toEqual([undefined, undefined, undefined]);
  });

  it("mergeLabelLayers skips undefined values and lets later layers win", () => {
    const merged = mergeLabelLayers<{ a: string; b: string }>({ a: "1", b: "2" }, { a: "x", b: undefined }, undefined, { b: "" });
    expect(merged).toEqual({ a: "x", b: "" });
  });

  it("the views default names the view limit", () => {
    expect(DEFAULT_LABELS.views.limit(MAX_VIEWS)).toContain(String(MAX_VIEWS));
    expect(defaultLabelsFor("de-DE").views.limit(1500)).toContain("1.500");
  });

  it("the views over-limit default names the limits it receives, in the grid locale", () => {
    const limits = { sorts: 64, filters: 64, filterGroups: 16, valueLength: 1000, listEntries: 1000, searchLength: 500, columnWidth: 10_000, layoutEntries: 1000 };
    expect(defaultLabelsFor("de-DE").views.overLimit("layout", limits)).toBe("The column layout is over a view limit: a column wider than 10.000 px or a layout list over 1.000 entries. Reset the layout to save the view.");
    expect(DEFAULT_LABELS.views.overLimit("sorts", { ...limits, sorts: 32 })).toBe("The sorts are over the view limit of 32. Remove one to save the view.");
  });

  it("the open-limit announcement fits a group, a tree parent, and a detail row", () => {
    expect(DEFAULT_LABELS.grouping.tooManyOpen).toBe("Too many rows to open.");
  });
});

describe("deepMergeLabels", () => {
  it("returns the base object unchanged when there's no override", () => {
    expect(deepMergeLabels(DEFAULT_LABELS, undefined)).toBe(DEFAULT_LABELS);
  });

  it("a key set to undefined keeps the default at every depth", () => {
    const merged = deepMergeLabels(DEFAULT_LABELS, { grid: { emptyState: undefined }, toolbar: { searchPlaceholder: undefined } });
    expect(merged.grid.emptyState).toBe(DEFAULT_LABELS.grid.emptyState);
    expect(merged.toolbar.searchPlaceholder).toBe(DEFAULT_LABELS.toolbar.searchPlaceholder);
  });

  it("an empty string still blanks a label", () => {
    expect(deepMergeLabels(DEFAULT_LABELS, { grid: { emptyState: "" } }).grid.emptyState).toBe("");
  });

  it("a partial override at a nested group keeps its untouched sibling keys", () => {
    const merged = deepMergeLabels(DEFAULT_LABELS, { toolbar: { searchPlaceholder: "Suchen…" } });
    expect(merged.toolbar.searchPlaceholder).toBe("Suchen…");
    // siblings in the same group survive untouched
    expect(merged.toolbar.filter).toBe(DEFAULT_LABELS.toolbar.filter);
    expect(merged.toolbar.addFilter).toBe(DEFAULT_LABELS.toolbar.addFilter);
    // untouched top-level groups survive untouched (by reference)
    expect(merged.contextMenu).toBe(DEFAULT_LABELS.contextMenu);
    expect(merged.keybindings).toBe(DEFAULT_LABELS.keybindings);
  });

  it("names the cancel action by what it does: clear the selection", () => {
    expect(DEFAULT_LABELS.keybindings.actions.cancel).toBe("Clear selection");
  });

  it("names group rows and tree parents in the expansion key labels", () => {
    const { toggleGroupRow, expandGroupRow, collapseGroupRow } = DEFAULT_LABELS.keybindings.actions;
    expect([toggleGroupRow, expandGroupRow, collapseGroupRow]).toEqual(["Open or close a group or parent row", "Open a group or parent row", "Close a group or parent row"]);
  });

  it("labels the find actions and keeps them overridable", () => {
    expect(DEFAULT_LABELS.keybindings.actions.openFind).toBe("Find");
    expect(DEFAULT_LABELS.keybindings.actions.openFindReplace).toBe("Find and replace");
    const merged = deepMergeLabels(DEFAULT_LABELS, { keybindings: { actions: { openFind: "Suchen" } } });
    expect(merged.keybindings.actions.openFind).toBe("Suchen");
    expect(merged.keybindings.actions.openFindReplace).toBe("Find and replace");
  });

  it("has an overridable findReplace.toggleReplace label", () => {
    expect(DEFAULT_LABELS.findReplace.toggleReplace).toBe("Toggle replace");
    const merged = deepMergeLabels(DEFAULT_LABELS, { findReplace: { toggleReplace: "Ersetzen umschalten" } });
    expect(merged.findReplace.toggleReplace).toBe("Ersetzen umschalten");
    expect(merged.findReplace.findLabel).toBe(DEFAULT_LABELS.findReplace.findLabel);
  });

  it("has overridable findReplace titles and status strings", () => {
    expect(DEFAULT_LABELS.findReplace.nextTitle).toBe("Next match (Enter)");
    expect(DEFAULT_LABELS.findReplace.previousTitle).toBe("Previous match (Shift+Enter)");
    expect(DEFAULT_LABELS.findReplace.typeToSearch).toBe("Type to search");
    expect(DEFAULT_LABELS.findReplace.noMatches).toBe("No results");
    expect(DEFAULT_LABELS.findReplace.position(2, 4, false)).toBe("2 of 4 cells");
    expect(DEFAULT_LABELS.findReplace.position(1, 1, false)).toBe("1 of 1 cell");
    expect(DEFAULT_LABELS.findReplace.position(1, 1, true)).toBe("1 of 1+ cells");
    const merged = deepMergeLabels(DEFAULT_LABELS, { findReplace: { nextTitle: "Weiter (Enter)", typeToSearch: "Suchbegriff eingeben" } });
    expect(merged.findReplace.nextTitle).toBe("Weiter (Enter)");
    expect(merged.findReplace.typeToSearch).toBe("Suchbegriff eingeben");
    expect(merged.findReplace.previousTitle).toBe(DEFAULT_LABELS.findReplace.previousTitle);
  });

  it("merges nested groups two levels deep (keybindings.categories)", () => {
    const merged = deepMergeLabels(DEFAULT_LABELS, { keybindings: { categories: { navigation: "Navigation (DE)" } } });
    expect(merged.keybindings.categories.navigation).toBe("Navigation (DE)");
    expect(merged.keybindings.categories.selection).toBe(DEFAULT_LABELS.keybindings.categories.selection);
    expect(merged.keybindings.title).toBe(DEFAULT_LABELS.keybindings.title);
  });

  it("replaces a function label wholesale rather than merging into it", () => {
    const customSearchMatches = (current: number, total: number) => `${current} of ${total}`;
    const merged = deepMergeLabels(DEFAULT_LABELS, { toolbar: { searchMatches: customSearchMatches } });
    expect(merged.toolbar.searchMatches).toBe(customSearchMatches);
    expect(merged.toolbar.searchMatches(2, 5)).toBe("2 of 5");
  });

  it("replaces the 3-arg reorder-announcement functions (filter and sort) wholesale, keeping siblings", () => {
    const customFilterAnnouncement = (column: string, position: number, total: number) => `${column} @ ${position}/${total}`;
    const customSortAnnouncement = (column: string, position: number, total: number) => `sort ${column} -> ${position} of ${total}`;
    const merged = deepMergeLabels(DEFAULT_LABELS, {
      toolbar: { filterReorderAnnouncement: customFilterAnnouncement },
      sort: { sortReorderAnnouncement: customSortAnnouncement },
    });
    expect(merged.toolbar.filterReorderAnnouncement).toBe(customFilterAnnouncement);
    expect(merged.toolbar.filterReorderAnnouncement("Name", 2, 3)).toBe("Name @ 2/3");
    expect(merged.sort.sortReorderAnnouncement).toBe(customSortAnnouncement);
    expect(merged.sort.sortReorderAnnouncement("Age", 1, 4)).toBe("sort Age -> 1 of 4");
    // untouched sibling keys in the same groups survive by reference
    expect(merged.toolbar.reorderFilterAriaLabel).toBe(DEFAULT_LABELS.toolbar.reorderFilterAriaLabel);
    expect(merged.sort.reorderSortAriaLabel).toBe(DEFAULT_LABELS.sort.reorderSortAriaLabel);
  });

  it("a full-object override replaces the whole group, not a merge", () => {
    const customFilterOperators: DataGridLabels["filterOperators"] = {
      contains: "x", notContains: "x", equals: "x", notEquals: "x",
      startsWith: "x", endsWith: "x", empty: "x", notEmpty: "x",
      gt: "x", gte: "x", lt: "x", lte: "x", isBetween: "x", isAnyOf: "x", isNoneOf: "x",
    };
    const merged = deepMergeLabels(DEFAULT_LABELS, { filterOperators: customFilterOperators });
    expect(merged.filterOperators).toEqual(customFilterOperators);
  });

  it("replaces wholesale when base is not a plain object (e.g. called directly on a leaf)", () => {
    expect(deepMergeLabels("base string" as never, "override string" as never)).toBe("override string");
  });

  it("never mutates the base object", () => {
    const snapshot: unknown = JSON.parse(JSON.stringify(DEFAULT_LABELS, (_key, value: unknown) => (typeof value === "function" ? "[fn]" : value)));
    deepMergeLabels(DEFAULT_LABELS, { toolbar: { searchPlaceholder: "changed" } });
    const after: unknown = JSON.parse(JSON.stringify(DEFAULT_LABELS, (_key, value: unknown) => (typeof value === "function" ? "[fn]" : value)));
    expect(after).toEqual(snapshot);
  });
});

describe("statusBar.allSelected", () => {
  it("reads the unknown size as null", () => {
    expect(DEFAULT_LABELS.statusBar.allSelected(null)).toBe("All matching rows are selected.");
    expect(DEFAULT_LABELS.statusBar.allSelected(1234)).toBe("All 1,234 selected.");
  });
});

describe("defaultLabelsFor", () => {
  it("shares one object across spellings of the same locale", () => {
    expect(defaultLabelsFor("de-de")).toBe(defaultLabelsFor("de-DE"));
  });

  it("falls back to the default labels for an invalid locale", () => {
    expect(defaultLabelsFor("not a locale!")).toBe(DEFAULT_LABELS);
  });

  it("bounds the cache so hostile locale strings cannot grow it", () => {
    const first = defaultLabelsFor("en-v0000");
    for (let i = 1; i <= 64; i++) defaultLabelsFor(`en-v${String(i).padStart(4, "0")}`);
    expect(defaultLabelsFor("en-v0000")).not.toBe(first);
  });
});
