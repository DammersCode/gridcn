"use client";

import { useCallback, useContext, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useDirection } from "@base-ui/react/direction-provider";
import { Filter } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDataGridActions, useDataGridApi, useDataGridCellTypes, type AnyColumnDef, type DataGridToolbarLabels, type DeepPartialLabels, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import {
  GRID_ATTR,
  columnLabelText,
  forEachFilterSpec,
  gridAttrSelector,
  isComposingKey,
  isFilterGroup,
  isPressOutsideGrid,
  pruneFilterSpecs,
  resolveFilterOperators,
  useDataGridIsColumnFiltered,
  useDataGridSelector,
  useDataGridStoreApi,
  usePressedControl,
} from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { MAX_SET_FILTER_ENTRIES, checkedKeysFromFilters, planServerSetFilter, planSetFilter, planSetValuesToggles, setValuesOperator, type SetFilterOperatorChoice, type SetFilterPlan } from "./apply-set-filter";
import { columnMatchCase, columnSetValues, distinctColumnValues, isOwnSetFilter } from "./distinct-values";
import { useServerFilterValues, useServerFilterValuesEnabled } from "./server-filter-values";
import { SetFilterList, filterSetOptions, useDebouncedSearch, type SetFilterOption } from "./set-filter-list";
import { ToolbarLabelsContext, useToolbarLabels } from "./toolbar-labels";

/** Props for {@link DataGridHeaderFilter} — matches the core's `renderHeaderFilter` render-prop ctx exactly. */
export type DataGridHeaderFilterProps = {
  /** The header's column; the popover lists its distinct values, or the `fetchFilterValues` answer. */
  column: AnyColumnDef;
  /** The column's visible-column index. */
  index: number;
  /** Merged into the class list of the trigger button. */
  className?: string | undefined;
  /** Operator of the set entry the popover writes. `"auto"` picks the shorter of the checked and unchecked lists. A column with `filter.setValues` ignores it: it writes `isAnyOf` when the column allows it, else `isNoneOf` of the unchecked values, keeps its `isNoneOf` row as `isNoneOf`, keeps the operator of each row when it holds several set rows, and writes nothing until a value is toggled. A server or partial value list on a column with several set rows also keeps the operator of each row. Default `"auto"`. */
  setFilterOperator?: SetFilterOperatorChoice | undefined;
  /** Receives a failed `fetchFilterValues` request as a `filter-values-load-failed` event, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /** Overrides the toolbar strings of this header filter, its popover, and its `filter-values-load-failed` message. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridToolbarLabels> | undefined;
};

function HeaderFilterBody(props: Pick<DataGridHeaderFilterProps, "column" | "setFilterOperator" | "onError"> & { onClose: () => void; searchRef: RefObject<HTMLInputElement | null> }): ReactNode {
  const { column, onClose, searchRef, setFilterOperator, onError } = props;
  const labels = useToolbarLabels().toolbar;
  const locale = useDataGridSelector((s) => s.locale);
  const cellTypes = useDataGridCellTypes();
  const storeApi = useDataGridStoreApi();
  const actions = useDataGridActions();
  const filtered = useDataGridIsColumnFiltered(column.id);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const serverEnabled = useServerFilterValuesEnabled(column);
  const matchCase = columnMatchCase(column, cellTypes);
  const [loaded] = useState(() => {
    const state = storeApi.getState();
    let inGroup = false;
    for (const node of state.filterState) {
      if (isFilterGroup(node)) forEachFilterSpec([node], (f) => void (inGroup = inGroup || f.columnId === column.id));
    }
    if (serverEnabled) {
      return { values: [], capped: false, hasHoles: false, inGroup, partial: false, keys: Array.of<string>(), texts: new Map<string, string>(), openFilters: state.filterState, initiallyChecked: new Set<string>() };
    }
    const distinct = distinctColumnValues(state, column.id, false);
    const keys = distinct.values.map((value) => value.key);
    const texts = new Map(distinct.values.map((value) => [value.key, value.text]));
    return { ...distinct, inGroup, partial: distinct.hasHoles || state.sortMode === "server" || state.filterMode === "server", keys, texts, openFilters: state.filterState, initiallyChecked: checkedKeysFromFilters(state.filterState, column.id, keys, columnMatchCase(column, state.cellTypes)) };
  });
  const search = useDebouncedSearch();
  const { query } = search;
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const server = useServerFilterValues(column, query, overrides, false, onError);
  const localOptions = useMemo<SetFilterOption[]>(
    () => loaded.values.map((value) => (value.key === "" ? { ...value, label: labels.headerFilterBlanks } : value)),
    [loaded.values, labels.headerFilterBlanks],
  );
  const options: readonly SetFilterOption[] = server ? server.options : localOptions;

  const known = server ? server.known : loaded.texts;
  const initiallyChecked = useMemo<ReadonlySet<string>>(() => {
    // A server list can hold only some values, so without a set entry nothing starts checked.
    const hasEntry = loaded.openFilters.some((node) => isOwnSetFilter(node, column.id));
    return server ? (hasEntry ? checkedKeysFromFilters(loaded.openFilters, column.id, [...known.keys()], matchCase) : new Set<string>()) : loaded.initiallyChecked;
  }, [server, known, loaded.openFilters, loaded.initiallyChecked, column.id, matchCase]);
  const checked = useMemo<ReadonlySet<string>>(() => {
    const next = new Set(initiallyChecked);
    for (const [key, on] of overrides) {
      if (on) next.add(key);
      else next.delete(key);
    }
    return next;
  }, [initiallyChecked, overrides]);
  const [applyBlocked, setApplyBlocked] = useState(false);
  const visible = useMemo(() => (server ? options : filterSetOptions(options, query)), [server, options, query]);
  const checkedVisible = useMemo(() => visible.reduce((count, option) => count + (checked.has(option.key) ? 1 : 0), 0), [visible, checked]);

  const hasSetValues = columnSetValues(column, cellTypes) !== undefined;
  const toggled = [...overrides].some(([key, on]) => on !== initiallyChecked.has(key));
  const planFor = useCallback((filters: typeof loaded.openFilters): SetFilterPlan => {
    // For a cell with several values, rewriting a set row changes its meaning, so only a toggle writes one.
    if (hasSetValues && !toggled) return { status: "unchanged" };
    // a partial list cannot rebuild several set rows into one, so each row takes the toggles
    const several = hasSetValues || serverEnabled || loaded.partial ? planSetValuesToggles({ filters, columnId: column.id, known, toggles: overrides, matchCase }) : undefined;
    if (several) return several;
    const allowed = resolveFilterOperators(column, cellTypes[column.type ?? "text"]);
    const operator = hasSetValues ? setValuesOperator(filters, column.id) : setFilterOperator;
    return serverEnabled
      ? planServerSetFilter({ filters, columnId: column.id, known, checked, allowed, matchCase, operator })
      : planSetFilter({ filters, columnId: column.id, keys: loaded.keys, texts: loaded.texts, checked, allowed, matchCase, operator });
  }, [hasSetValues, toggled, serverEnabled, loaded, column, cellTypes, known, overrides, matchCase, checked, setFilterOperator]);
  // the popover holds up to 100,000 values, and each search keystroke renders it
  const plan = useMemo(() => planFor(loaded.openFilters), [planFor, loaded.openFilters]);
  const tooMany = applyBlocked || (plan.status === "blocked" && plan.reason === "too-many");
  const canApply = plan.status !== "blocked";

  const toggle = (key: string) => {
    setApplyBlocked(false);
    setOverrides((current) => new Map(current).set(key, !checked.has(key)));
  };

  const toggleVisible = () => {
    setApplyBlocked(false);
    const typed = server ? options : filterSetOptions(options, search.draft);
    const allChecked = typed.length > 0 && typed.every((option) => checked.has(option.key));
    setOverrides((current) => {
      const next = new Map(current);
      for (const option of typed) next.set(option.key, !allChecked);
      return next;
    });
  };

  const apply = () => {
    if (!canApply) return;
    const state = storeApi.getState();
    const fresh = planFor(state.filterState);
    if (fresh.status === "blocked") {
      setApplyBlocked(true);
      return;
    }
    if (fresh.status === "apply") actions.setFilterState(fresh.filters);
    onClose();
  };

  const clear = () => {
    actions.setFilterState(pruneFilterSpecs(storeApi.getState().filterState, (filter) => filter.columnId !== column.id));
    onClose();
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    if (event.key === "ArrowDown" && visible.length > 0) {
      event.preventDefault();
      listRef.current?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      apply();
    }
  };

  const serverLine = server?.status === "error" ? labels.headerFilterError : server?.status === "loading" && server.options.length === 0 ? labels.headerFilterLoading : null;
  const status = serverLine ?? (tooMany ? labels.headerFilterTooManySelected(MAX_SET_FILTER_ENTRIES) : (server ? server.capped : loaded.capped) ? labels.headerFilterCapped(options.length) : labels.headerFilterSelectedCount(checkedVisible, visible.length));
  const selectAllState = visible.length > 0 && checkedVisible === visible.length ? true : checkedVisible > 0 ? "mixed" : false;

  return (
    <>
      <InputGroup>
        <InputGroupAddon align="inline-start" onClick={() => searchRef.current?.focus()}>
          <Checkbox
            aria-label={labels.headerFilterSelectAll}
            checked={selectAllState === true}
            indeterminate={selectAllState === "mixed"}
            onCheckedChange={toggleVisible}
            onClick={(event) => event.stopPropagation()}
          />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          value={search.draft}
          onChange={(event) => search.onChange(event.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder={labels.headerFilterSearchPlaceholder}
          aria-label={labels.headerFilterSearchPlaceholder}
        />
      </InputGroup>
      <SetFilterList key={query} options={visible} checked={checked} onToggle={toggle} onEnter={apply} locale={locale} idPrefix={listId} ariaLabel={columnLabelText(column)} listRef={listRef} />
      <div aria-live="polite" className={cn("text-xs text-muted-foreground", tooMany && "text-destructive")}>
        <bdi>{status}</bdi>
      </div>
      {loaded.partial && <div className="text-xs text-muted-foreground">{labels.headerFilterLoadedRowsOnly}</div>}
      {loaded.inGroup && <div className="text-xs text-muted-foreground">{labels.headerFilterGroupRows}</div>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!filtered} onClick={clear}>
          {labels.headerFilterClear}
        </Button>
        <Button type="button" size="sm" disabled={!canApply} onClick={apply}>
          {labels.headerFilterApply}
        </Button>
      </div>
    </>
  );
}

/**
 * The per-column set filter: a header button that opens a popover with a searchable, countable
 * list of the column's distinct values. Wire via
 * `<DataGridRoot renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>`.
 */
export function DataGridHeaderFilter({ labels, ...props }: DataGridHeaderFilterProps): ReactNode {
  const inherited = useContext(ToolbarLabelsContext);
  return (
    <ToolbarLabelsContext value={labels ?? inherited}>
      <HeaderFilterTrigger {...props} />
    </ToolbarLabelsContext>
  );
}

function HeaderFilterTrigger(props: Omit<DataGridHeaderFilterProps, "labels">): ReactNode {
  const { column, className } = props;
  const labels = useToolbarLabels().toolbar;
  const filtered = useDataGridIsColumnFiltered(column.id);
  const viewIsEmpty = useDataGridSelector((s) => s.viewIndex.length === 0);
  const api = useDataGridApi();
  const [open, setOpen] = useState(false);
  const keyboardOpenedRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pressed = usePressedControl(gridAttrSelector("headerFilterPopup"), open);
  const columnLabel = columnLabelText(column);
  const dir = useDirection();

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (next) {
          const target = details.event?.target;
          keyboardOpenedRef.current = target instanceof Element && target.hasAttribute(GRID_ATTR.keyboardOpen);
          const focused = document.activeElement;
          openerRef.current = keyboardOpenedRef.current && focused instanceof HTMLElement && focused.closest("[role='columnheader']") ? focused : null;
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-grid-header-filter-trigger=""
            tabIndex={viewIsEmpty ? 0 : -1}
            aria-label={labels.headerFilterAriaLabel(columnLabel, filtered)}
            className={cn("shrink-0 rounded-md p-0.5 pointer-coarse:p-1.5 text-muted-foreground outline-hidden hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50", filtered && "text-primary", className)}
          >
            <Filter className={cn("size-3.5", filtered && "fill-current")} />
          </button>
        }
      />
      <PopoverContent
        data-grid-header-filter-popup=""
        // the popup portals to body, so it takes the grid direction for its layout
        dir={dir}
        align="start"
        initialFocus={searchRef}
        aria-label={labels.headerFilterAriaLabel(columnLabel, false)}
        className="flex max-h-(--available-height) w-64 flex-col overflow-y-auto"
        onContextMenu={(event) => event.stopPropagation()}
        finalFocus={() => {
          if (!keyboardOpenedRef.current) return true;
          const active = document.activeElement;
          const focusOnPage = !active || active === document.body || active.closest("[data-grid-header-filter-popup], [data-grid-header-filter-trigger]") !== null;
          // Safari leaves the focus on the page after a press on a button outside the grid
          if (focusOnPage && !isPressOutsideGrid(pressed.current, triggerRef.current)) {
            if (openerRef.current?.isConnected) openerRef.current.focus();
            else api.focus();
          }
          return false;
        }}
      >
        <HeaderFilterBody column={column} setFilterOperator={props.setFilterOperator} onError={props.onError} onClose={() => setOpen(false)} searchRef={searchRef} />
      </PopoverContent>
    </Popover>
  );
}
