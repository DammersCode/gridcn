import { describe, expect, it } from "vitest";
import { withGridLocale } from "../store/compute";
import { dateCellType } from "./date";
import { UnparseableTextError } from "./safe-from-text";

describe("date text reads in the locale order", () => {
  it("reads day-first text in de-DE and en-GB, month-first in en-US", () => {
    expect(dateCellType.fromText("03.11.2026", { locale: "de-DE" })).toBe("2026-11-03");
    expect(dateCellType.fromText("30.11.2026", { locale: "de-DE" })).toBe("2026-11-30");
    expect(dateCellType.fromText("03/11/2026", { locale: "en-GB" })).toBe("2026-11-03");
    expect(dateCellType.fromText("03/11/2026", { locale: "en-US" })).toBe("2026-03-11");
    expect(dateCellType.fromText("03/11/2026")).toBe("2026-03-11");
  });

  it("refuses a day that the locale order makes invalid", () => {
    expect(() => dateCellType.fromText("11.30.2026", { locale: "de-DE" })).toThrow(UnparseableTextError);
    expect(() => dateCellType.fromText("31.02.2026", { locale: "de-DE" })).toThrow(UnparseableTextError);
  });

  it("reads year-first text in ja-JP and month names of the locale", () => {
    expect(dateCellType.fromText("2026/11/03", { locale: "ja-JP" })).toBe("2026-11-03");
    expect(dateCellType.fromText("11 März 2026", { locale: "de-DE" })).toBe("2026-03-11");
    expect(dateCellType.fromText("3. Nov. 2026", { locale: "de-DE" })).toBe("2026-11-03");
  });

  it("reads text that starts with a four-digit year as year, month, day in every locale", () => {
    for (const locale of ["de-DE", "en-GB", "fr-FR", "en-US", "ja-JP"]) {
      expect(dateCellType.fromText("2026/11/03", { locale })).toBe("2026-11-03");
      expect(dateCellType.fromText("2026.11.03", { locale })).toBe("2026-11-03");
      expect(dateCellType.fromText("2026-11-3", { locale })).toBe("2026-11-03");
    }
  });

  it("a date column follows the grid locale without a displayFormat, and keeps its ISO display", () => {
    const [column] = withGridLocale([{ id: "d", type: "date" } as never], "de-DE", undefined);
    const options = (column as { options?: never }).options;
    expect(dateCellType.fromText("03.11.2026", options)).toBe("2026-11-03");
    expect(dateCellType.toDisplayText!("2026-11-03", options)).toBe("2026-11-03");
  });
});
