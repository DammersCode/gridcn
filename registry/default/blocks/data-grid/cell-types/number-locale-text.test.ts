import { describe, expect, it } from "vitest";
import { numberCellType } from "./number";

type Options = Parameters<typeof numberCellType.fromText>[1];
const read = (text: string, options: Options) => numberCellType.fromText(text, options);
const readOrRefused = (text: string, options: Options): number | null | "refused" => {
  try {
    return read(text, options);
  } catch {
    return "refused";
  }
};

describe("number text in the column locale", () => {
  it.each([
    ["de-DE", "1.234", 1234],
    ["de-DE", "-1.234", -1234],
    ["de-DE", "1.234,5", 1234.5],
    ["de-DE", "1.234.567", 1234567],
    ["de-DE", "1,5", 1.5],
    ["de-DE", "1234,5", 1234.5],
    ["de-DE", "1234.5", 1234.5],
    ["de-DE", "12.5", 12.5],
    ["de-DE", "0.125", 0.125],
    ["de-DE", "1.2340", 1.234],
    ["de-DE", "1,234.5", 1234.5],
    ["en-US", "1,234", 1234],
    ["en-US", "1.234", 1.234],
    ["en-US", "1,234.5", 1234.5],
    ["en-US", "1,234,567", 1234567],
    ["fr-FR", "1 234,5", 1234.5],
    ["fr-FR", "1 234,5", 1234.5],
    ["fr-FR", "1,5", 1.5],
    ["de-CH", "1'234.5", 1234.5],
    ["es-ES", "12.345", 12345],
    ["en-IN", "1,234", 1234],
  ])("%s reads %j as %d", (locale, text, value) => {
    expect(read(text, { locale })).toBe(value);
  });

  it.each([
    ["de-DE", "1.23.456"],
    ["de-DE", "1.234,5,6"],
    ["en-IN", "12,34,567"],
    ["ar-EG", "١٬٢٣٤"],
  ])("%s refuses %j", (locale, text) => {
    expect(() => read(text, { locale })).toThrow();
  });

  it("keeps the locale-free reading for a column without format or locale", () => {
    expect(read("1.234", undefined)).toBe(1.234);
    expect(() => read("1,234", undefined)).toThrow();
  });

  it("writes a trailing zero to the copy text a dot-grouping locale would read as another number", () => {
    expect(numberCellType.toText(1.234, { locale: "de-DE" })).toBe("1.2340");
    expect(numberCellType.toText(-999.999, { locale: "de-DE", decimals: 3 })).toBe("-999.9990");
    expect(numberCellType.toText(1.234, { locale: "en-US" })).toBe("1.234");
    expect(numberCellType.toText(1.234, undefined)).toBe("1.234");
    expect(numberCellType.toText(1234.567, { locale: "de-DE" })).toBe("1234.567");
  });

  const locales = ["en-US", "de-DE", "fr-FR", "de-CH", "es-ES", "it-IT", "en-IN", "ar-EG"];
  const values = [1234, 1.234, 12.345, -1.234, 999.999, 1234.5, 1234567.891, 0.125, 1.5, -0.5];

  it.each(locales)("%s reads the copy text of every value back to that value", (locale) => {
    for (const options of [{ locale }, { locale, format: { style: "currency", currency: "EUR" } as const }, { locale, decimals: 3 }]) {
      for (const value of values) expect(read(numberCellType.toText(value, options), options)).toBe(value);
    }
  });

  it.each(locales)("%s reads the shown text of every value back to that value, or refuses it", (locale) => {
    for (const options of [{ locale }, { locale, format: { style: "currency", currency: "EUR" } as const }]) {
      for (const value of values) {
        const shown = numberCellType.toDisplayText!(value, options);
        const back = readOrRefused(shown, options);
        const exact = options.format ? Math.round(value * 100) / 100 : value;
        if (back !== "refused") expect(back, `${locale} ${shown}`).toBe(exact);
      }
    }
  });
});
