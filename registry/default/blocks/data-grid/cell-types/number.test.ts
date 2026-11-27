import { afterEach, describe, expect, it, vi } from "vitest";
import { numberCellType } from "./number";
import { displayText } from "./display-text";

describe("number display formatting", () => {
  const toDisplayText = numberCellType.toDisplayText!;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a null-prototype value with a format falls back to safe text", () => {
    const hostile = Object.create(null) as never;
    expect(() => toDisplayText(hostile, { format: { style: "currency", currency: "USD" } })).not.toThrow();
  });

  it("formats currency, percent, and compact from options.format", () => {
    expect(toDisplayText(1234.5, { format: { style: "currency", currency: "USD" } })).toBe("$1,234.50");
    expect(toDisplayText(0.25, { format: { style: "percent" } })).toBe("25%");
    expect(toDisplayText(1_500_000, { format: { notation: "compact" } })).toBe("1.5M");
  });

  it("applies the options.locale", () => {
    expect(toDisplayText(1234.5, { format: { style: "decimal" }, locale: "de-DE" })).toBe("1.234,5");
  });

  it("uses decimals for both fraction digits when the format leaves them open", () => {
    expect(toDisplayText(0.25, { format: { style: "percent" }, decimals: 2 })).toBe("25.00%");
    expect(toDisplayText(1.234, { format: { style: "currency", currency: "USD" }, decimals: 2 })).toBe("$1.23");
  });

  it("formats an exact decimal string without a round trip through Number", () => {
    expect(toDisplayText("12345678901234567.89" as never, { format: { style: "decimal" } })).toBe("12,345,678,901,234,567.89");
    expect(toDisplayText("12345678901234567.885" as never, { format: { style: "currency", currency: "USD" }, decimals: 2 })).toBe("$12,345,678,901,234,567.89");
    expect(toDisplayText("-0.001" as never, { format: { style: "decimal" }, decimals: 2 })).toBe("0.00");
    expect(numberCellType.toText("12345678901234567.885" as never, { decimals: 2 })).toBe("12345678901234567.89");
    expect(numberCellType.toText("12345678901234567.80" as never)).toBe("12345678901234567.80");
    expect(numberCellType.toText("12.50" as never, { decimals: 2 })).toBe("12.50");
  });

  it("rounds a decimal string like a number: half up, never -0", () => {
    for (const text of ["-0", "-0.00", "-0.001"]) {
      expect(numberCellType.toText(text as never, { decimals: 2 }), text).toBe("0");
      expect(toDisplayText(text as never, { format: { style: "decimal" }, decimals: 2 }), text).toBe("0.00");
    }
    for (const [text, number] of [["-1.5", -1.5], ["-2.5", -2.5], ["2.5", 2.5], ["-0.5", -0.5]] as const) {
      expect(numberCellType.toText(text as never, { decimals: 0 }), text).toBe(numberCellType.toText(number, { decimals: 0 }));
    }
  });

  it("keeps a string with spaces or other digits as its text", () => {
    for (const text of [" 1", "١٢٣"]) {
      expect(numberCellType.toText(text as never, { decimals: 2 })).toBe(text);
      expect(toDisplayText(text as never, { format: { style: "decimal" }, decimals: 2 })).toBe(text);
    }
  });

  it("shows a string that is not a decimal, or is over 1,024 characters, as its text", () => {
    const long = "1".repeat(100_000);
    expect(toDisplayText(long as never, { format: { style: "decimal" }, decimals: 2 })).toBe(long);
    expect(toDisplayText("1e5" as never, { format: { style: "decimal" } })).toBe("1e5");
    expect(numberCellType.toText("abc" as never, { decimals: 2 })).toBe("abc");
  });

  it("formats numbers exactly as before", () => {
    expect(toDisplayText(1.005, { format: { style: "decimal" }, decimals: 2 })).toBe("1.01");
    expect(toDisplayText(-1.5, { format: { style: "decimal" }, decimals: 0 })).toBe("-1");
    expect(toDisplayText(-0.001, { format: { style: "decimal" }, decimals: 2 })).toBe("0.00");
    expect(numberCellType.toText(1.005, { decimals: 2 })).toBe("1.01");
    expect(numberCellType.toText(-1.5, { decimals: 0 })).toBe("-1");
    expect(numberCellType.toText(12.5, { decimals: 2 })).toBe("12.5");
  });

  it("keeps explicit fraction-digit options over decimals", () => {
    expect(toDisplayText(1.234, { format: { style: "currency", currency: "USD", minimumFractionDigits: 0 }, decimals: 2 })).toBe(
      new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0 }).format(1.23),
    );
  });

  it("stays on the raw value without options.format", () => {
    expect(toDisplayText(1234.5)).toBe("1234.5");
    expect(toDisplayText(null, { format: { style: "currency", currency: "USD" } })).toBe("");
  });

  it("toText stays raw with or without a format", () => {
    expect(numberCellType.toText(1234.5, { format: { style: "currency", currency: "USD" } })).toBe("1234.5");
    expect(numberCellType.toText(0.25, { format: { style: "percent" } })).toBe("0.25");
  });

  it("the cell renders the display text through the shared helper", () => {
    expect(displayText(numberCellType, 1234.5, { format: { style: "currency", currency: "USD" } })).toBe("$1,234.50");
  });

  it("an invalid format falls back to the raw text and dev-warns once per options object", () => {
    const warnSpy = vi.spyOn(console, "warn");
    const bad = { style: "currency" as const }; // no currency
    expect(toDisplayText(5, { format: bad })).toBe("5");
    expect(toDisplayText(5, { format: bad })).toBe("5");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]![0]).toContain("invalid number format options");
  });

  it("two equal fresh format literals warn once and build the failing formatter once", () => {
    const warnSpy = vi.spyOn(console, "warn");
    const constructorSpy = vi.spyOn(Intl, "NumberFormat");
    for (let i = 0; i < 3; i++) expect(toDisplayText(7, { format: { style: "unit" as const } })).toBe("7");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(constructorSpy).toHaveBeenCalledTimes(1);
  });

  it("builds one formatter per equal options and reuses it across renders and decimals", () => {
    const constructorSpy = vi.spyOn(Intl, "NumberFormat");
    const format: Intl.NumberFormatOptions = { style: "currency", currency: "CHF" };
    toDisplayText(1, { format });
    toDisplayText(2, { format });
    toDisplayText(3, { format: { ...format } });
    // a different decimals value needs its own formatter
    toDisplayText(3, { format, decimals: 0 });
    expect(constructorSpy).toHaveBeenCalledTimes(2);
    // different options are a fresh cache entry
    toDisplayText(1, { format: { style: "currency", currency: "SEK" } });
    expect(constructorSpy).toHaveBeenCalledTimes(3);
  });
});

describe("number fromText input validation", () => {
  const fromText = numberCellType.fromText!;

  it.each(["Infinity", "-Infinity", "1e999", "-1e999", "0x10", "0b11", "0o7", "1_000", "NaN", "1e", "--1", "."])(
    "rejects %s",
    (text) => {
      expect(() => fromText(text, undefined)).toThrow();
    },
  );

  it.each([
    ["1,234.50", 1234.5],
    ["1,234,567", 1234567],
    ["-1,234.5", -1234.5],
    ["1.234,50", 1234.5],
    ["1.234.567,5", 1234567.5],
  ])("reads the grouped number %s", (text, expected) => {
    expect(fromText(text, undefined)).toBe(expected);
  });

  it("rejects 1,234 as ambiguous instead of storing 1.234", () => {
    expect(() => fromText("1,234", undefined)).toThrow();
  });

  it("rejects abc instead of clearing the cell", () => {
    expect(() => fromText("abc", undefined)).toThrow();
    expect(fromText("  ", undefined)).toBeNull();
  });

  it.each([
    ["42", 42],
    ["-3.5", -3.5],
    ["+7", 7],
    [" 1,5 ", 1.5],
    [".5", 0.5],
    ["5.", 5],
    ["1e3", 1000],
    ["-2.5E-2", -0.025],
  ])("accepts %s", (text, expected) => {
    expect(fromText(text, undefined)).toBe(expected);
  });

  it("rejects a long digit run with a trailing letter in linear time", () => {
    const start = performance.now();
    expect(() => fromText(`${"1".repeat(200_000)}x`, undefined)).toThrow();
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("number fromText of the column's own formatted text", () => {
  const fromText = numberCellType.fromText!;
  const toDisplayText = numberCellType.toDisplayText!;
  type NumberOptions = Parameters<typeof fromText>[1];
  const usd: NumberOptions = { format: { style: "currency", currency: "USD" }, locale: "en-US" };
  const eurDe: NumberOptions = { format: { style: "currency", currency: "EUR" }, locale: "de-DE" };
  const eurFr: NumberOptions = { format: { style: "currency", currency: "EUR" }, locale: "fr-FR" };
  const jpy: NumberOptions = { format: { style: "currency", currency: "JPY" }, locale: "ja-JP" };
  const chf: NumberOptions = { format: { style: "currency", currency: "CHF" }, locale: "de-CH" };
  const inr: NumberOptions = { format: { style: "currency", currency: "INR" }, locale: "en-IN" };
  const percentUs: NumberOptions = { format: { style: "percent" }, locale: "en-US" };
  const percentDe: NumberOptions = { format: { style: "percent" }, locale: "de-DE" };
  const percentTr: NumberOptions = { format: { style: "percent" }, locale: "tr-TR" };
  const formattedColumns = { usd, eurDe, eurFr, jpy, chf, inr, percentUs, percentDe, percentTr, localeOnly: { locale: "de-DE" } };

  const legacyAccepted = ["42", "-3.5", "+7", " 1,5 ", ".5", "5.", "1e3", "-2.5E-2", "1,234.50", "1,234,567", "-1,234.5", "1.234,50", "1.234.567,5", "1.234", "25", "  ", "7".repeat(70)];
  const legacyRejected = ["1,234", "abc", "Infinity", "0x10", "1_000", "--1", ".", "\u22125", "1\u00a0234"];

  it.each(Object.entries(formattedColumns))("text accepted without a format keeps its value on the %s column", (_, options) => {
    for (const text of legacyAccepted) expect(fromText(text, options), JSON.stringify(text)).toBe(fromText(text, undefined));
    for (const text of legacyRejected) expect(() => fromText(text, options), JSON.stringify(text)).toThrow();
  });

  it.each([
    ["usd", usd, [0, 5, -5, 1234.56, 1234567.89]],
    ["eurDe", eurDe, [0, 5, -5, 1234.56, 1234567.89]],
    ["eurFr", eurFr, [0, 5, -5, 1234.56, 1234567.89]],
    ["chf", chf, [0, 5, -5, 1234.56, 1234567.89]],
    ["jpy", jpy, [0, 5, -5, 1234, 1234567]],
    ["inr", inr, [0, 5, -5, 1234.56]],
    ["percentUs", percentUs, [0.25, 0.05, -0.1]],
    ["percentDe", percentDe, [0.25, 0.05, -0.1]],
    ["percentTr", percentTr, [0.25, 0.05, -0.1]],
    ["percentUs decimals 4", { ...percentUs, decimals: 4 }, [0.1235]],
  ] as const)("reads its own display text back on the %s column", (_, options, values) => {
    for (const value of values) expect(fromText(toDisplayText(value, options), options), toDisplayText(value, options)).toBe(value);
  });

  it.each([
    ["$1,234.56", usd, 1234.56],
    ["$1,234", usd, 1234],
    ["-$5", usd, -5],
    ["$-5", usd, -5],
    ["+$5", usd, 5],
    ["USD 5", usd, 5],
    ["usd5", usd, 5],
    ["5 USD", usd, 5],
    ["$ 1234.5", usd, 1234.5],
    ["$1,234.50", usd, 1234.5],
    ["$0.25", usd, 0.25],
    ["$0", usd, 0],
    ["1.234,56 €", eurDe, 1234.56],
    ["0,50 €", eurDe, 0.5],
    ["1.234 €", eurDe, 1234],
    ["-5 €", eurDe, -5],
    ["€5", eurDe, 5],
    ["EUR 1.234,5", eurDe, 1234.5],
    ["1\u202f234,56\u00a0€", eurFr, 1234.56],
    ["1 234,56 €", eurFr, 1234.56],
    ["\u22125,00 €", eurFr, -5],
    ["CHF-5.00", chf, -5],
    ["CHF 5", chf, 5],
    ["₹1,234.56", inr, 1234.56],
    ["25%", percentUs, 0.25],
    ["12.5%", percentUs, 0.125],
    ["%25", percentUs, 0.25],
    ["-1,250%", percentUs, -12.5],
    ["25 %", percentDe, 0.25],
    ["12,5 %", percentDe, 0.125],
    ["%25", percentTr, 0.25],
    ["-%10", percentTr, -0.1],
    ["%12,5", percentTr, 0.125],
  ] as const)("reads %s", (text, options, expected) => {
    expect(fromText(text, options)).toBe(expected);
  });

  it("reads the formatter's own symbols for ja-JP and de-CH", () => {
    expect(fromText(toDisplayText(1234567, jpy), jpy)).toBe(1234567);
    expect(fromText(toDisplayText(-1234567.89, chf), chf)).toBe(-1234567.89);
  });

  it("reads XLSX formatted text on a currency and a percent column", () => {
    expect(fromText("$1,234.50", usd)).toBe(1234.5);
    expect(fromText("12.5%", percentUs)).toBe(0.125);
  });

  it("rounds and clamps an affixed value like a bare one", () => {
    expect(fromText("$1.239", { ...usd, decimals: 2 })).toBe(1.24);
    expect(fromText("$500", { ...usd, max: 100 })).toBe(100);
    expect(fromText("150%", { ...percentUs, max: 1 })).toBe(1);
  });

  it.each([
    ["€5", usd],
    ["5%", usd],
    ["US$5", usd],
    ["$1.2K", usd],
    ["$5 kg", usd],
    ["($5)", usd],
    ["($5.00)", { ...usd, format: { style: "currency", currency: "USD", currencySign: "accounting" } }],
    ["$1e3", usd],
    ["1E3%", percentUs],
    ["$", usd],
    ["usd", usd],
    ["%", percentUs],
    ["-$-5", usd],
    ["--$5", usd],
    ["$$5", usd],
    ["$5$", usd],
    ["5$%", usd],
    ["$5-", usd],
    ["- $5", usd],
    ["$1,23,456", usd],
    ["$1,2345", usd],
    ["$0,500", usd],
    ["0.500 €", eurDe],
    ["$1,234.", usd],
    ["$.5", usd],
    ["$,5", usd],
    ["$1.234,56", usd],
    ["1,234.56 €", eurDe],
    ["¥5", jpy],
    ["₹12,34,567.89", inr],
    ["25%%", percentUs],
    ["$5", percentUs],
    ["25%", { locale: "de-DE" }],
    [`$${"1".repeat(64)}`, usd],
  ] as const)("refuses %s", (text, options) => {
    expect(() => fromText(text, options)).toThrow();
  });

  it("refuses a long affixed digit run in linear time", () => {
    const start = performance.now();
    expect(() => fromText(`$${"1".repeat(200_000)}`, usd)).toThrow();
    expect(() => fromText(`${"1,".repeat(100_000)}1%`, percentUs)).toThrow();
    expect(performance.now() - start).toBeLessThan(500);
  });
});
