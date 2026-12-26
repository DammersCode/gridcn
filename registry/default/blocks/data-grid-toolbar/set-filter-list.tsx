"use client";

import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDataGridInputDebounce } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { useDebounce } from "@/registry/default/hooks/use-debounce";

export const SET_FILTER_ROW_HEIGHT = 28;
const OVERSCAN = 8;
const VIEWPORT_ROWS = 8;
const VIEWPORT_HEIGHT = SET_FILTER_ROW_HEIGHT * VIEWPORT_ROWS;

const countFormats = new Map<string, Intl.NumberFormat>();
const MAX_COUNT_FORMATS = 16;

function formatCount(count: number, locale: string): string {
  let format = countFormats.get(locale);
  if (!format) {
    if (countFormats.size >= MAX_COUNT_FORMATS) countFormats.clear();
    countFormats.set(locale, (format = new Intl.NumberFormat(locale)));
  }
  return format.format(count);
}

export type SetFilterOption = { key: string; label: string; count?: number | undefined };

/** A search box value plus its debounced `query`, waiting the provider's `inputDebounceMs`. */
export function useDebouncedSearch() {
  const delayMs = useDataGridInputDebounce();
  const [draft, onChange] = useState("");
  const query = useDebounce(draft, delayMs);
  return { draft, query, onChange };
}

/** The options whose label contains `query`, compared as plain case-insensitive text. */
export function filterSetOptions(options: readonly SetFilterOption[], query: string): readonly SetFilterOption[] {
  const needle = query.toLowerCase();
  return needle === "" ? options : options.filter((option) => option.label.toLowerCase().includes(needle));
}

export type SetFilterListProps = {
  options: readonly SetFilterOption[];
  checked: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onEnter: () => void;
  idPrefix: string;
  ariaLabel: string;
  className?: string | undefined;
  listRef?: Ref<HTMLDivElement> | undefined;
  /** BCP 47 tag that formats the option counts. Default `"en-US"`. */
  locale?: string | undefined;
};

/** Virtualized multi-select listbox with fixed-height rows; only the rows near the viewport mount. */
export function SetFilterList(props: SetFilterListProps): ReactNode {
  const { options, checked, onToggle, onEnter, idPrefix, ariaLabel, className, listRef, locale = "en-US" } = props;
  const [scrollTop, setScrollTop] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const lastIndex = options.length - 1;
  const active = Math.min(activeIndex, Math.max(lastIndex, 0));

  const first = Math.max(0, Math.floor(scrollTop / SET_FILTER_ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(lastIndex, Math.ceil((scrollTop + VIEWPORT_HEIGHT) / SET_FILTER_ROW_HEIGHT) + OVERSCAN);
  const optionId = (index: number) => `${idPrefix}-option-${index}`;

  const reveal = (list: HTMLElement, index: number) => {
    const top = index * SET_FILTER_ROW_HEIGHT;
    if (top - SET_FILTER_ROW_HEIGHT < list.scrollTop) list.scrollTop = Math.max(0, top - SET_FILTER_ROW_HEIGHT);
    else if (top + 2 * SET_FILTER_ROW_HEIGHT > list.scrollTop + list.clientHeight) list.scrollTop = top + 2 * SET_FILTER_ROW_HEIGHT - list.clientHeight;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const move = (to: number) => {
      event.preventDefault();
      const next = Math.min(Math.max(to, 0), lastIndex);
      setActiveIndex(next);
      reveal(event.currentTarget, next);
    };
    switch (event.key) {
      case "ArrowDown":
        return move(active + 1);
      case "ArrowUp":
        return move(active - 1);
      case "Home":
        return move(0);
      case "End":
        return move(lastIndex);
      case " ": {
        event.preventDefault();
        const option = options[active];
        if (option) onToggle(option.key);
        return;
      }
      case "Enter":
        event.preventDefault();
        onEnter();
        return;
    }
  };

  const toggleRef = useRef(onToggle);
  useEffect(() => {
    toggleRef.current = onToggle;
  });
  const select = useCallback((index: number, key: string) => {
    setActiveIndex(index);
    toggleRef.current(key);
  }, []);

  const rows = Array.from({ length: Math.max(0, last - first + 1) }, (_, offset) => {
    const index = first + offset;
    const option = at(options, index);
    return (
      <SetFilterRow
        key={option.key}
        id={optionId(index)}
        optionKey={option.key}
        label={option.label}
        count={option.count}
        locale={locale}
        index={index}
        setSize={options.length}
        selected={checked.has(option.key)}
        isActive={index === active}
        onSelect={select}
      />
    );
  });

  return (
    // Shrinks in a low popup; min-h-22 is the three rows reveal() needs.
    <div className={cn("flex min-h-22 flex-col rounded-md border border-input has-focus-visible:ring-2 has-focus-visible:ring-ring/50", className)}>
      <div
        ref={listRef}
        role="listbox"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-multiselectable="true"
        aria-activedescendant={active >= first && active <= last ? optionId(active) : undefined}
        // scroll-fade-7 is one 28px row, the margin reveal() keeps.
        className="relative overflow-y-auto rounded-[inherit] outline-hidden supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-7"
        style={{ height: VIEWPORT_HEIGHT }}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onKeyDown={handleKeyDown}
      >
        <div className="relative" style={{ height: options.length * SET_FILTER_ROW_HEIGHT }}>
          {rows}
        </div>
      </div>
    </div>
  );
}

type SetFilterRowProps = {
  id: string;
  optionKey: string;
  label: string;
  count: number | undefined;
  locale: string;
  index: number;
  setSize: number;
  selected: boolean;
  isActive: boolean;
  onSelect: (index: number, key: string) => void;
};

const SetFilterRow = memo(function SetFilterRow({ id, optionKey, label, count, locale, index, setSize, selected, isActive, onSelect }: SetFilterRowProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-setsize={setSize}
      aria-posinset={index + 1}
      data-active={isActive || undefined}
      className="absolute inset-x-0 flex cursor-default items-center gap-2 rounded-sm px-1.5 text-sm data-[active]:bg-accent data-[active]:text-accent-foreground forced-colors:data-active:outline-2 forced-colors:data-active:-outline-offset-2 forced-colors:data-active:outline-[Highlight]"
      style={{ top: index * SET_FILTER_ROW_HEIGHT, height: SET_FILTER_ROW_HEIGHT }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelect(index, optionKey)}
    >
      {/* the Checkbox look without its control: an option holds no focusable content, and aria-selected carries the state */}
      <span aria-hidden data-checked={selected || undefined} className="flex size-4 shrink-0 items-center justify-center border border-input text-primary-foreground dark:bg-input/30 data-checked:border-primary data-checked:bg-primary dark:data-checked:bg-primary">
        {selected && <CheckIcon className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="min-w-14 shrink-0 text-end text-xs text-muted-foreground tabular-nums in-data-active:text-accent-foreground">{count === undefined ? null : formatCount(count, locale)}</span>
    </div>
  );
});
