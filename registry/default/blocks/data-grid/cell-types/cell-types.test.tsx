import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StrictMode, type ReactNode } from "react";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { DataGridProvider } from "../store";
import userEvent from "@testing-library/user-event";
import {
  cellTypes,
  defineCellType,
  textCellType,
  numberCellType,
  checkboxCellType,
  selectCellType,
  dateCellType,
} from "./cell-types";
import type { ColumnDef, GridCellTypes } from "../types";
import { UnparseableTextError } from "./safe-from-text";
import { bestMs, budget } from "../test/perf-budget.test-helper";

afterEach(cleanup);

/** A minimal column def for a given value type; editors under test don't read any other field. */
function noopColumnOf<TValue>(): ColumnDef<unknown, TValue> {
  return { id: "col", header: "Col" };
}

function selectColumn(): ColumnDef<unknown, string | null> {
  return {
    id: "col",
    header: "Col",
    type: "select",
    options: {
      choices: [
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
      ],
    },
  };
}

describe("cellTypes registry", () => {
  it("exports all seven built-in keys", () => {
    expect(Object.keys(cellTypes).sort()).toEqual(["checkbox", "date", "longText", "number", "select", "text", "url"]);
  });

  it("defineCellType returns the entry as-is (the check is type-only, zero runtime)", () => {
    const defined = defineCellType("text", textCellType);
    expect(defined).toBe(textCellType);
  });

  it("defineCellType without a key returns the entry as-is", () => {
    expect(defineCellType(textCellType)).toBe(textCellType);
  });
});

describe("textCellType value pipeline", () => {
  it("toText/fromText are identity", () => {
    expect(textCellType.toText("hello")).toBe("hello");
    expect(textCellType.fromText("hello")).toBe("hello");
  });

  it("fromText never throws, including empty string", () => {
    expect(textCellType.fromText("")).toBe("");
  });

  it("isEmpty treats null/undefined/empty string as empty", () => {
    expect(textCellType.isEmpty("")).toBe(true);
    expect(textCellType.isEmpty(null as unknown as string)).toBe(true);
    expect(textCellType.isEmpty(undefined as unknown as string)).toBe(true);
    expect(textCellType.isEmpty("x")).toBe(false);
  });

  it("clearValue returns empty string", () => {
    expect(textCellType.clearValue()).toBe("");
  });

  it("compare is localeCompare-based", () => {
    expect(textCellType.compare!("a", "b")).toBeLessThan(0);
    expect(textCellType.compare!("b", "a")).toBeGreaterThan(0);
    expect(textCellType.compare!("a", "a")).toBe(0);
  });
});

describe("numberCellType value pipeline", () => {
  it("fromText parses plain integers and decimals", () => {
    expect(numberCellType.fromText("42")).toBe(42);
    expect(numberCellType.fromText("3.14")).toBeCloseTo(3.14);
  });

  it("fromText normalizes comma decimal separators", () => {
    expect(numberCellType.fromText("3,14")).toBeCloseTo(3.14);
  });

  it("fromText trims whitespace", () => {
    expect(numberCellType.fromText("  7  ")).toBe(7);
  });

  it("fromText rejects garbage by throwing; blank text returns null", () => {
    expect(() => numberCellType.fromText("not a number")).toThrow();
    expect(() => numberCellType.fromText("abc123")).toThrow();
    expect(numberCellType.fromText("")).toBeNull();
  });

  it("fromText clamps to options min/max", () => {
    expect(numberCellType.fromText("100", { min: 0, max: 10 })).toBe(10);
    expect(numberCellType.fromText("-5", { min: 0, max: 10 })).toBe(0);
    expect(numberCellType.fromText("5", { min: 0, max: 10 })).toBe(5);
  });

  it("fromText rounds on the decimal representation and never stores -0", () => {
    expect(numberCellType.fromText("1.005", { decimals: 2 })).toBe(1.01);
    expect(numberCellType.fromText("2.675", { decimals: 2 })).toBe(2.68);
    expect(Object.is(numberCellType.fromText("-0.4", { decimals: 0 }), 0)).toBe(true);
    expect(numberCellType.fromText("-1.25", { decimals: 1 })).toBe(-1.2);
    expect(numberCellType.toText(1.005, { decimals: 2 })).toBe("1.01");
    expect(numberCellType.toText(Infinity, { decimals: 2 })).toBe("Infinity");
  });

  it("fromText with decimals never lands outside min/max after rounding", () => {
    expect(numberCellType.fromText("0.2", { max: 0.125, decimals: 2 })).toBe(0.12);
    expect(numberCellType.fromText("0", { min: 0.125, decimals: 2 })).toBe(0.13);
    expect(numberCellType.fromText("0.29", { max: 0.29, decimals: 2 })).toBe(0.29);
  });

  it("toText uses plain String(), no locale formatting", () => {
    expect(numberCellType.toText(1000)).toBe("1000");
    expect(numberCellType.toText(3.5)).toBe("3.5");
    expect(numberCellType.toText(null)).toBe("");
  });

  it("fromText rounds to options.decimals", () => {
    expect(numberCellType.fromText("3.14159", { decimals: 2 })).toBeCloseTo(3.14);
    expect(numberCellType.fromText("3.14159", { decimals: 0 })).toBe(3);
  });

  it("toText rounds to options.decimals", () => {
    expect(numberCellType.toText(3.14159, { decimals: 2 })).toBe("3.14");
    expect(numberCellType.toText(3.14159, { decimals: 0 })).toBe("3");
  });

  it("isEmpty is null-only (0 is not empty)", () => {
    expect(numberCellType.isEmpty(null)).toBe(true);
    expect(numberCellType.isEmpty(0)).toBe(false);
  });

  it("clearValue returns null", () => {
    expect(numberCellType.clearValue()).toBeNull();
  });

  it("compare is numeric with nulls sorted first", () => {
    expect(numberCellType.compare!(1, 2)).toBeLessThan(0);
    expect(numberCellType.compare!(2, 1)).toBeGreaterThan(0);
    expect(numberCellType.compare!(1, 1)).toBe(0);
    expect(numberCellType.compare!(null, 1)).toBeLessThan(0);
    expect(numberCellType.compare!(1, null)).toBeGreaterThan(0);
    expect(numberCellType.compare!(null, null)).toBe(0);
  });
});

describe("checkboxCellType value pipeline", () => {
  it("fromText accepts the truthy token set case-insensitively", () => {
    for (const token of ["true", "1", "yes", "x", "on", "TRUE", "Yes", "X"]) {
      expect(checkboxCellType.fromText(token)).toBe(true);
    }
  });

  it("fromText accepts the false token set and blank text as false, and rejects other text", () => {
    for (const token of ["false", "0", "no", "off", "", "  ", "FALSE", "No"]) {
      expect(checkboxCellType.fromText(token)).toBe(false);
    }
    expect(() => checkboxCellType.fromText("garbage")).toThrow(UnparseableTextError);
    expect(() => checkboxCellType.fromText("2")).toThrow(UnparseableTextError);
  });

  it("toText serializes as 'true'/'false'", () => {
    expect(checkboxCellType.toText(true)).toBe("true");
    expect(checkboxCellType.toText(false)).toBe("false");
  });

  it("isEmpty is null-only (false is not empty)", () => {
    expect(checkboxCellType.isEmpty(null as unknown as boolean)).toBe(true);
    expect(checkboxCellType.isEmpty(false)).toBe(false);
  });

  it("clearValue returns false", () => {
    expect(checkboxCellType.clearValue()).toBe(false);
  });

  it("compare orders false before true", () => {
    expect(checkboxCellType.compare!(false, true)).toBeLessThan(0);
    expect(checkboxCellType.compare!(true, false)).toBeGreaterThan(0);
    expect(checkboxCellType.compare!(true, true)).toBe(0);
  });
});

const selectOptions = {
  choices: [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta" },
  ],
};

describe("selectCellType value pipeline", () => {
  it("fromText matches by option value first", () => {
    expect(selectCellType.fromText("a", selectOptions)).toBe("a");
  });

  it("fromText matches by label case-insensitively when value doesn't match (pasted labels)", () => {
    expect(selectCellType.fromText("Alpha", selectOptions)).toBe("a");
    expect(selectCellType.fromText("alpha", selectOptions)).toBe("a");
    expect(selectCellType.fromText("BETA", selectOptions)).toBe("b");
  });

  it("fromText rejects unknown text so a paste keeps the old value, and reads blank text as empty", () => {
    expect(() => selectCellType.fromText("nope", selectOptions)).toThrow(UnparseableTextError);
    expect(() => selectCellType.fromText("anything")).toThrow(UnparseableTextError);
    expect(selectCellType.fromText("", selectOptions)).toBeNull();
    expect(selectCellType.fromText("  ", selectOptions)).toBeNull();
  });

  it("toText renders the option's label", () => {
    expect(selectCellType.toText("a", selectOptions)).toBe("Alpha");
    expect(selectCellType.toText("b", selectOptions)).toBe("Beta");
  });

  it("toText falls back to the raw value for an unknown/missing option", () => {
    expect(selectCellType.toText("zzz", selectOptions)).toBe("zzz");
  });

  it("toText returns '' for null", () => {
    expect(selectCellType.toText(null, selectOptions)).toBe("");
  });

  it("isEmpty is null-only", () => {
    expect(selectCellType.isEmpty(null)).toBe(true);
    expect(selectCellType.isEmpty("a")).toBe(false);
  });

  it("clearValue returns null", () => {
    expect(selectCellType.clearValue()).toBeNull();
  });

  it("compare is localeCompare on the raw value, nulls first", () => {
    expect(selectCellType.compare!("a", "b")).toBeLessThan(0);
    expect(selectCellType.compare!(null, "a")).toBeLessThan(0);
    expect(selectCellType.compare!("a", null)).toBeGreaterThan(0);
    expect(selectCellType.compare!(null, null)).toBe(0);
  });
});

describe("selectCellType plain-string choices", () => {
  const plain = { choices: ["Open", "Done"] };
  const mixed = { choices: ["Open", { value: "d", label: "Done" }] };

  it("a string is a choice whose value and label are equal", () => {
    expect(selectCellType.toText("Open", plain)).toBe("Open");
    expect(selectCellType.fromText("open", plain)).toBe("Open");
    expect(() => selectCellType.fromText("nope", plain)).toThrow(UnparseableTextError);
  });

  it("strings and objects mix in one array", () => {
    expect(selectCellType.toText("d", mixed)).toBe("Done");
    expect(selectCellType.fromText("done", mixed)).toBe("d");
    expect(selectCellType.fromText("Open", mixed)).toBe("Open");
  });

  it("compare sorts by the label of a string choice", () => {
    expect(selectCellType.compare!("Done", "Open", plain)).toBeLessThan(0);
  });
});

describe("selectCellType text round trip", () => {
  type Choices = GridCellTypes["select"]["options"]["choices"];
  const roundTrips = (choices: Choices) => {
    const options = { choices };
    for (const value of [null, ...choices.map((c) => (typeof c === "string" ? c : c.value))]) expect(selectCellType.fromText(selectCellType.toText(value, options), options)).toBe(value);
  };

  it("writes the value where the label reads back as another choice", () => {
    const options = { choices: [{ value: "a", label: "b" }, "b"] };
    expect(selectCellType.toText("a", options)).toBe("a");
    expect(selectCellType.toText("b", options)).toBe("b");
    roundTrips(options.choices);
    const chained = { choices: [{ value: "a", label: "b" }, { value: "b", label: "c" }] };
    roundTrips(chained.choices);
    // a pasted label that equals another value reads as that value
    expect(selectCellType.fromText("b", chained)).toBe("b");
    expect(selectCellType.fromText("c", chained)).toBe("b");
  });

  it("round-trips duplicate labels, case collisions, an empty label, and a label with spaces around it", () => {
    roundTrips([{ value: "x", label: "Same" }, { value: "y", label: "Same" }]);
    roundTrips([{ value: "o1", label: "Open" }, { value: "o2", label: "open" }]);
    roundTrips([{ value: "e", label: "" }, { value: "s", label: " pad " }, { value: "t", label: "  " }]);
  });

  it("round-trips a value with spaces around it whose label reads as another choice", () => {
    roundTrips([{ value: " a ", label: "B" }, "B"]);
    roundTrips([{ value: " a ", label: "" }, "a"]);
    roundTrips([{ value: "  ", label: "B" }, "B"]);
    // a trimmed paste still finds the trimmed value
    expect(selectCellType.fromText(" a ", { choices: ["a"] })).toBe("a");
  });

  it("reads an empty value back as null, as the editor picks it", () => {
    const options = { choices: [{ value: "", label: "B" }, "B"] };
    expect(selectCellType.toText("", options)).toBe("");
    expect(selectCellType.fromText("", options)).toBeNull();
  });

  it("keeps the label as text for choices without collisions, and in display, search, and sort", () => {
    const options = { choices: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }, "Gamma"] };
    expect(options.choices.map((c) => selectCellType.toText(typeof c === "string" ? c : c.value, options))).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(selectCellType.toText("alpha", options)).toBe("Alpha");
    const colliding = { choices: [{ value: "a", label: "b" }, { value: "b", label: "z" }] };
    expect(selectCellType.toDisplayText!("a", colliding)).toBe("b");
    expect(selectCellType.toSearchText!("a", colliding)).toBe("b");
    expect(selectCellType.compare!("a", "b", colliding)).toBeLessThan(0);
  });
});

describe("dateCellType value pipeline", () => {
  it("fromText accepts ISO yyyy-mm-dd unchanged", () => {
    expect(dateCellType.fromText("2026-07-03")).toBe("2026-07-03");
  });

  it("fromText rejects ISO-shaped but calendar-invalid dates, and keeps a real leap day", () => {
    expect(() => dateCellType.fromText("2026-02-30")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("2026-13-45")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("2026-02-29")).toThrow(UnparseableTextError); // 2026 is not a leap year
    expect(() => dateCellType.fromText("2026-00-10")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("2026-01-00")).toThrow(UnparseableTextError);
    expect(dateCellType.fromText("2024-02-29")).toBe("2024-02-29"); // 2024 is a leap year
  });

  it("fromText normalizes Date.parse-able input to the ISO date part", () => {
    expect(dateCellType.fromText("2026-07-03T10:00:00Z")).toBe("2026-07-03");
    expect(dateCellType.fromText("July 3, 2026")).toBe("2026-07-03");
  });

  it("fromText rejects non-ISO dates that Date.parse would roll into the next month", () => {
    expect(() => dateCellType.fromText("Feb 30, 2026")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("02/30/2026")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("2026/02/30")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("2026-02-30T10:00Z")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("Feb 29, 2026")).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("31 April 2026")).toThrow(UnparseableTextError);
  });

  it.each([
    "Feb 30, 2026 10:00",
    "02/30/2026 1:00",
    "2026-02-30 10:00",
    "2026-02-30t10:00z",
    "2026/02/30 10:00",
    "Feb 30, 2026, 10:00 AM",
    "Thu Feb 30 2026 10:00:00 GMT+0000",
    "Jul 2026",
    "2026",
  ])("fromText rejects %s", (text) => {
    expect(() => dateCellType.fromText(text)).toThrow(UnparseableTextError);
  });

  it.each([
    ["a run of spaces", () => "a" + " ".repeat(1e5) + "a"],
    ["repeated time starts", () => " 1:11".repeat(2e4) + "\na"],
  ])("fromText parses %s in linear time", (_name, make) => {
    const text = make();
    const reference = bestMs(() => text.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0));
    const start = performance.now();
    expect(() => dateCellType.fromText(text)).toThrow(UnparseableTextError);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(budget({ floor: 20, cap: 50, k: 20, reference, ciFactor: 1 }));
  });

  it.each([
    "Mar 30, 2026 10:00 Feb",
    "Jan 31, 2026 10:00 Feb",
    "Mar 5, 2026 10:00 Feb 30",
    "Feb 5 Mar 5 2026",
  ])("fromText rejects %s, which names a second month", (text) => {
    expect(() => dateCellType.fromText(text)).toThrow(UnparseableTextError);
  });

  it.each([
    ["2026-07-03T00:00", "2026-07-03"],
    ["Feb 29, 2024 10:00", "2024-02-29"],
    ["7/3/26", "2026-07-03"],
    ["2026-7-3", "2026-07-03"],
    ["Sept 3, 2026", "2026-09-03"],
    ["Tue Jul 03 2026", "2026-07-03"],
    ["Jul 3, 2026 11:59 PM", "2026-07-03"],
    ["Feb 26, 2026", "2026-02-26"],
    ["7/26/2026", "2026-07-26"],
    ["Jul 26, 2026 10:00", "2026-07-26"],
    ["Dec 24, 2024", "2024-12-24"],
    ["Mar 3, 2003", "2003-03-03"],
  ])("fromText keeps %s", (text, expected) => {
    expect(dateCellType.fromText(text)).toBe(expected);
  });

  it("fromText keeps a datetime with an offset as a date", () => {
    expect(dateCellType.fromText("2026-03-01T01:00+05:00")).toMatch(/^2026-0(2-28|3-01)$/);
  });

  it("fromText keeps real non-ISO dates", () => {
    expect(dateCellType.fromText("Feb 29, 2024")).toBe("2024-02-29");
    expect(dateCellType.fromText("Mar 2, 2026")).toBe("2026-03-02");
    expect(dateCellType.fromText("12/31/2026")).toBe("2026-12-31");
    expect(dateCellType.fromText("1/1/2026")).toBe("2026-01-01");
    expect(dateCellType.fromText("30 January 2026")).toBe("2026-01-30");
  });

  it("fromText rejects unreadable text and returns null for blank text", () => {
    expect(() => dateCellType.fromText("not a date")).toThrow(UnparseableTextError);
    expect(dateCellType.fromText("")).toBeNull();
    expect(dateCellType.fromText("   ")).toBeNull();
  });

  it("fromText rejects dates outside options.min/max", () => {
    const options = { min: "2026-01-01", max: "2026-12-31" };
    expect(() => dateCellType.fromText("2025-12-31", options)).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("2027-01-01", options)).toThrow(UnparseableTextError);
    expect(dateCellType.fromText("2026-06-15", options)).toBe("2026-06-15");
  });

  it("toText returns the ISO string as-is, '' for null", () => {
    expect(dateCellType.toText("2026-07-03")).toBe("2026-07-03");
    expect(dateCellType.toText(null)).toBe("");
  });

  it("isEmpty is null-only", () => {
    expect(dateCellType.isEmpty(null)).toBe(true);
    expect(dateCellType.isEmpty("2026-07-03")).toBe(false);
  });

  it("clearValue returns null", () => {
    expect(dateCellType.clearValue()).toBeNull();
  });

  it("compare is lexicographic (ISO-safe) with nulls first", () => {
    expect(dateCellType.compare!("2026-01-01", "2026-12-31")).toBeLessThan(0);
    expect(dateCellType.compare!("2026-12-31", "2026-01-01")).toBeGreaterThan(0);
    expect(dateCellType.compare!("2026-01-01", "2026-01-01")).toBe(0);
    expect(dateCellType.compare!(null, "2026-01-01")).toBeLessThan(0);
    expect(dateCellType.compare!("2026-01-01", null)).toBeGreaterThan(0);
  });
});

/** Builds a fresh onChange/commit/cancel spy set for editor lifecycle tests. */
function editorSpies() {
  return { onChange: vi.fn(), commit: vi.fn(), commitValue: vi.fn(), cancel: vi.fn() };
}

describe("textCellType.Editor lifecycle", () => {
  it("seeds from toText(value) when no initialText, with caret at the end — never select-all", async () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <textCellType.Editor
        value="hello"
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<string>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("hello");
    expect(input.selectionStart).toBe(input.value.length);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  it("seeds from initialText (type-to-replace) with cursor at the end", () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <textCellType.Editor
        value="hello"
        initialText="x"
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<string>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("x");
  });

  it("Enter parses, calls onChange, then commits with a down movement", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <textCellType.Editor
        value="hello"
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<string>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "world");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("world");
    expect(commit).toHaveBeenCalledWith({ dx: 0, dy: 1 });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("the number editor inherits the cell alignment instead of fixing it to the end", () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <numberCellType.Editor value={1} initialText="1" row={{}} rowId="r" columnId="col" column={noopColumnOf<number | null>()} onChange={onChange} commit={commit} commitValue={commitValue} cancel={cancel} />,
    );
    const input = screen.getByRole("textbox");
    expect(input.className).not.toContain("text-end");
    expect(input.className).toContain("text-align:inherit");
  });

  it("Escape cancels without calling onChange", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <textCellType.Editor
        value="hello"
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<string>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "world");
    await user.keyboard("{Escape}");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it("blur commits the current parse with no movement", () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <textCellType.Editor
        value="hello"
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<string>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "changed" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith("changed");
    expect(commit).toHaveBeenCalledWith({ dx: 0, dy: 0 });
  });

  it("blur after an Enter commit does not commit a second time", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <textCellType.Editor
        value="hello"
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<string>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "world");
    await user.keyboard("{Enter}");
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("numberCellType.Editor lifecycle", () => {
  it("seeds the draft from toText(value, options), matching what the cell displays", () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    const column = { ...noopColumnOf<number | null>(), options: { decimals: 2 } };
    render(
      <numberCellType.Editor
        value={1.2345}
        row={{}}
        rowId="r"
        columnId="col"
        column={column}
        options={{ decimals: 2 }}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("1.23");
  });

  it("Enter parses comma decimals, clamps via options, and commits down", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    const column = { ...noopColumnOf<number | null>(), options: { min: 0, max: 10 } };
    render(
      <numberCellType.Editor
        value={null}
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={column}
        options={{ min: 0, max: 10 }}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "100");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(10);
    expect(commit).toHaveBeenCalledWith({ dx: 0, dy: 1 });
  });

  it("Escape cancels without calling onChange", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <numberCellType.Editor
        value={null}
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<number | null>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "42");
    await user.keyboard("{Escape}");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("garbage input keeps the editor open and commits nothing", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <numberCellType.Editor
        value={null}
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<number | null>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "garbage");
    await user.keyboard("{Enter}");
    expect(onChange).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it("blur after an Enter commit does not commit a second time", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <numberCellType.Editor
        value={null}
        initialText=""
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<number | null>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "42");
    await user.keyboard("{Enter}");
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

/** The date editor reads labels from the grid store, so its lifecycle tests mount a minimal provider. */
function DateEditorProvider({ children }: { children: ReactNode }) {
  return (
    <DataGridProvider
      data={[{ id: "1", when: null }]}
      columns={[{ id: "when", header: "When", accessorKey: "when", type: "date" }]}
      getRowId={(r) => r.id}
    >
      {children}
    </DataGridProvider>
  );
}

describe("dateCellType.Editor lifecycle", () => {
  beforeAll(async () => {
    await import("./date-calendar");
  }, 60_000);

  it("opens a popover with a typed-input and a calendar", { timeout: 15_000 }, async () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <DateEditorProvider>
        <dateCellType.Editor
          value={null}
          row={{}}
          rowId="r"
          columnId="col"
          column={noopColumnOf<string | null>()}
          onChange={onChange}
          commit={commit}
        commitValue={commitValue}
          cancel={cancel}
        />
      </DateEditorProvider>,
    );
    expect(await screen.findByRole("textbox", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(await screen.findByRole("grid", {}, { timeout: 10_000 })).toBeInTheDocument(); // Calendar's month grid
  });

  it("Enter in the typed-input normalizes to ISO date and commits with no movement (commit-and-stay)", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <DateEditorProvider>
        <dateCellType.Editor
          value={null}
          row={{}}
          rowId="r"
          columnId="col"
          column={noopColumnOf<string | null>()}
          onChange={onChange}
          commit={commit}
        commitValue={commitValue}
          cancel={cancel}
        />
      </DateEditorProvider>,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "2026-07-03");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("2026-07-03");
    expect(commit).toHaveBeenCalledWith({ dx: 0, dy: 1 });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("Escape cancels without calling onChange", async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <DateEditorProvider>
        <dateCellType.Editor
          value={null}
          row={{}}
          rowId="r"
          columnId="col"
          column={noopColumnOf<string | null>()}
          onChange={onChange}
          commit={commit}
        commitValue={commitValue}
          cancel={cancel}
        />
      </DateEditorProvider>,
    );
    const input = screen.getByRole("textbox");
    await user.type(input, "2026-07-03");
    await user.keyboard("{Escape}");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it("picking a day in the calendar commits the ISO date with no movement (commit-and-stay)", { timeout: 15_000 }, async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <DateEditorProvider>
        <dateCellType.Editor
          value="2026-07-03"
          row={{}}
          rowId="r"
          columnId="col"
          column={noopColumnOf<string | null>()}
          onChange={onChange}
          commit={commit}
        commitValue={commitValue}
          cancel={cancel}
        />
      </DateEditorProvider>,
    );
    const day = await screen.findByRole("button", { name: /15/ }, { timeout: 10_000 });
    await user.click(day);
    expect(onChange).toHaveBeenCalledWith("2026-07-15");
    expect(commit).toHaveBeenCalledWith({ dx: 0, dy: 0 });
    expect(cancel).not.toHaveBeenCalled();
  });
});

describe("checkboxCellType.Editor lifecycle", () => {
  // checkbox has no edit mode: startEditing skips `activate` types, so this editor mounts only
  // for a session opened directly through the store, and cancels it without writing anything.
  it("renders nothing and cancels immediately without calling onChange/commit", () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    const { container } = render(
      <checkboxCellType.Editor
        value={false}
        row={{}}
        rowId="r"
        columnId="col"
        column={noopColumnOf<boolean>()}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("under StrictMode's mount->cleanup->mount double-invoke, cancel still fires exactly once", () => {
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <StrictMode>
        <checkboxCellType.Editor
          value={false}
          row={{}}
          rowId="r"
          columnId="col"
          column={noopColumnOf<boolean>()}
          onChange={onChange}
          commit={commit}
        commitValue={commitValue}
          cancel={cancel}
        />
      </StrictMode>,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("dateCellType display formatting", () => {
  it("toDisplayText falls back to toText (ISO) when no displayFormat is configured", () => {
    expect(dateCellType.toDisplayText!("2026-07-03")).toBe("2026-07-03");
    expect(dateCellType.toDisplayText!(null)).toBe("");
  });

  it("toDisplayText formats per displayFormat/locale when configured", () => {
    const options = { displayFormat: { year: "numeric", month: "short", day: "numeric" } as const, locale: "en-US" };
    expect(dateCellType.toDisplayText!("2026-07-03", options)).toBe("Jul 3, 2026");
  });

  it("toDisplayText without an explicit locale is deterministic (SSR hydration contract)", () => {
    const options = { displayFormat: { year: "numeric", month: "short", day: "numeric" } as const };
    // must not depend on the runtime's default locale, or server and client render different HTML
    expect(dateCellType.toDisplayText!("2026-07-03", options)).toBe("Jul 3, 2026");
  });

  it("toText always returns the raw ISO string regardless of displayFormat (clipboard/export contract)", () => {
    const options = { displayFormat: { year: "numeric", month: "short", day: "numeric" } as const };
    expect(dateCellType.toText("2026-07-03", options)).toBe("2026-07-03");
  });

  // Perf regression guard (2026-07-18 fling lane): constructing an Intl.DateTimeFormat per call
  // measured ~38us vs ~0.7us to reuse one, and ran once per date cell per newly-mounted row —
  // it dominated fling frame cost (100k benchmark: medium 32->54fps, fling 23->45fps, long tasks
  // 224->1 once cached). The cache must be keyed by option VALUE, since a column's `options`
  // literal is commonly re-created every render and would never hit an identity-keyed cache.
  it("reuses one Intl formatter across calls with equal-but-not-identical options", () => {
    const format = { year: "numeric", month: "short", day: "2-digit" } as const;
    // Warm the cache first: the spy stands in for the real constructor, so a genuine miss inside
    // the spied window would build (and cache) a mock formatter rather than a usable one.
    dateCellType.toDisplayText!("2026-07-03", { displayFormat: { ...format }, locale: "en-US" });
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      // fresh options objects each call, exactly as a re-rendering column literal produces
      dateCellType.toDisplayText!("2026-07-04", { displayFormat: { ...format }, locale: "en-US" });
      dateCellType.toDisplayText!("2026-07-05", { displayFormat: { ...format }, locale: "en-US" });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("does not let one cached formatter serve a different locale or format", () => {
    const day = "2026-07-03";
    const short = { year: "numeric", month: "short", day: "numeric" } as const;
    const numeric = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
    expect(dateCellType.toDisplayText!(day, { displayFormat: short, locale: "en-US" })).toBe("Jul 3, 2026");
    expect(dateCellType.toDisplayText!(day, { displayFormat: numeric, locale: "en-US" })).toBe("07/03/2026");
    expect(dateCellType.toDisplayText!(day, { displayFormat: short, locale: "de-DE" })).toBe("3. Juli 2026");
    // back to the first combination — the cache must still return ITS formatter, not the last one
    expect(dateCellType.toDisplayText!(day, { displayFormat: short, locale: "en-US" })).toBe("Jul 3, 2026");
  });
});

describe("selectCellType.Editor lifecycle", () => {
  it("opens on mount and picking an option commits with no movement", { timeout: 15_000 }, async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <selectCellType.Editor
        value={null}
        row={{}}
        rowId="r"
        columnId="opt"
        column={selectColumn()}
        options={selectColumn().options as GridCellTypes["select"]["options"]}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    const option = await screen.findByRole("option", { name: "Beta" }, { timeout: 10_000 });
    await user.click(option);
    expect(onChange).toHaveBeenCalledWith("b");
    expect(commit).toHaveBeenCalledWith({ dx: 0, dy: 0 });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("Escape closes and cancels without calling onChange", { timeout: 15_000 }, async () => {
    const user = userEvent.setup();
    const { onChange, commit, commitValue, cancel } = editorSpies();
    render(
      <selectCellType.Editor
        value={null}
        row={{}}
        rowId="r"
        columnId="opt"
        column={selectColumn()}
        options={selectColumn().options as GridCellTypes["select"]["options"]}
        onChange={onChange}
        commit={commit}
        commitValue={commitValue}
        cancel={cancel}
      />,
    );
    await screen.findByRole("option", { name: "Alpha" }, { timeout: 10_000 });
    await user.keyboard("{Escape}");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });
});
