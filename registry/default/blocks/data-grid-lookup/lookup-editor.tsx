"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDebouncedInput } from "@/registry/default/hooks/use-debounce";
import { useCellTextInsets, useCommitGuard, useDataGridLabels, type CellEditorProps } from "@/registry/default/blocks/data-grid/data-grid";
import { columnLabelText, emitAddonError, isComposingKey, useDataGridInputDebounce, useDataGridSelector, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import {
  adoptOwner,
  resolveLookupLabels,
  MAX_LOOKUP_TEXT,
  readLookup,
  rememberOption,
  sanitizeOptions,
  type LookupOption,
  type LookupOptions,
  type LookupValue,
} from "./lookup-model";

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

type Fetched = { status: "idle" | "loading" | "ready" | "error"; options: readonly LookupOption[] };

/** Opens on edit start. Typing searches `fetchOptions` after a pause; arrow keys move, Enter or a click picks, Escape cancels. */
export function LookupEditor(props: CellEditorProps<unknown, LookupValue, LookupOptions>) {
  const { value, options, onChange, commit, cancel, column, pending, rejectionCount, initialText, row, rowId } = props;
  const grid = useDataGridStoreApi();
  const gridLocale = useDataGridSelector((s) => s.locale);
  const gridLabels = useDataGridLabels();
  const { align, dir } = useCellTextInsets();
  const labels = resolveLookupLabels({ locale: gridLocale, labels: gridLabels }, options?.labels);
  const minQueryLength = Math.max(0, options?.minQueryLength ?? 0);
  const providerDelay = useDataGridInputDebounce();
  const delayMs = options?.debounceMs ?? providerDelay;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const committed = useCommitGuard({ rejectionCount });
  const cancelled = useCommitGuard();
  const current = readLookup(value);

  const [query, setQuery] = useState((initialText ?? "").slice(0, MAX_LOOKUP_TEXT));
  const input = useDebouncedInput(query, setQuery, { delayMs });
  const [fetched, setFetched] = useState<Fetched>({ status: "idle", options: [] });
  const [active, setActive] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(options);
  const target = useRef({ row, rowId, columnId: column.id });
  useLayoutEffect(() => {
    if (options?.fetchOptions) adoptOwner(grid, column.id, options.fetchOptions, options.labelCacheKey);
    latest.current = options;
    target.current = { row, rowId, columnId: column.id };
  });

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  useEffect(() => {
    const fetchOptions = latest.current?.fetchOptions;
    if (!fetchOptions || query.length < minQueryLength) {
      setFetched({ status: "idle", options: [] });
      return;
    }
    const controller = new AbortController();
    setFetched((prev) => ({ status: "loading", options: prev.options }));
    const load = () =>
      new Promise<unknown>((resolve) => resolve(fetchOptions({ query, signal: controller.signal, ...target.current })))
        .then((answer) => {
          if (controller.signal.aborted) return;
          const list = sanitizeOptions(answer, latest.current?.maxResults);
          for (const option of list) rememberOption(latest.current?.fetchOptions ?? fetchOptions, option);
          setFetched({ status: "ready", options: list });
          setActive(0);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setFetched((prev) => ({ status: "error", options: prev.options }));
          emitAddonError(latest.current?.onError, grid, { code: "lookup-load-failed", message: resolveLookupLabels(grid.getState(), latest.current?.labels).loadFailed, columnId: target.current.columnId, error });
        });
    // a microtask lets a StrictMode remount abort this run before it sends a request
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load();
    });
    return () => controller.abort();
  }, [query, minQueryLength, attempt, grid]);

  const pick = (option: LookupOption) => {
    if (!committed.tryCommit()) return;
    onChange(option);
    commit({ dx: 0, dy: 0 });
  };

  const discard = () => {
    if (committed.tryCommit()) cancel();
  };
  // after Enter the commit guard has fired, so Escape during a pending validation takes its own one-shot cancel
  const escape = () => {
    if (pending ? cancelled.tryCommit() : committed.tryCommit()) cancel();
  };

  const typingPending = input.inputValue !== query;
  const list = fetched.options;
  const activeOption = list[Math.min(active, list.length - 1)];
  const optionId = (index: number) => `${listId}-${index}`;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (Math.min(active, list.length - 1) + step + list.length) % list.length;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (typingPending) input.flush();
      else if (activeOption && fetched.status === "ready") pick(activeOption);
      return;
    }
    if (event.key === "Escape") {
      escape();
      return;
    }
    input.inputProps.onKeyDown(event);
  };

  let statusText = "";
  if (query.length < minQueryLength) statusText = labels.typeMore(minQueryLength - query.length);
  else if (fetched.status === "loading") statusText = labels.searching;
  else if (fetched.status === "error") statusText = labels.loadFailed;
  else if (fetched.status === "ready" && list.length === 0) statusText = labels.noResults;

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
      <PopoverTrigger nativeButton={false} tabIndex={-1} render={<span className="block w-full min-w-0 truncate" />}>
        {current?.label ?? ""}
      </PopoverTrigger>
      <PopoverContent aria-label={columnLabelText(column)} data-grid-cell-editor="" align={align} dir={dir} className="flex max-h-(--available-height) w-64 flex-col gap-0 overflow-y-auto p-0 data-open:animate-none data-closed:animate-none" onKeyDown={wrapTab}>
        <div className="p-1.5">
          <Input
            ref={inputRef}
            {...input.inputProps}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded={list.length > 0}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={activeOption ? optionId(Math.min(active, list.length - 1)) : undefined}
            aria-label={columnLabelText(column)}
            aria-busy={pending || fetched.status === "loading" || undefined}
            readOnly={pending}
            maxLength={MAX_LOOKUP_TEXT}
            dir="auto"
            placeholder={current?.label}
            className="h-8 w-full border-none bg-transparent px-2 shadow-none outline-none focus-visible:ring-0"
          />
        </div>
        <ul id={listId} role="listbox" aria-label={columnLabelText(column)} className={cn("max-h-60 min-h-9 overflow-auto p-1 supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-6 scroll-py-6", list.length === 0 && "hidden")}>
          {list.map((option, index) => (
            <li
              key={option.value}
              id={optionId(index)}
              role="option"
              aria-selected={index === Math.min(active, list.length - 1)}
              data-active={index === Math.min(active, list.length - 1) ? "" : undefined}
              data-current={option.value === current?.value ? "" : undefined}
              className="cursor-default truncate rounded-md px-2 py-1.5 text-sm data-active:bg-accent data-active:text-accent-foreground data-current:font-medium forced-colors:data-active:outline-2 forced-colors:data-active:-outline-offset-2 forced-colors:data-active:outline-[Highlight]"
              onPointerDown={(event) => event.preventDefault()}
              onPointerEnter={() => setActive(index)}
              onClick={() => pick(option)}
            >
              <bdi>{option.label}</bdi>
            </li>
          ))}
        </ul>
        <div role="status" aria-live="polite" className={cn("flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground", statusText === "" && "sr-only")}>
          <span>{statusText}</span>
          {fetched.status === "error" && (
            <Button type="button" size="xs" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
              {labels.retry}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
