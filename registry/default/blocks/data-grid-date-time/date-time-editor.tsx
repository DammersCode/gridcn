"use client";

import { lazy, Suspense, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCommitGuard, type CellEditorProps } from "@/registry/default/blocks/data-grid/data-grid";
import { columnLabelText, deepMergeLabels, isComposingKey } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DEFAULT_LABELS, displayDateTime, parseDateTime, readDateTimeText, wallText, type DateTimeOptions } from "./date-time-model";
import { dayParts } from "./zoned-time";

// react-day-picker and date-fns load on the first editor open, not with every grid
const Calendar = lazy(() => import("./date-time-calendar"));

const LEADING_DAY = /^\s*(\d{4}-\d{2}-\d{2})(.*)$/s;

/** The local-midnight `Date` of the draft's leading day for the calendar; `undefined` without one. */
function calendarDay(draft: string): Date | undefined {
  const day = LEADING_DAY.exec(draft)?.[1];
  if (!day || readDateTimeText(day)?.kind !== "day") return undefined;
  const [year, month, date] = dayParts(day);
  const local = new Date(0, 0, 1);
  local.setFullYear(year, month - 1, date);
  return local;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The draft with its day replaced by the picked one; the time stays, `00:00` when the draft has none. */
function withPickedDay(draft: string, picked: Date): string {
  const day = `${pad(picked.getFullYear(), 4)}-${pad(picked.getMonth() + 1)}-${pad(picked.getDate())}`;
  const time = LEADING_DAY.exec(draft)?.[2]?.trim().replace(/^[Tt]/, "") ?? "";
  return `${day} ${time === "" ? "00:00" : time}`;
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
}

/** Opens on edit start: a typed input of wall time in the column zone above a calendar. Enter commits, Escape or a click outside discards, and a picked day changes the draft only. */
export function DateTimeEditor({ value, options, onChange, commit, cancel, column, pending, rejectionCount, initialText }: CellEditorProps<unknown, string | null, DateTimeOptions>) {
  const labels = deepMergeLabels(DEFAULT_LABELS, options?.labels);
  const inputRef = useRef<HTMLInputElement>(null);
  const invalidId = useId();
  const opening = value == null ? "" : wallText(value, options);
  const [text, setText] = useState(initialText ?? opening);
  const [invalid, setInvalid] = useState(false);
  const committed = useCommitGuard();
  const cancelled = useCommitGuard();

  const lastRejectionCount = useRef(rejectionCount ?? 0);
  useEffect(() => {
    if ((rejectionCount ?? 0) !== lastRejectionCount.current) committed.reset();
    lastRejectionCount.current = rejectionCount ?? 0;
  }, [rejectionCount, committed]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  const commitDraft = () => {
    let next: string | null;
    // an untouched draft keeps the value, so seconds and the side of a repeated hour survive
    if (text === opening) next = value;
    else {
      try {
        next = parseDateTime(text, options);
      } catch {
        setInvalid(true);
        return;
      }
    }
    if (!committed.tryCommit()) return;
    onChange(next);
    commit({ dx: 0, dy: 1 });
  };

  const discard = () => {
    if (committed.tryCommit()) cancel();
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

  return (
    <Popover
      open
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key" && isComposingKey(details.event)) {
          details.cancel();
          return;
        }
        if (next) return;
        if (details.reason === "escape-key") escape();
        else discard();
      }}
    >
      <PopoverTrigger nativeButton={false} tabIndex={-1} render={<span className="block w-full min-w-0 truncate text-end" />}>
        {displayDateTime(value, options)}
      </PopoverTrigger>
      <PopoverContent
        data-grid-cell-editor=""
        align="start"
        className="w-auto gap-0 p-0 data-open:animate-none data-closed:animate-none"
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === "Escape" && !isComposingKey(event)) escape();
          wrapTab(event);
        }}
      >
        <div className="p-2 pb-0">
          <Input
            ref={inputRef}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setInvalid(false);
            }}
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
        <Suspense fallback={<div aria-busy="true" className="h-72 w-64" />}>
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            onSelect={(date) => {
              if (!date || pending) return;
              setText((draft) => withPickedDay(draft, date));
              setInvalid(false);
              inputRef.current?.focus({ preventScroll: true });
            }}
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}
