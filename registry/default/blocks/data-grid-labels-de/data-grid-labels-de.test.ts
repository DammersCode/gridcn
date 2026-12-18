import { describe, expect, it } from "vitest";
import { deDataGridLabels } from "./data-grid-labels-de";
import { DEFAULT_LABELS } from "@/registry/default/blocks/data-grid/labels";
import { DEFAULT_COMMENTS_LABELS, resolveCommentsLabels } from "@/registry/default/blocks/data-grid-comments/labels";
import { DEFAULT_LABELS as DEFAULT_LOOKUP_LABELS, resolveLookupLabels } from "@/registry/default/blocks/data-grid-lookup/lookup-model";
import { DEFAULT_LABELS as DEFAULT_MULTI_SELECT_LABELS } from "@/registry/default/blocks/data-grid-multi-select/multi-select-model";
import { DEFAULT_LABELS as DEFAULT_DATE_TIME_LABELS } from "@/registry/default/blocks/data-grid-date-time/date-time-model";
import { translatesRejectedCells } from "@/registry/default/blocks/data-grid-io/import-review";

const ENGLISH = { ...DEFAULT_LABELS, comments: DEFAULT_COMMENTS_LABELS, lookup: DEFAULT_LOOKUP_LABELS, multiSelect: DEFAULT_MULTI_SELECT_LABELS, dateTime: DEFAULT_DATE_TIME_LABELS };

const LIMITS = { sorts: 5, filters: 20, filterGroups: 3, valueLength: 200, listEntries: 100, searchLength: 200, columnWidth: 2000, layoutEntries: 500 };

/** Argument lists per label path; any other function label gets numbers, which also read as text. */
const SAMPLE_ARGS: Record<string, readonly (readonly unknown[])[]> = {
  "toolbar.columnGroupPath": [[["Kunde", "Adresse"]]],
  "toolbar.headerFilterAriaLabel": [["Name", true], ["Name", false]],
  "grid.validationIssues": [[[{ path: "name", message: "Pflichtfeld" }, { path: "", message: "Ungültig" }]]],
  "grid.calendarDay": [["1. März 2026", { today: true, selected: true }]],
  "io.exportDone": [[3, true], [1, false]],
  "io.dropzoneDescription": [[[".csv", ".xlsx"], "bis 10 MB"], [[], "bis 10 MB"]],
  "io.checkSummary": [[{ refused: 2, created: 1, updated: 1, skipped: 1 }], [{ refused: 1 }]],
  "io.invalidValuesSummary": [["Name", 2, ["Zu lang."]], ["Name", 1, []]],
  "io.invalidReasonsTitle": [[["Zu lang", "Keine Zahl"]]],
  "io.columnsNotAdded": [[["Preis"]], [["Preis", "Menge"]]],
  "pivot.value": [["sum", "Betrag"], ["avg", "Betrag"], ["min", "Betrag"], ["max", "Betrag"], ["count", "Betrag"]],
  "statusBar.selectAllMatching": [[null], [12]],
  "statusBar.allSelected": [[null], [12]],
  "views.overLimit": [["sorts", LIMITS], ["filters", LIMITS], ["search", LIMITS], ["layout", LIMITS]],
  "views.importFailed": [["too-large"], ["invalid"], ["limit"], ["loading"]],
  "findReplace.position": [[1, 1, false], [2, 1000, true]],
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isLabelFunction = (value: unknown): value is (...args: readonly unknown[]) => unknown => typeof value === "function";

/** Paths where `german` lacks a key of `english` or holds another kind of value. */
function shapeProblems(english: unknown, german: unknown, path: string): string[] {
  if (isRecord(english)) {
    if (!isRecord(german)) return [`${path}: expected an object`];
    return Object.keys(english).flatMap((key) => {
      const at = path ? `${path}.${key}` : key;
      return key in german ? shapeProblems(english[key], german[key], at) : [`${at}: missing`];
    });
  }
  return typeof english === typeof german ? [] : [`${path}: ${typeof german} instead of ${typeof english}`];
}

function* functionLabels(value: unknown, path: string): Generator<[string, (...args: readonly unknown[]) => unknown]> {
  if (isLabelFunction(value)) yield [path, value];
  else if (isRecord(value)) for (const [key, child] of Object.entries(value)) yield* functionLabels(child, path ? `${path}.${key}` : key);
}

describe("German label pack", () => {
  it("has every English label key, with the same kind of value", () => {
    expect(shapeProblems(ENGLISH, deDataGridLabels(), "")).toEqual([]);
  });

  it("returns a non-empty string from every function label", () => {
    const empty: string[] = [];
    for (const [path, label] of functionLabels(deDataGridLabels(), "")) {
      for (const args of SAMPLE_ARGS[path] ?? [[2, 3, 4]]) {
        const text = label(...args);
        if (typeof text !== "string" || text.trim() === "") empty.push(path);
      }
    }
    expect(empty).toEqual([]);
  });

  it("formats counts in German with singular and plural", () => {
    const de = deDataGridLabels();
    expect(de.grid.rowsChecked(1)).toBe("1 Zeile markiert");
    expect(de.grid.rowsChecked(1234)).toBe("1.234 Zeilen markiert");
    expect(de.pagination.range(1, 25, 1240)).toBe("1–25 von 1.240");
    expect(de.grid.number(1234)).toBe("1234");
  });

  it("returns the same object for the same locale", () => {
    expect(deDataGridLabels("de-DE")).toBe(deDataGridLabels());
  });

  it("formats numbers in de-DE for a locale that is not a valid tag", () => {
    expect(deDataGridLabels("de_DE").pagination.range(1, 25, 1000)).toBe("1–25 von 1.000");
    expect(deDataGridLabels("").pagination.range(1, 25, 1000)).toBe("1–25 von 1.000");
  });

  it("reaches the add-ons through the grid labels", () => {
    const de = deDataGridLabels();
    expect(resolveLookupLabels({ locale: "en-US", labels: de }, undefined).typeMore(1234)).toBe("Noch 1.234 Zeichen eingeben");
    const comments = resolveCommentsLabels({ locale: "en-US", comments: de.comments });
    expect(comments.locale).toBe("de-DE");
    expect(comments.announceCount(1, "")).toBe("1 Kommentar.");
  });

  it("leaves the deprecated importRejectedCells untranslated, so the import dialog does not warn", () => {
    expect(translatesRejectedCells(deDataGridLabels().io.importRejectedCells)).toBe(false);
  });
});
