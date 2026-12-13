"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DEFAULT_LABELS as GRID_LABELS, useCellTextInsets, useCommitGuard, type CellEditorProps } from "@/registry/default/blocks/data-grid/data-grid";
import { columnLabelText, GRID_ROLE_SELECTOR, isComposingKey, mergeLabelLayers, reportCallbackError, useOptionalDataGridLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { boundsOf, DEFAULT_LABELS, displayDateTime, instantMsOf, parseDateTime, readDateTimeText, wallText, zoneOf, type DateTimeLabels, type DateTimeOptions } from "./date-time-model";
import { dayParts, pad, wallPartsOf } from "./zoned-time";

type CalendarComponent = (typeof import("./date-time-calendar"))["default"];
let loadedCalendar: CalendarComponent | null = null;
let calendarLoad: Promise<unknown> | null = null;

// react-day-picker and date-fns load on the first editor open, not with every grid; a failed load reports and the next open loads again
function loadCalendar(): Promise<unknown> {
  return (calendarLoad ??= import("./date-time-calendar").then(
    (module) => (loadedCalendar = module.default),
    (error: unknown) => {
      calendarLoad = null;
      reportCallbackError("the calendar of the dateTime editor failed to load:", error, "[data-grid-date-time]");
    },
  ));
}

/** The calendar once loaded: `null` while it loads, `false` after a failed load. */
function useCalendar(): CalendarComponent | null | false {
  const [calendar, setCalendar] = useState<CalendarComponent | null | false>(() => loadedCalendar);
  useEffect(() => {
    if (calendar !== null) return;
    let alive = true;
    void loadCalendar().then(() => {
      if (alive) setCalendar(() => loadedCalendar ?? false);
    });
    return () => {
      alive = false;
    };
  }, [calendar]);
  return calendar;
}

const LEADING_DAY = /^\s*(\d{4}-\d{2}-\d{2})([\s\S]*)$/;

/** The local-midnight `Date` of the wall day of an instant in the column zone; `undefined` for a zone `Intl` rejects. */
function wallDay(instantMs: number | null, options: DateTimeOptions | undefined): Date | undefined {
  if (instantMs === null) return undefined;
  try {
    const { year, month, day } = wallPartsOf(instantMs, zoneOf(options));
    const local = new Date(0, 0, 1);
    local.setFullYear(year, month - 1, day);
    return local;
  } catch {
    return undefined;
  }
}

/** The local-midnight `Date` of the draft's leading day for the calendar; `undefined` without one. */
function calendarDay(draft: string): Date | undefined {
  const day = LEADING_DAY.exec(draft)?.[1];
  if (!day || readDateTimeText(day)?.kind !== "day") return undefined;
  const [year, month, date] = dayParts(day);
  const local = new Date(0, 0, 1);
  local.setFullYear(year, month - 1, date);
  return local;
}

/** The draft with its day replaced by the picked one; the time stays, `00:00` when the draft has none. */
function withPickedDay(draft: string, picked: Date): string {
  const day = `${pad(picked.getFullYear(), 4)}-${pad(picked.getMonth() + 1)}-${pad(picked.getDate())}`;
  const time = LEADING_DAY.exec(draft)?.[2]?.trim().replace(/^[Tt]/, "") ?? "";
  return `${day} ${time === "" ? "00:00" : time}`;
}

/** Keeps Tab in the popup: Shift+Tab on the first control or the popup goes to the last control, and Tab on the last goes to the first; a lone input, before the calendar loads, keeps the focus. */
function wrapTab(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Tab" || isComposingKey(event)) return;
  const popup = event.currentTarget;
  const controls = [...popup.querySelectorAll<HTMLElement>("input, button, [tabindex]")].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled"));
  const first = controls[0];
  const last = controls.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  const target = event.shiftKey ? (active === first || active === popup ? last : null) : active === last ? first : null;
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
}

/** True when the focus sits on the page, the grid element, or inside the cell that holds `anchor`, so a popup that opens again can take it; a pressed button or link outside the grid keeps it. */
function focusIsFree(anchor: Element | null, pressed: Element | null): boolean {
  const holder = anchor?.ownerDocument.activeElement ?? document.activeElement;
  // WebKit lands the focus of such a press on the page or on the editor's own trigger
  if (pressedOutsideGrid(pressed, anchor)) return false;
  if (!holder || holder === holder.ownerDocument.body) return true;
  return holder === anchor?.closest(GRID_ROLE_SELECTOR) || anchor?.closest('[role="gridcell"]')?.contains(holder) === true;
}

/** The button or link that the last press outside the popup landed on: Safari does not focus it, so the focus rests on the page. */
function usePressedControl() {
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const control = event.target instanceof Element ? event.target.closest('button, a[href], [role="button"]') : null;
      pressed.current = control?.closest("[data-grid-cell-editor]") ? null : control;
    };
    // a key afterwards is a new move of the user, so an earlier press no longer counts
    const onKey = () => (pressed.current = null);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return pressed;
}

const pressedOutsideGrid = (pressed: Element | null, anchor: Element | null) => pressed?.isConnected === true && anchor?.closest(GRID_ROLE_SELECTOR)?.contains(pressed) !== true;

/** Opens on edit start: a typed input of wall time in the column zone above a calendar. Enter commits and moves down, Escape discards, any other close commits a changed draft that parses and keeps the value otherwise, and a picked day changes the draft only. */
export function DateTimeEditor({ value, options, onChange, commit, cancel, column, pending, rejectionCount, initialText }: CellEditorProps<unknown, string | Date | null, DateTimeOptions>) {
  const allLabels = useOptionalDataGridLabels() ?? GRID_LABELS;
  const { align, dir } = useCellTextInsets();
  const labels = mergeLabelLayers<DateTimeLabels>(DEFAULT_LABELS, allLabels.dateTime, options?.labels);
  const gridLabels = allLabels.grid;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const invalidId = useId();
  const [text, setText] = useState(() => initialText ?? (value == null ? "" : wallText(value, options)));
  const touched = useRef(initialText !== undefined);
  const setDraft = (draft: string | ((current: string) => string)) => {
    touched.current = true;
    setText(draft);
  };
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(true);
  // Whether a reopened popup takes the focus, fixed when the rejection lands and kept until it closes.
  const reopenFocus = useRef<boolean | null>(null);
  const pressed = usePressedControl();
  const refocusFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(refocusFrame.current), []);
  const committed = useCommitGuard({
    rejectionCount,
    onRejected: () => {
      // a close during the validation hid the popup; the rejected edit stays, so its popup shows again
      if (open) return;
      reopenFocus.current = focusIsFree(triggerRef.current, pressed.current);
      setOpen(true);
      // a sync rejection lands before the popup unmounts, so its ref does not run again
      if (!reopenFocus.current) return;
      inputRef.current?.focus({ preventScroll: true });
      // WebKit finishes the focus move of the outside press after this call and lands on the grid.
      refocusFrame.current = requestAnimationFrame(() => {
        if (reopenFocus.current && focusIsFree(triggerRef.current, pressed.current)) inputRef.current?.focus({ preventScroll: true });
      });
    },
  });
  const cancelled = useCommitGuard();

  // The portal commits its content one render after mount; a mount effect would read a null ref.
  const setInputRef = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    if (!el || reopenFocus.current === false) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  // `undefined` when the draft does not parse
  const draftValue = (): string | Date | null | undefined => {
    try {
      // a touched draft in a repeated hour keeps the side of the value it replaces
      return parseDateTime(text, options, instantMsOf(value));
    } catch {
      return undefined;
    }
  };

  // an untouched draft writes nothing, so seconds, the side of a repeated hour, and an app write during the edit survive
  const commitDraft = () => {
    const next = touched.current ? draftValue() : null;
    if (next === undefined) {
      setInvalid(true);
      return;
    }
    if (!committed.tryCommit()) return;
    if (touched.current) onChange(next);
    commit({ dx: 0, dy: 1 });
  };

  const discard = () => {
    if (committed.tryCommit()) cancel();
  };
  // an outside press or touch tap commits a changed draft in place, as the longText editor does
  const closeDraft = () => {
    const next = touched.current ? draftValue() : undefined;
    if (next === undefined) discard();
    else if (committed.tryCommit()) {
      onChange(next);
      commit({ dx: 0, dy: 0 });
    }
  };
  // after Enter the commit guard has fired, so Escape during a pending validation takes its own one-shot cancel
  const escape = () => {
    if (pending ? cancelled.tryCommit() : committed.tryCommit()) cancel();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter or Escape during IME composition confirms or cancels the composition, not the edit.
    if (isComposingKey(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      commitDraft();
    } else if (event.key === "Escape") {
      escape();
    }
  };

  const selected = calendarDay(text);
  const bounds = boundsOf(options);
  const before = wallDay(bounds.min, options);
  const after = wallDay(bounds.max, options);
  const disabled = [...(before ? [{ before }] : []), ...(after ? [{ after }] : [])];
  const Calendar = useCalendar();

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key" && isComposingKey(details.event)) {
          details.cancel();
          return;
        }
        if (next) return;
        setOpen(false);
        reopenFocus.current = null;
        if (details.reason === "escape-key") escape();
        else closeDraft();
      }}
    >
      <PopoverTrigger nativeButton={false} tabIndex={-1} render={<span ref={triggerRef} className="block w-full min-w-0 truncate text-end" />}>
        {displayDateTime(value, options)}
      </PopoverTrigger>
      <PopoverContent
        aria-label={columnLabelText(column)}
        data-grid-cell-editor=""
        // Base UI's open-focus would take the focus from a control the user moved to; the input ref owns it.
        initialFocus={false}
        // a press on a button or link outside keeps the focus off the trigger, also where Safari did not focus it
        finalFocus={() => !pressedOutsideGrid(pressed.current, triggerRef.current)}
        align={align}
        dir={dir}
        className="w-auto gap-0 p-0 data-open:animate-none data-closed:animate-none"
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === "Escape" && !isComposingKey(event)) escape();
          wrapTab(event);
        }}
      >
        <div className="p-2 pb-0">
          <Input
            ref={setInputRef}
            value={text}
            onChange={(event) => {
              setDraft(event.target.value);
              setInvalid(false);
            }}
            // React fires no onChange when typed text replaces equal text, but the user still typed it
            onInput={() => (touched.current = true)}
            onKeyDown={onKeyDown}
            // readOnly, not disabled: a disabled input swallows Escape while an async validation is pending.
            readOnly={pending}
            aria-busy={pending || undefined}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? invalidId : undefined}
            aria-label={columnLabelText(column)}
            dir="auto"
            placeholder={labels.placeholder}
            className="h-8 w-full"
          />
          {invalid && (
            <p id={invalidId} role="alert" className="px-1 pt-1 text-xs text-destructive">
              {labels.invalid}
            </p>
          )}
        </div>
        {Calendar ? (
          <Calendar
            localeTag={options?.locale ?? "en-US"}
            labels={gridLabels}
            mode="single"
            selected={selected}
            disabled={disabled}
            {...(selected ? { defaultMonth: selected } : {})}
            onSelect={(date) => {
              if (!date || pending) return;
              setDraft((draft) => withPickedDay(draft, date));
              setInvalid(false);
              inputRef.current?.focus({ preventScroll: true });
            }}
          />
        ) : (
          Calendar === null && <div aria-busy="true" className="h-72 w-64" />
        )}
      </PopoverContent>
    </Popover>
  );
}
