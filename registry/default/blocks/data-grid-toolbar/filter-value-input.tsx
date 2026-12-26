"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useDebouncedInput } from "@/registry/default/hooks/use-debounce";
import { Input } from "@/components/ui/input";
import { ButtonGroup } from "@/components/ui/button-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  useDataGridCellTypes,
  type AnyColumnDef,
  type FilterOperator,
  type GridCellTypes,
  type GridErrorEvent,
} from "@/registry/default/blocks/data-grid/data-grid";
import { resolveCustomFilterOperators, resolveFilterValueInput, resolveSelectChoices, useDataGridInputDebounce, useDataGridSelector, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { columnMatchCase, distinctColumnValues } from "./distinct-values";
import { setFilterKey } from "./apply-set-filter";
import { useServerFilterValues } from "./server-filter-values";
import { SetFilterList, filterSetOptions, useDebouncedSearch, type SetFilterOption } from "./set-filter-list";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { operatorIsAnyOf, operatorIsBetween } from "./operators-for-column-type";
import { useToolbarLabels } from "./toolbar-labels";

/** Props for {@link DataGridFilterValueInput}. */
export type DataGridFilterValueInputProps = {
  /** The filtered column; its cell type's `filter.valueInput` (or the type-name default) picks the widget. */
  column: AnyColumnDef | undefined;
  operator: FilterOperator;
  value: string | [string, string] | string[] | undefined;
  onValueChange: (value: string | [string, string] | string[]) => void;
  /** Receives a failed `fetchFilterValues` request as a `filter-values-load-failed` event, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
};

/** Debounces a single text/number/date input's keystrokes into one commit, with the provider's `inputDebounceMs`. */
function useFilterInput(value: string, onValueChange: (value: string) => void) {
  const delayMs = useDataGridInputDebounce();
  return useDebouncedInput(value, onValueChange, { delayMs });
}

/** A single debounced text/number/date value input, shared by the plain and `isBetween` (two-input) layouts. */
function SingleValueInput(props: {
  type: "text" | "number" | "date";
  value: string;
  onValueChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string | undefined;
}) {
  const { type, value, onValueChange, ariaLabel, placeholder } = props;
  const { inputProps } = useFilterInput(value, onValueChange);
  return (
    <Input
      type={type}
      {...inputProps}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="h-8 w-full"
    />
  );
}

/** The `isBetween` two-input range layout. Each side debounces on its own and commits with the other side's typed text. */
function BetweenValueInput(props: {
  type: "text" | "number" | "date";
  from: string;
  to: string;
  onValueChange: (value: [string, string]) => void;
  fromAriaLabel: string;
  toAriaLabel: string;
}) {
  const { type, from, to, onValueChange, fromAriaLabel, toAriaLabel } = props;
  // Each commit sends the other side as the user sees it, pending text included, so two quick edits keep both values.
  const typedFromRef = useRef(from);
  const typedToRef = useRef(to);
  const fromInput = useFilterInput(from, (next) => onValueChange([next, typedToRef.current]));
  const toInput = useFilterInput(to, (next) => onValueChange([typedFromRef.current, next]));
  useEffect(() => {
    typedFromRef.current = fromInput.inputValue;
    typedToRef.current = toInput.inputValue;
  });

  return (
    <ButtonGroup className="w-full max-sm:flex-col max-sm:[&>input]:border-s!">
      <Input type={type} {...fromInput.inputProps} aria-label={fromAriaLabel} className="h-8 w-full" />
      <Input type={type} {...toInput.inputProps} aria-label={toAriaLabel} className="h-8 w-full" />
    </ButtonGroup>
  );
}

/**
 * The list-operator input (`isAnyOf`, `isNoneOf`, custom list operators) over a column's own `choices`: a dropdown, each a
 * checkbox. Commits immediately (no debounce — a click is already a deliberate, discrete choice,
 * unlike a keystroke).
 */
function AnyOfValueInput(props: {
  choices: readonly { value: string; label: string }[];
  selected: readonly string[];
  onValueChange: (value: string[]) => void;
  ariaLabel: string;
  summary: string;
  matchCase: boolean;
}) {
  const { choices, selected, onValueChange, ariaLabel, summary, matchCase } = props;
  const keyOf = (value: string) => setFilterKey(value, matchCase);
  const selectedKeys = new Set(selected.map(keyOf));
  const toggle = (choice: string, checked: boolean) => {
    const next = new Set(selectedKeys);
    if (checked) next.add(keyOf(choice));
    else next.delete(keyOf(choice));
    const choiceKeys = new Set(choices.map((c) => keyOf(c.value)));
    // committed order is the column's own, not click order; values outside `choices` stay last
    onValueChange([...choices.map((c) => c.value).filter((v) => next.has(keyOf(v))), ...selected.filter((v) => !choiceKeys.has(keyOf(v)))]);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button type="button" variant="outline" className="h-8 w-full justify-start font-normal" aria-label={ariaLabel}>
            <span className="truncate" title={summary}>{summary}</span>
          </Button>
        }
      />
      <DropdownMenuContent align="start">
        {choices.map((choice) => (
          <DropdownMenuCheckboxItem
            key={choice.value}
            checked={selectedKeys.has(keyOf(choice.value))}
            onCheckedChange={(checked) => toggle(choice.value, checked)}
          >
            {choice.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type SetValueBodyProps = { column: AnyColumnDef; selected: readonly string[]; onValueChange: (value: string[]) => void; onError: DataGridFilterValueInputProps["onError"] };

function SetValueBody(props: SetValueBodyProps): ReactNode {
  const { column, selected, onValueChange, onError } = props;
  const labels = useToolbarLabels().toolbar;
  const locale = useDataGridSelector((s) => s.locale);
  const storeApi = useDataGridStoreApi();
  const listId = useId();
  const search = useDebouncedSearch();
  const server = useServerFilterValues(column, search.query, undefined, true, onError);
  const [local] = useState<{ options: (SetFilterOption & { text: string })[]; capped: boolean }>(() => {
    if (server) return { options: [], capped: false };
    const distinct = distinctColumnValues(storeApi.getState(), column.id);
    return { options: distinct.values.map((value) => (value.key === "" ? { ...value, label: labels.headerFilterBlanks } : value)), capped: distinct.capped };
  });
  const options = server ? server.options : local.options;
  const visible = server ? options : filterSetOptions(options, search.query);
  const cappedLine = (server ? server.capped : local.capped) ? labels.headerFilterCapped(options.length) : null;
  const statusLine = server?.status === "error" ? labels.headerFilterError : server?.status === "loading" && options.length === 0 ? labels.headerFilterLoading : cappedLine;
  const matchCase = columnMatchCase(column, storeApi.getState().cellTypes);
  const checked = new Set(selected.map((value) => setFilterKey(value, matchCase)));

  const toggle = (key: string) => {
    const known = new Set(options.map((option) => option.key));
    const next = new Set(checked);
    if (!next.delete(key)) next.add(key);
    onValueChange([...options.filter((option) => next.has(option.key)).map((option) => option.text), ...selected.filter((value) => !known.has(setFilterKey(value, matchCase)))]);
  };

  return (
    <>
      <Input
        value={search.draft}
        onChange={(event) => search.onChange(event.target.value)}
        placeholder={labels.headerFilterSearchPlaceholder}
        aria-label={labels.headerFilterSearchPlaceholder}
        className="h-8 w-full"
      />
      <SetFilterList key={search.query} options={visible} checked={checked} onToggle={toggle} onEnter={() => {}} locale={locale} idPrefix={listId} ariaLabel={labels.filterValueAriaLabel} />
      {statusLine && (
        <div aria-live="polite" className="text-xs text-muted-foreground">
          {statusLine}
        </div>
      )}
    </>
  );
}

/** The `isAnyOf`/`isNoneOf` input for a column without `choices`: a popover list of the column's distinct values, or of the `fetchFilterValues` answer. Values outside the list stay in the selection. */
function SetValueInput(props: SetValueBodyProps & { ariaLabel: string; summary: string }): ReactNode {
  const { ariaLabel, summary, ...body } = props;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button type="button" variant="outline" className="h-8 w-full justify-start font-normal" aria-label={ariaLabel}>
            <span className="truncate" title={summary}>{summary}</span>
          </Button>
        }
      />
      <PopoverContent align="start" className="flex max-h-(--available-height) w-64 flex-col overflow-y-auto" aria-label={ariaLabel}>
        <SetValueBody {...body} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Filter-row value input: renders the widget the filtered column's cell type declares in
 * `filter.valueInput` (a number, date, true/false, choices, or text input, or the type's own
 * component), with a type-name default, and debounces text/number/date keystrokes so typing never
 * triggers a `setFilterState` view-index rebuild per character. `isBetween` renders two of the
 * column's typed input side by side instead of one.
 */
export function DataGridFilterValueInput(props: DataGridFilterValueInputProps): ReactNode {
  const { column, operator, value, onValueChange, onError } = props;
  const labels = useToolbarLabels();
  const cellTypes = useDataGridCellTypes();
  const valueInput = column ? resolveFilterValueInput(column, column.type ? cellTypes[column.type] : undefined) : "text";

  if (typeof valueInput !== "string" && column) {
    const CustomInput = valueInput;
    return <CustomInput column={column} operator={operator} value={value} onValueChange={onValueChange} />;
  }
  const inputType = valueInput === "number" ? "number" : valueInput === "date" ? "date" : "text";

  const custom = column ? resolveCustomFilterOperators(column, column.type ? cellTypes[column.type] : undefined) : undefined;
  if (operatorIsAnyOf(operator, custom)) {
    // a column with an any-of input carries select options
    const choices = resolveSelectChoices((column?.options as GridCellTypes["select"]["options"] | undefined)?.choices);
    const selected = Array.isArray(value) ? value : [];
    if (column && choices.length === 0) {
      return (
        <SetValueInput
          column={column}
          selected={selected}
          onValueChange={onValueChange}
          onError={onError}
          ariaLabel={labels.toolbar.filterValueAriaLabel}
          summary={labels.toolbar.filterValueAnyOfSummary(selected.length)}
        />
      );
    }
    return (
      <AnyOfValueInput
        choices={choices}
        selected={selected}
        onValueChange={onValueChange}
        ariaLabel={labels.toolbar.filterValueAriaLabel}
        summary={labels.toolbar.filterValueAnyOfSummary(selected.length)}
        matchCase={column ? columnMatchCase(column, cellTypes) : false}
      />
    );
  }

  if (operatorIsBetween(operator, custom)) {
    const [from = "", to = ""] = Array.isArray(value) ? value : ["", ""];
    return (
      <BetweenValueInput
        type={inputType}
        from={from}
        to={to}
        onValueChange={onValueChange}
        fromAriaLabel={labels.toolbar.filterValueFromAriaLabel}
        toAriaLabel={labels.toolbar.filterValueToAriaLabel}
      />
    );
  }

  const textValue = typeof value === "string" ? value : "";

  if (valueInput === "boolean") {
    const booleanItems = [
      { value: "true", label: labels.toolbar.filterValueTrue },
      { value: "false", label: labels.toolbar.filterValueFalse },
    ];
    return (
      <Select items={booleanItems} value={textValue || null} onValueChange={(next) => onValueChange(next ?? "")}>
        <SelectTrigger className="h-8 w-full data-[size=default]:h-8" aria-label={labels.toolbar.filterValueAriaLabel} title={booleanItems.find((item) => item.value === textValue)?.label}>
          <SelectValue placeholder={labels.toolbar.filterValuePlaceholder} />
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.toolbar.filterValueAriaLabel}>
          {booleanItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (valueInput === "choices") {
    // a column with a choices input carries select options
    const choices = resolveSelectChoices((column?.options as GridCellTypes["select"]["options"] | undefined)?.choices);
    return (
      <Select items={choices} value={textValue || null} onValueChange={(next) => onValueChange(next ?? "")}>
        <SelectTrigger className="h-8 w-full data-[size=default]:h-8" aria-label={labels.toolbar.filterValueAriaLabel} title={choices.find((choice) => choice.value === textValue)?.label}>
          <SelectValue placeholder={labels.toolbar.filterValuePlaceholder} />
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.toolbar.filterValueAriaLabel}>
          {choices.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <SingleValueInput
      type={inputType}
      value={textValue}
      onValueChange={onValueChange}
      ariaLabel={labels.toolbar.filterValueAriaLabel}
      placeholder={labels.toolbar.filterValuePlaceholder}
    />
  );
}
