import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildDefaultLabels } from "../label-defaults";
import DateCalendar, { firstWeekdayOfRegion, SATURDAY_REGIONS, SUNDAY_REGIONS } from "./date-calendar";
import DateTimeCalendar from "@/registry/default/blocks/data-grid-date-time/date-time-calendar";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { DataGridProvider } from "../store";
import { dateCellType } from "./date";

afterEach(cleanup);

const december = new Date(2026, 11, 1);
const labels = { ...buildDefaultLabels("de-DE").grid, calendarPreviousMonth: "Vorheriger Monat", calendarNextMonth: "Nächster Monat", calendarDay: (day: string, { selected }: { selected: boolean }) => `${day}${selected ? ", ausgewählt" : ""}` };

describe.each([
  ["date", DateCalendar],
  ["dateTime", DateTimeCalendar],
])("the %s calendar", (_, Calendar) => {
  it("names the month, the weekdays, and the days in its locale and starts the week on the locale's first day", () => {
    render(<Calendar localeTag="de-DE" labels={labels} mode="single" defaultMonth={december} selected={december} />);
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("Dezember 2026");
    expect(document.body.textContent).toContain("Dezember 2026");
    const weekdays = [...document.querySelectorAll("th[aria-label]")].map((th) => th.getAttribute("aria-label"));
    expect(weekdays[0]).toBe("Montag");
    expect(screen.getByRole("button", { name: "Vorheriger Monat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nächster Monat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dienstag, 1. Dezember 2026, ausgewählt" })).toBeTruthy();
  });

  it("starts the week by the locale's region in an engine without week info", () => {
    const proto = Intl.Locale.prototype;
    const saved = ["getWeekInfo", "weekInfo"].map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
    for (const [key] of saved) Object.defineProperty(proto, key, { configurable: true, value: undefined });
    try {
      render(<Calendar localeTag="de-DE" labels={labels} mode="single" defaultMonth={december} />);
      expect(document.querySelector("th[aria-label]")?.getAttribute("aria-label")).toBe("Montag");
    } finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(proto, key, descriptor);
        else Reflect.deleteProperty(proto, key);
      }
    }
  });

  it("shows bare day numbers in a locale whose day format adds a suffix", () => {
    render(<Calendar localeTag="ja-JP" labels={labels} mode="single" defaultMonth={december} />);
    const days = [...document.querySelectorAll("td button")].map((button) => button.textContent);
    expect(days).toContain("1");
    expect(days.some((day) => day?.includes("日"))).toBe(false);
  });

  it("starts the week on Sunday in en-US and falls back to en-US for a tag Intl refuses", () => {
    const english = buildDefaultLabels("en-US").grid;
    render(<Calendar localeTag="not a tag" labels={english} mode="single" defaultMonth={december} />);
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("December 2026");
    expect(document.querySelector("th[aria-label]")?.getAttribute("aria-label")).toBe("Sunday");
    expect(screen.getByRole("button", { name: "Go to the previous month" })).toBeTruthy();
  });
});

describe.each([
  ["date", dateCellType, "2026-12-01"],
  ["dateTime", dateTimeCellType, "2026-12-01T12:00:00.000Z"],
] as const)("the %s editor in a de-DE grid", (type, cellType, value) => {
  it("shows its calendar in the grid locale with the grid's calendar labels", async () => {
    const column = { id: "when", header: "When", accessorKey: "when", type, ...(type === "date" ? {} : { options: { timeZone: "UTC" } }) };
    const Editor = cellType.Editor;
    render(
      <DataGridProvider locale="de-DE" labels={{ grid: { calendarNextMonth: "Nächster Monat" } }} data={[{ id: "1", when: value }]} columns={[column] as never} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r: { id: string; when: string }) => r.id}>
        <Editor value={value} row={{}} rowId="1" columnId="when" column={column as never} options={{ locale: type === "dateTime" ? "de-DE" : undefined, timeZone: "UTC" }} onChange={() => {}} commit={() => {}} commitValue={() => {}} cancel={() => {}} />
      </DataGridProvider>,
    );
    await waitFor(() => expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("Dezember 2026"));
    expect(screen.getByRole("button", { name: "Nächster Monat" })).toBeTruthy();
  });
});

describe("firstWeekdayOfRegion", () => {
  it("starts the week on Sunday, Monday, Friday, or Saturday by region", () => {
    expect(["US", "DE", "EG", "MV", "SA", "AE", "IR", "AU"].map(firstWeekdayOfRegion)).toEqual([0, 1, 6, 5, 0, 1, 6, 1]);
    expect(firstWeekdayOfRegion(undefined)).toBe(1);
  });

  it("agrees with the week info of the engine", () => {
    const firstDayOf = (region: string) => {
      const tag = new Intl.Locale(`und-${region}`) as Intl.Locale & { getWeekInfo?: (() => { firstDay: number }) | undefined; weekInfo?: { firstDay: number } | undefined };
      return (tag.getWeekInfo?.() ?? tag.weekInfo)?.firstDay ?? Number.NaN;
    };
    if (Number.isNaN(firstDayOf("DE"))) return;
    for (const region of [...SUNDAY_REGIONS, ...SATURDAY_REGIONS, "DE", "GB", "AU", "MV"]) expect(firstWeekdayOfRegion(region), region).toBe(firstDayOf(region) % 7);
  });
});
