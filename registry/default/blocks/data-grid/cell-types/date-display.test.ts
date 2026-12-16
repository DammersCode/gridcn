import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { dateCellType as DateCellType } from "./date";

describe("date display formatting", () => {
  let toDisplayText: NonNullable<typeof DateCellType.toDisplayText>;

  // the first fresh import transforms the date graph; a full compiled run does that in every worker at once
  beforeEach(async () => {
    vi.resetModules();
    toDisplayText = (await import("./date")).dateCellType.toDisplayText!;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  }, 60_000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("formats with displayFormat and locale", () => {
    expect(toDisplayText("2024-03-05", { locale: "de-DE", displayFormat: { year: "numeric", month: "long" } })).toBe("März 2024");
  });

  it("a locale that Intl rejects falls back to the ISO text and dev-warns once", () => {
    const warnSpy = vi.mocked(console.warn);
    const displayFormat = { year: "numeric" as const };
    expect(toDisplayText("2024-03-05", { locale: "de_DE", displayFormat })).toBe("2024-03-05");
    expect(toDisplayText("2024-03-05", { locale: "de_DE", displayFormat })).toBe("2024-03-05");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]![0]).toContain("invalid date format options");
  });

  it("two equal fresh displayFormat literals warn once and build the failing formatter once", () => {
    const warnSpy = vi.mocked(console.warn);
    const constructorSpy = vi.spyOn(Intl, "DateTimeFormat");
    for (let i = 0; i < 3; i++) toDisplayText("2024-03-05", { locale: "fr_FR", displayFormat: { month: "long" } });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(constructorSpy).toHaveBeenCalledTimes(1);
  });

  it("stops warning for new failing formats after 100 keys", () => {
    const warnSpy = vi.mocked(console.warn);
    for (let i = 0; i < 150; i++) toDisplayText("2024-03-05", { locale: `bad_${i}`, displayFormat: { year: "numeric" } });
    expect(warnSpy.mock.calls.length).toBeLessThanOrEqual(100);
  });

  // a vmThreads worker cannot change its zone, so each zone runs the bundled type in a child process
  const OFFSETS: Record<string, number> = { "Europe/Berlin": -60, "America/Los_Angeles": 480, "Pacific/Kiritimati": -840, "Pacific/Apia": -780 };
  const PROBE = `const t = require(process.argv[1]).dateCellType.toDisplayText;
    const show = (iso, displayFormat) => t(iso, { displayFormat });
    console.log(JSON.stringify([
      new Date(2024, 0, 1).getTimezoneOffset(),
      show("2024-03-05", { timeZone: "UTC", dateStyle: "short" }),
      show("2024-03-05", { timeZone: "Asia/Tokyo", dateStyle: "short" }),
      show("2024-03-05", { dateStyle: "short" }),
      show("2011-12-30", { dateStyle: "short" }),
    ]));`;

  it.each(Object.keys(OFFSETS))("a timeZone in displayFormat never moves the stored day in %s", (zone) => {
    const dir = join(process.cwd(), "node_modules", ".date-display-test");
    const bundle = join(dir, "date.cjs");
    buildSync({ entryPoints: [join(__dirname, "date.tsx")], bundle: true, platform: "node", format: "cjs", jsx: "automatic", packages: "external", outfile: bundle, logLevel: "error" });
    const out = execFileSync(process.execPath, ["-e", PROBE, bundle], { env: { ...process.env, TZ: zone } }).toString();
    expect(JSON.parse(out)).toEqual([OFFSETS[zone], "3/5/24", "3/5/24", "3/5/24", "12/30/11"]);
  }, 30_000);
});
