import { cn } from "@/lib/utils";
import { toSafeText } from "./safe-text";
import { rejectText } from "./safe-from-text";
import { createFormatterCache, formatKey } from "./formatter-cache";
import { use, useEffect, useRef, useState, type ChangeEvent, type ComponentProps, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import { CalendarIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { CellEditorProps, CellRenderProps, CellType, GridCellTypes } from "../types";
import { CellSpan } from "./cell-span";
import { operatorsForColumnType } from "./capabilities";
import { displayText } from "./display-text";
import { useCommitGuard } from "../interaction/use-commit-guard";
import { isFocusFree, isPressOutsideGrid, usePressedControl } from "../interaction/focus-is-free";
import { useCellTextInsets, useNoteEditDraft, useRejectDraft } from "../interaction/use-cell-editor";
import { isComposingKey } from "../interaction/is-composing-key";
import { DataGridStoreContext } from "../store/store-context";
import { columnLabelText } from "../columns/column-format-helpers";
import { compareIsoDates } from "../sort-filter/builtin-compare";
import { lazyPart } from "./lazy-part";
import { at as itemAt, fieldOf, invariant, isDefined } from "../lib/typed";

const IMPLIED_DATE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium" };
// react-day-picker and date-fns load on the first calendar open, not with every grid
const useCalendar = lazyPart(() => import("./date-calendar"), "the calendar of the date editor failed to load:");

/** The calendar once loaded; a busy placeholder while it loads, nothing after a failed load. */
function LazyCalendar(props: ComponentProps<(typeof import("./date-calendar"))["default"]>) {
  const Calendar = useCalendar();
  return Calendar ? <Calendar {...props} /> : Calendar === null && <div aria-busy="true" className="h-72 w-64" />;
}

/** Calendar-validity probe for an ISO-shaped `yyyy-mm-dd`: UTC so no time-zone can shift a day; `setUTCFullYear` (unlike the `Date.UTC` constructor) maps 0-99 to themselves, so `0026-01-01` stays 0026. */
function isRealIsoDate(iso: string): boolean {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number]; // a validated ISO date splits into exactly three numbers
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/** Keeps Tab in the popup: Shift+Tab on the first control or the popup goes to the last control, and Tab on the last goes to the first; a lone control keeps the browser's Tab. */
function wrapTab(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Tab" || isComposingKey(event)) return;
  const popup = event.currentTarget;
  const controls = [...popup.querySelectorAll<HTMLElement>("input, button, [tabindex]")].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled"));
  const first = controls[0];
  const last = controls.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  const target = event.shiftKey ? (active === first || active === popup ? last : null) : active === last && last !== first ? first : null;
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
}

const MONTH_NAME_PREFIXES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** True when the input itself names the parsed year, month, and day, so `Date` did not roll an invalid day into the next month. */
function inputNamesDate(input: string, year: number, month: number, day: number): boolean {
  const numbers = (input.match(/\d+/g) ?? []).map(Number);
  const take = (matches: (n: number) => boolean): boolean => {
    const at = numbers.findIndex(matches);
    if (at === -1) return false;
    numbers.splice(at, 1);
    return true;
  };
  if (!take((n) => n === year) && !take((n) => n < 100 && n === year % 100)) return false;
  if (!take((n) => n === day)) return false;
  const namedMonths = new Set((input.toLowerCase().match(/[a-z]+/g) ?? []).map((word) => word.slice(0, 3)).filter((prefix) => MONTH_NAME_PREFIXES.includes(prefix)));
  if (namedMonths.size > 1) return false;
  return take((n) => n === month) || namedMonths.has(itemAt(MONTH_NAME_PREFIXES, month - 1));
}

type DatePart = "year" | "month" | "day";
const partOrders = new Map<string, DatePart[]>();
const monthNameTables = new Map<string, Map<string, number>>();
const MAX_CACHED_LOCALES = 16;
const NUMERIC_DATE_RE = /^(\d{1,4})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{1,4})\.?$/;
const DEFAULT_READ_LOCALE = "en-US";
const GRID_LOCALE = Symbol.for("gridcn.grid-locale");

/** Caches one value per locale; the 16 most recent stay. */
function cacheForLocale<T>(cache: Map<string, T>, locale: string, value: T): void {
  const oldest = cache.keys().next();
  if (cache.size >= MAX_CACHED_LOCALES && !oldest.done) cache.delete(oldest.value);
  cache.set(locale, value);
}

function datePartOrder(locale: string): DatePart[] {
  let order = partOrders.get(locale);
  if (!order) {
    try {
      const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(2006, 10, 3));
      order = parts.map((part) => part.type).filter((type): type is DatePart => type === "year" || type === "month" || type === "day");
    } catch {
      order = [];
    }
    if (order.length !== 3) order = ["month", "day", "year"];
    cacheForLocale(partOrders, locale, order);
  }
  return order;
}

function readMonthNames(locale: string): Map<string, number> {
  const table = new Map<string, number>();
  try {
    for (const options of [{ month: "long" }, { month: "short" }, { day: "numeric", month: "long" }, { day: "numeric", month: "short" }] as const) {
      const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
      for (let month = 0; month < 12; month++) {
        const name = formatter.formatToParts(new Date(Date.UTC(2006, month, 15))).find((part) => part.type === "month")?.value;
        if (name) table.set(name.toLowerCase().replace(/\.$/, ""), month + 1);
      }
    }
  } catch {
    // an invalid locale reads no month names; the Date fallback still applies
  }
  return table;
}

function monthNames(locale: string): Map<string, number> {
  let table = monthNameTables.get(locale);
  if (!table) {
    table = readMonthNames(locale);
    cacheForLocale(monthNameTables, locale, table);
  }
  return table;
}

const expandYear = (text: string): number | null => (text.length === 4 ? Number(text) : text.length <= 2 ? Number(text) + (Number(text) < 50 ? 2000 : 1900) : null);

function isoFromParts(year: number | null, month: number, day: number): string | null {
  if (year === null) return null;
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isRealIsoDate(iso) ? iso : null;
}

/** Reads numeric text in the locale's part order (a year-first locale refuses a year-last text), or text that starts with a four-digit year as year, month, day, or a day, a month name of the locale, and a year. `undefined`: not this shape, so the caller falls back to `Date`; `null`: this shape, but not a real day. */
function readLocaleDate(written: string, locale: string): string | null | undefined {
  const numeric = NUMERIC_DATE_RE.exec(written);
  if (numeric) {
    const [first, second, third] = [itemAt(numeric, 1), itemAt(numeric, 2), itemAt(numeric, 3)];
    const order = datePartOrder(locale);
    if (first.length === 4) return isoFromParts(Number(first), Number(second), Number(third));
    if (order[0] === "year") return null;
    const values = Object.fromEntries(order.map((part, index) => [part, itemAt([first, second, third], index)])) as Record<DatePart, string>; // order lists each date part once, so every key is filled
    return isoFromParts(expandYear(values.year), Number(values.month), Number(values.day));
  }
  const words = written.toLowerCase().match(/\p{L}+/gu) ?? [];
  const table = monthNames(locale);
  const named = words.map((word) => table.get(word)).filter(isDefined);
  const numbers = written.match(/\d+/g) ?? [];
  if (named.length !== 1 || numbers.length !== 2) return undefined;
  const yearText = numbers.find((number) => number.length === 4);
  const dayText = numbers.find((number) => number.length <= 2);
  return yearText && dayText ? isoFromParts(Number(yearText), itemAt(named, 0), Number(dayText)) : undefined;
}

// anchored time grammar: hh:mm[:ss[.f]] [AM|PM] [Z | [GMT|UTC]+hh[:]mm] [(zone name)]; the lookbehind keeps whitespace runs linear
const TIME_PART_RE = /(?:[Tt]|(?<![\s,]),?\s+)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AaPp][Mm])?(?:\s*(?:[Zz]|(?:GMT|UTC)?[+-]\d{2}:?\d{2}))?(?:\s*\([^()]*\))?$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalizes any Date-parseable input to its ISO `yyyy-mm-dd` date part; null when unparseable, calendar-invalid, or out of range. ISO text with a time stores its local calendar day; other text stores the day it writes. */
function toIsoDatePart(input: string, options?: GridCellTypes["date"]["options"]): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  // the written date, without its time part, is what must be a real calendar day
  const written = trimmed.replace(TIME_PART_RE, "");
  let isoDate: string;
  if (ISO_DATE_RE.test(written) && written === trimmed) {
    // the shape check is not a calendar check — 2026-02-30 matches it and must not commit
    if (!isRealIsoDate(trimmed)) return null;
    isoDate = trimmed;
  } else {
    if (ISO_DATE_RE.test(written) && !isRealIsoDate(written)) return null;
    const localeRead = ISO_DATE_RE.test(written) ? undefined : readLocaleDate(written, options?.locale ?? DEFAULT_READ_LOCALE);
    if (localeRead === null) return null;
    if (localeRead !== undefined) {
      isoDate = localeRead;
    } else {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) return null;
      const writtenDate = new Date(written);
      if (Number.isNaN(writtenDate.getTime())) return null;
      if (!inputNamesDate(written, writtenDate.getFullYear(), writtenDate.getMonth() + 1, writtenDate.getDate())) return null;
      // use local getters, not toISOString(), so a locale-parsed date (local midnight) doesn't shift a day across UTC
      isoDate = localDateToIsoDatePart(parsed);
    }
  }
  if (options?.min !== undefined && isoDate < options.min) return null;
  if (options?.max !== undefined && isoDate > options.max) return null;
  return isoDate;
}

/** Parses an ISO `yyyy-mm-dd` date part as a local-midnight `Date` for the Calendar; null for anything else. */
function isoDatePartToLocalDate(isoDate: string | null): Date | undefined {
  if (isoDate == null || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return undefined;
  // regex above guarantees exactly 3 numeric "-"-separated parts
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day);
}

/** The calendar days outside `min` and `max`, which `fromText` also refuses. */
function outsideRange(options: GridCellTypes["date"]["options"] | undefined) {
  const min = isoDatePartToLocalDate(options?.min ?? null);
  const max = isoDatePartToLocalDate(options?.max ?? null);
  return [...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])];
}

/** Local-midnight `Date` back to its ISO `yyyy-mm-dd` part (mirrors `toIsoDatePart`'s local-getter approach). */
function localDateToIsoDatePart(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const cachedDateFormatter = createFormatterCache<Intl.DateTimeFormat>("invalid date format options, showing the ISO text");

/** Formatters keyed by serialized options, so a re-created column literal reuses one (build ~38us, reuse ~0.7us). `null` when the options are invalid. */
function getDateFormatter(locale: string, format: Intl.DateTimeFormatOptions): Intl.DateTimeFormat | null {
  return cachedDateFormatter(`${locale}|${formatKey(format)}`, () => new Intl.DateTimeFormat(locale, { ...format, timeZone: "UTC" }));
}

/** Formats an ISO date part per the column's `displayFormat`/`locale`, falling back to the raw ISO text. */
function formatDateDisplay(value: string | null, options?: GridCellTypes["date"]["options"]): string {
  const text = toSafeText(value);
  // a locale alone implies the medium date style
  const displayFormat = options?.displayFormat ?? (options?.locale && !fieldOf(options, GRID_LOCALE) ? IMPLIED_DATE_FORMAT : undefined);
  if (!displayFormat) return text;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!parts) return text;
  // UTC noon formatted in UTC shows the stored day in every zone, also on a day a zone skipped
  const date = new Date(0);
  date.setUTCFullYear(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  date.setUTCHours(12);
  // pinned default: server and browser Intl defaults can differ -> SSR hydration mismatch
  const formatter = getDateFormatter(options?.locale ?? "en-US", displayFormat);
  return formatter ? formatter.format(date) : text;
}

function DateCell({ value, options }: CellRenderProps<unknown, string | null, GridCellTypes["date"]["options"]>) {
  return <CellSpan text={displayText(dateCellType, value, options)} />;
}

/** Popover + Calendar (shadcn date-picker pattern): opens on edit start; picking a date commits and stays; a small typed-input above the calendar accepts ISO or Date.parse-able text with Enter to commit, and an outside press commits a typed draft that reads as a day. With `calendarTrigger` the calendar stays closed until the input group's calendar button opens it. */
function DateEditor({
  value,
  options,
  onChange,
  commit,
  cancel,
  column,
  pending,
  rejectionCount,
  initialText,
}: CellEditorProps<unknown, string | null, GridCellTypes["date"]["options"]>) {
  const store = use(DataGridStoreContext);
  invariant(store, "The date editor renders inside a data grid.");
  const labels = useStore(store, (state) => state.labels);
  const gridLocale = useStore(store, (state) => state.locale);
  const rejectDraft = useRejectDraft();
  const noteDraft = useNoteEditDraft();
  const inputRef = useRef<HTMLInputElement>(null);
  const { triggerRef, measure, align, dir } = useCellTextInsets();
  const [text, setText] = useState(() => initialText ?? dateCellType.toText(value));
  const touched = useRef(initialText !== undefined);
  const [open, setOpen] = useState(true);
  const calendarTrigger = options?.calendarTrigger === true;
  const [calendarOpen, setCalendarOpen] = useState(!calendarTrigger);
  // Whether a reopened popup takes the focus, fixed when the rejection lands and kept until it closes, since Base UI can ask twice.
  const reopenFocus = useRef<boolean | null>(null);
  const pressed = usePressedControl();
  const committed = useCommitGuard({
    rejectionCount,
    onRejected: () => {
      // a click outside closed the popup during the validation; the rejected edit stays, so its popup shows again
      if (open) return;
      reopenFocus.current = isFocusFree(triggerRef.current, pressed.current);
      setOpen(true);
    },
  });
  const cancelled = useCommitGuard();

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  const commitValue = (nextValue: string | null, movement?: { dx: number; dy: number }) => {
    if (!committed.tryCommit()) return;
    onChange(nextValue);
    commit(movement);
  };

  const discard = () => {
    if (committed.tryCommit()) cancel();
  };
  // `undefined` when the draft names no day the column takes
  const draftValue = (): string | null | undefined => {
    try {
      return dateCellType.fromText(text, options);
    } catch {
      return undefined;
    }
  };
  const commitDraft = () => {
    const next = draftValue();
    if (next === undefined) rejectDraft(undefined);
    else commitValue(next, { dx: 0, dy: 1 });
  };
  // an outside press commits a typed draft that reads as a day, as the longText editor does
  const closeDraft = () => {
    const next = touched.current ? draftValue() : undefined;
    if (next === undefined) discard();
    else commitValue(next, { dx: 0, dy: 0 });
  };
  // after Enter the commit guard has fired, so Escape during a pending validation takes its own one-shot cancel
  const escape = () => {
    if (pending ? cancelled.tryCommit() : committed.tryCommit()) cancel();
  };

  const inputProps = {
    ref: inputRef,
    value: text,
    // readOnly, not disabled: a disabled input swallows Escape while an async validation is pending.
    readOnly: pending,
    // ISO date text is direction-neutral, so it must not inherit the grid's layout direction.
    dir: "auto" as const,
    placeholder: labels.grid.datePlaceholder,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      touched.current = true;
      setText(e.target.value);
      noteDraft(e.target.value);
    },
    // React fires no onChange when typed text replaces equal text, but the user still typed it
    onInput: () => {
      touched.current = true;
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      // Enter or Escape during IME composition confirms or cancels the composition, not the edit.
      if (isComposingKey(e)) return;
      if (e.key === "Enter") {
        if (touched.current) commitDraft();
        else if (committed.tryCommit()) commit({ dx: 0, dy: 1 });
      } else if (e.key === "Escape") {
        escape();
      }
    },
    "aria-label": columnLabelText(column),
  };
  const selectedDay = isoDatePartToLocalDate(value);

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key" && isComposingKey(details.event)) {
          details.cancel();
          return;
        }
        setOpen(next);
        if (!next) reopenFocus.current = null;
        if (next) return;
        if (details.reason === "escape-key") escape();
        else closeDraft();
      }}
    >
      <PopoverTrigger
        nativeButton={false}
        tabIndex={-1}
        render={<span ref={triggerRef} className="block w-full min-w-0 truncate text-end" />}
      >
        {displayText(dateCellType, value, options)}
      </PopoverTrigger>
      <PopoverContent
        aria-label={columnLabelText(column)}
        data-grid-cell-editor=""
        initialFocus={() => reopenFocus.current ?? true}
        // a press on a button or link outside keeps the focus off the trigger, also where Safari did not focus it
        finalFocus={() => !isPressOutsideGrid(pressed.current, triggerRef.current)}
        align={align}
        dir={dir}
        alignOffset={() => -measure().start}
        sideOffset={() => measure().textBottomToCellBottom}
        className="flex max-h-(--available-height) w-auto flex-col overflow-y-auto p-0 data-open:animate-none data-closed:animate-none"
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key === "Escape" && !isComposingKey(e)) escape();
          wrapTab(e);
        }}
      >
        <div className={cn("p-2", calendarOpen && "pb-0", calendarTrigger && "min-w-56")}>
          {calendarTrigger ? (
            <InputGroup>
              <InputGroupInput {...inputProps} />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-xs"
                  aria-label={labels.grid.dateCalendarAriaLabel}
                  aria-expanded={calendarOpen}
                  onClick={() => setCalendarOpen((next) => !next)}
                >
                  <CalendarIcon aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          ) : (
            <Input {...inputProps} className="h-8 w-full border-none bg-transparent px-2 shadow-none outline-none focus-visible:ring-0" />
          )}
        </div>
        {calendarOpen && (
          <div className="min-h-24 overflow-y-auto supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-6 scroll-py-6">
            <LazyCalendar
              localeTag={options?.locale ?? gridLocale}
              labels={labels.grid}
              mode="single"
              selected={selectedDay}
              {...(selectedDay ? { defaultMonth: selectedDay } : {})}
              disabled={outsideRange(options)}
              onSelect={(date) => {
                if (!date) return;
                const day = localDateToIsoDatePart(date);
                // a min or max that is no plain date disables no day, so the check of typed text decides here too
                if (toIsoDatePart(day, options) === null) return;
                // a rejected pick stays stashed in the grid, so a later Enter sends the shown text instead
                touched.current = true;
                commitValue(day, { dx: 0, dy: 0 });
              }}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** `date`: ISO `yyyy-mm-dd` storage; fromText accepts ISO or any Date.parse-able string, normalized and range-checked against min/max, returns null for blank text, and rejects the rest. */
export const dateCellType: CellType<unknown, string | null, GridCellTypes["date"]["options"]> = {
  Cell: DateCell,
  Editor: DateEditor,
  numeric: true,
  filter: { operators: operatorsForColumnType("date"), valueInput: "date" },
  toText: (value) => toSafeText(value),
  toDisplayText: (value, options) => formatDateDisplay(value, options),
  fromText: (text, options) => toIsoDatePart(text, options) ?? (text.trim() ? rejectText() : null),
  clearValue: () => null,
  isEmpty: (value) => value == null,
  compare: compareIsoDates,
  align: "end",
};
