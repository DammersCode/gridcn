import { afterEach, describe, expect, it, vi } from "vitest";
import { isRejectedText, isUnparseable, parseWithHook, rejectText, safeFromText, settleHookFailure, UnparseableTextError } from "./safe-from-text";
import { runValidateSync } from "../validation/validate-cell";
import type { CellType } from "../types";

const throwing = { fromText: () => { throw new Error("boom"); } } as unknown as CellType;
const fine = { fromText: (text: string) => text.toUpperCase() } as unknown as CellType;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("safeFromText", () => {
  it("passes the parsed value and the validator through", () => {
    const validate = () => null;
    const parsed = safeFromText(fine, "a", undefined, validate);
    expect(parsed).toEqual({ value: "A", validate });
    expect(isUnparseable(parsed)).toBe(false);
  });

  it("turns a throw into a rejecting validator", () => {
    vi.stubGlobal("reportError", vi.fn());
    const parsed = safeFromText(throwing, "a", undefined, undefined);
    expect(isUnparseable(parsed)).toBe(true);
    expect(runValidateSync(parsed.validate, parsed.value, {})).toEqual({ error: "The text could not be parsed", thrown: true });
  });

  it("hands the first throw of each cell type to reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = new Error("x");
    const type = { fromText: () => { throw error; } } as unknown as CellType;
    safeFromText(type, "a", undefined, undefined);
    safeFromText(type, "b", undefined, undefined);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[error]]);
  });
});

describe("rejectText", () => {
  it("carries the explicit message to the validate result and stays a rejected text", () => {
    const german = { fromText: () => rejectText("Kein Wert") } as unknown as CellType;
    const parsed = safeFromText(german, "x", undefined, undefined);
    expect(isRejectedText(parsed)).toBe(true);
    expect(isUnparseable(parsed)).toBe(true);
    expect(runValidateSync(parsed.validate, parsed.value, {})).toEqual({ error: "Kein Wert", thrown: true });
  });

  it("refuses the text on purpose: the cell is rejected without a report", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const rating: CellType<unknown, number> = { fromText: (text: string) => (/^[0-5]$/.test(text) ? Number(text) : rejectText()) } as unknown as CellType<unknown, number>;
    expect(safeFromText(rating, "4", undefined, undefined).value).toBe(4);
    const parsed = safeFromText(rating, "abc", undefined, undefined);
    expect(isRejectedText(parsed)).toBe(true);
    expect(reportError).not.toHaveBeenCalled();
    expect(() => rejectText()).toThrow(UnparseableTextError);
  });
});

describe("parseWithHook", () => {
  it("rejects a cell without a report when the hook passes on a deliberate fromText rejection", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const parsed = parseWithHook("processCellFromClipboard", () => { throw new UnparseableTextError("not a choice"); }, undefined, { scope: {} });
    expect(isRejectedText(parsed)).toBe(true);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("reports no rejection that settles after the run aborted", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const controller = new AbortController();
    const parsed = parseWithHook("processCellFromClipboard", () => Promise.reject(new Error("aborted")), undefined, { scope: {}, aborted: () => controller.signal.aborted });
    controller.abort();
    await parsed.value;
    await Promise.resolve();
    expect(isUnparseable(settleHookFailure({ value: await parsed.value, validate: parsed.validate }))).toBe(true);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("rejects the cell and hands the first throw per scope to reportError", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = new Error("boom");
    const scope = {};
    const parsed = parseWithHook("processCellFromClipboard", () => { throw error; }, undefined, { scope });
    parseWithHook("processCellFromClipboard", () => { throw new Error("again"); }, undefined, { scope });
    expect(isUnparseable(parsed) && !isRejectedText(parsed)).toBe(true);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[error]]);
  });
});
