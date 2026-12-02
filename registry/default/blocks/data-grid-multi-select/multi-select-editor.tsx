"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CheckIcon, PlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCommitGuard, useDataGridApi, useDataGridLabels, useSeedFocus, type CellEditorProps } from "@/registry/default/blocks/data-grid/data-grid";
import { ChoiceChip, columnLabelText, isComposingKey, reportCallbackErrorOnce, resolveSelectChoices, useDataGridSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { MultiSelectChips } from "./multi-select-chips";
import { choicesOf, labelOf, readValues, resolveMultiSelectLabels, withChoices, withValue, type MultiSelectChoice, type MultiSelectOptions, type MultiSelectValue } from "./multi-select-model";

type Entry = { value: string; label: string; color?: string | undefined };

const isExact = (entry: Entry, needle: string) => entry.label.toLowerCase() === needle || entry.value.toLowerCase() === needle;
const matching = (entries: readonly Entry[], needle: string) => (needle === "" ? entries : entries.filter((entry) => entry.label.toLowerCase().includes(needle) || isExact(entry, needle)));
// an exact label or value in any letter case takes the highlight, so Enter never creates a twin
const highlightFor = (entries: readonly Entry[], text: string) => {
  const needle = text.trim().toLowerCase();
  return needle === "" ? -1 : Math.max(0, matching(entries, needle).findIndex((entry) => isExact(entry, needle)));
};

const OPTION_CLASS =
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground data-active:bg-accent data-active:text-accent-foreground forced-colors:data-active:outline-2 forced-colors:data-active:-outline-offset-2 forced-colors:data-active:outline-[Highlight]";

/** Opens on edit start. Typing filters the choices; Enter toggles the highlighted one, creates one from the text, or, with none highlighted, commits; Backspace on an empty search removes the last value; Escape discards; a click outside or Tab commits. */
export function MultiSelectEditor(props: CellEditorProps<unknown, MultiSelectValue, MultiSelectOptions>) {
  const { value, options, commit, commitValue, cancel, column, pending, rejectionCount, initialText } = props;
  const gridLocale = useDataGridSelector((s) => s.locale);
  const gridLabels = useDataGridLabels();
  const labels = resolveMultiSelectLabels({ locale: gridLocale, labels: gridLabels }, options?.labels);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const api = useDataGridApi();
  const committed = useCommitGuard();
  const cancelled = useCommitGuard();

  const lastRejectionCount = useRef(rejectionCount ?? 0);
  useEffect(() => {
    if ((rejectionCount ?? 0) !== lastRejectionCount.current) committed.reset();
    lastRejectionCount.current = rejectionCount ?? 0;
  }, [rejectionCount, committed]);

  const [opening] = useState(() => readValues(value));
  const [draft, setDraft] = useState(opening);
  const [query, setQuery] = useState(initialText ?? "");
  const [created, setCreated] = useState<readonly Entry[]>([]);
  const [creating, setCreating] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);
  const createAbort = useRef<AbortController | null>(null);
  useEffect(() => () => createAbort.current?.abort(), []);

  // created choices stay local until the app's `choices` hold their values
  const editorOptions = useMemo(() => withChoices(options, created), [options, created]);

  // Unknown stored values stay listed, so the user can uncheck them.
  const entries = useMemo(() => {
    const byValue = new Map<string, Entry>();
    for (const choice of choicesOf(editorOptions)) if (!byValue.has(choice.value)) byValue.set(choice.value, choice);
    for (const entry of opening) if (!byValue.has(entry)) byValue.set(entry, { value: entry, label: entry });
    return [...byValue.values()];
  }, [editorOptions, opening]);
  const [active, setActive] = useState(() => highlightFor(entries, initialText ?? ""));
  const text = query.trim();
  const list = useMemo(() => matching(entries, text.toLowerCase()), [entries, text]);
  const canCreate = options?.onCreateChoice !== undefined && text !== "" && !entries.some((entry) => isExact(entry, text.toLowerCase()));
  const optionCount = list.length + (canCreate ? 1 : 0);
  const highlighted = active >= 0 && active < optionCount ? active : -1;

  useEffect(() => {
    if (highlighted >= 0) document.getElementById(`${listId}-${highlighted}`)?.scrollIntoView({ block: "nearest" });
  }, [highlighted, listId]);

  useSeedFocus(inputRef, initialText);

  const toggle = (entry: string) => {
    if (pending || creating) return;
    setRemoved(null);
    setDraft((current) => (current.includes(entry) ? current.filter((v) => v !== entry) : withValue(current, entry, editorOptions)));
  };

  // onCreateChoice is read at call time, so an inline function never rebuilds anything
  const create = () => {
    const onCreateChoice = options?.onCreateChoice;
    if (pending || creating || !onCreateChoice) return;
    const controller = new AbortController();
    createAbort.current = controller;
    setCreating(true);
    new Promise<MultiSelectChoice | null>((resolve) => resolve(onCreateChoice({ text, column, signal: controller.signal })))
      .then((answer) => {
        if (controller.signal.aborted) return;
        setCreating(false);
        if (answer === null) return;
        const choice = resolveSelectChoices([answer])[0];
        if (typeof choice?.value !== "string" || typeof choice.label !== "string") throw new TypeError("onCreateChoice must return a choice (a string or { value, label }) or null");
        const next = withChoices(editorOptions, [choice]);
        setCreated((current) => [...current.filter((entry) => entry.value !== choice.value), choice]);
        setDraft((current) => withValue(current, choice.value, next));
        setRemoved(null);
        setQuery("");
        setActive(-1);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setCreating(false);
        reportCallbackErrorOnce(api, `onCreateChoice ${column.id}`, "onCreateChoice threw, so no choice was created:", error);
      });
  };

  // a create that outlives the finish would check a value the commit never wrote
  const stopCreate = () => {
    createAbort.current?.abort();
    setCreating(false);
  };

  // once a list went to the grid, a bare commit would send that list again, so every later finish sends the shown draft
  const sent = useRef(false);
  const finish = (movement: { dx: number; dy: number }) => {
    if (!committed.tryCommit()) return;
    stopCreate();
    // the opening list again, also after a check and an uncheck, writes nothing, so a write of the app during the edit stays
    if (!sent.current && draft.length === opening.length && draft.every((entry) => opening.includes(entry))) commit(movement);
    else {
      sent.current = true;
      commitValue(draft, movement);
    }
  };

  // after Enter the commit guard has fired, so Escape during a pending validation takes its own one-shot cancel
  const escape = () => {
    stopCreate();
    if (pending ? cancelled.tryCommit() : committed.tryCommit()) cancel();
  };

  const optionId = (index: number) => `${listId}-${index}`;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    const lastIndex = optionCount - 1;
    const moves: Record<string, () => number> = {
      ArrowDown: () => (highlighted < lastIndex ? highlighted + 1 : 0),
      ArrowUp: () => (highlighted > 0 ? highlighted - 1 : lastIndex),
      Home: () => 0,
      End: () => lastIndex,
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      if (optionCount > 0) setActive(move());
      return;
    }
    if (event.key === "Backspace") {
      const last = draft.at(-1);
      // a held key that just cleared the search must not go on to remove values
      if (event.repeat || query !== "" || pending || creating || last === undefined) return;
      setDraft(draft.slice(0, -1));
      setRemoved(labelOf(last, editorOptions));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (pending || creating) return;
      if (canCreate && highlighted === list.length) {
        create();
        return;
      }
      const entry = list[highlighted];
      if (!entry) {
        finish({ dx: 0, dy: 1 });
        return;
      }
      toggle(entry.value);
      setQuery("");
      setActive(-1);
      return;
    }
    // Base UI moves Shift+Tab focus to the trigger, which keeps the popup open; both directions commit and return to the cell.
    if (event.key === "Tab") {
      event.preventDefault();
      finish({ dx: 0, dy: 0 });
      return;
    }
    if (event.key === "Escape") escape();
  };

  return (
    <Popover
      open
      onOpenChange={(next, details) => {
        if (next) return;
        if (details.reason !== "escape-key") finish({ dx: 0, dy: 0 });
        else if (isComposingKey(details.event)) details.cancel();
        else escape();
      }}
    >
      <PopoverTrigger nativeButton={false} tabIndex={-1} aria-label={columnLabelText(column)} render={<span className="block w-full min-w-0" />}>
        <MultiSelectChips value={draft} options={editorOptions} />
      </PopoverTrigger>
      <PopoverContent
        ref={popupRef}
        data-grid-cell-editor=""
        aria-label={columnLabelText(column)}
        align="start"
        className="w-64 gap-0 p-0 data-open:animate-none data-closed:animate-none"
        // The active cell moved on Enter, so the trigger in the old cell is the wrong target; a control the user moved to keeps the focus.
        finalFocus={() => {
          const holder = document.activeElement;
          if (!holder || holder === document.body || popupRef.current?.contains(holder)) api.focus();
          return false;
        }}
      >
        <div className="p-1.5">
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setRemoved(null);
              setActive(highlightFor(entries, event.target.value));
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded={optionCount > 0}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={highlighted >= 0 ? optionId(highlighted) : undefined}
            aria-label={columnLabelText(column)}
            aria-busy={pending || creating || undefined}
            readOnly={pending || creating}
            dir="auto"
            placeholder={labels.search}
            className="h-8 w-full border-none bg-transparent px-2 shadow-none outline-none focus-visible:ring-0"
          />
        </div>
        <ul id={listId} role="listbox" aria-multiselectable="true" aria-label={columnLabelText(column)} className={cn("max-h-60 overflow-auto p-1", optionCount === 0 && "hidden")}>
          {list.map((entry, index) => {
            const checked = draft.includes(entry.value);
            return (
              <li
                key={entry.value}
                id={optionId(index)}
                role="option"
                aria-selected={checked}
                data-active={index === highlighted ? "" : undefined}
                className={OPTION_CLASS}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  toggle(entry.value);
                  setActive(-1);
                }}
              >
                <CheckIcon aria-hidden className={cn("size-4 shrink-0", !checked && "invisible")} />
                <ChoiceChip label={entry.label} color={entry.color} />
              </li>
            );
          })}
          {canCreate && (
            <li id={optionId(list.length)} role="option" aria-selected={false} data-active={highlighted === list.length ? "" : undefined} className={OPTION_CLASS} onPointerDown={(event) => event.preventDefault()} onClick={create}>
              <PlusIcon aria-hidden className="size-4 shrink-0" />
              <span dir="auto" className="min-w-0 truncate">
                {labels.create(text)}
              </span>
            </li>
          )}
        </ul>
        <div role="status" aria-live="polite" className="flex flex-col gap-0.5 border-t px-3 py-2 text-xs text-muted-foreground">
          {optionCount === 0 && <div>{labels.noResults}</div>}
          {removed !== null && <div dir="auto">{labels.removed(removed)}</div>}
          <div>{labels.selectedCount(draft.length)}</div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
