// The shadcn CLI rewrites aliases in static import declarations only, so the lazy chunk imports through this file.
import type { ComponentProps } from "react";
import { Calendar } from "@/components/ui/calendar";
import type { DataGridLabels } from "@/registry/default/blocks/data-grid/data-grid";

type CalendarLabels = Pick<DataGridLabels["grid"], "calendarPreviousMonth" | "calendarNextMonth" | "calendarDay">;

// shortcut: a copy of the core's date-calendar.tsx, which the add-on cannot import; share it once data-grid-sdk exports it
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

function firstWeekday(locale: string): 0 | 1 | 2 | 3 | 4 | 5 | 6 | undefined {
  const tag: Intl.Locale & { getWeekInfo?: (() => { firstDay: number }) | undefined; weekInfo?: { firstDay: number } | undefined } = new Intl.Locale(locale);
  const firstDay = (tag.getWeekInfo?.() ?? tag.weekInfo)?.firstDay;
  return firstDay === undefined ? undefined : WEEKDAYS[firstDay % 7];
}

/** The calendar with its month, weekday, and day names from Intl in `localeTag`, and its button names from `labels`. */
export default function LocalizedCalendar({ localeTag, labels, ...props }: ComponentProps<typeof Calendar> & { localeTag: string; labels: CalendarLabels }) {
  let locale = localeTag;
  try {
    new Intl.DateTimeFormat(locale);
  } catch {
    locale = "en-US";
  }
  const format = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat(locale, options);
    return (date: Date) => formatter.format(date);
  };
  const caption = format({ month: "long", year: "numeric" });
  const fullDate = format({ dateStyle: "full" });
  // a day format adds a suffix such as 日 in ja-JP, so the day number goes through a number format
  const digits = new Intl.NumberFormat(locale);
  return (
    <Calendar
      lang={locale}
      weekStartsOn={firstWeekday(locale)}
      formatters={{ formatCaption: caption, formatWeekdayName: format({ weekday: "short" }), formatDay: (date) => digits.format(date.getDate()) }}
      labels={{
        labelGrid: caption,
        labelWeekday: format({ weekday: "long" }),
        labelPrevious: () => labels.calendarPreviousMonth,
        labelNext: () => labels.calendarNextMonth,
        labelDayButton: (date, modifiers) => labels.calendarDay(fullDate(date), { today: modifiers["today"] === true, selected: modifiers["selected"] === true }),
      }}
      {...props}
    />
  );
}
