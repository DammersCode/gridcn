"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CheckIcon, PlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCellTextInsets, useCommitGuard, useDataGridApi, useDataGridLabels, useSeedFocus, type CellEditorProps } from "@/registry/default/blocks/data-grid/data-grid";
import { ChoiceChip, columnLabelText, GRID_ROLE_SELECTOR, isComposingKey, reportCallbackErrorOnce, resolveSelectChoices, useDataGridSelector, withPayloadSignal } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { MultiSelectChips } from "./multi-select-chips";
import { choicesOf, labelOf, readValues, resolveMultiSelectLabels, withChoices, withValue, type MultiSelectChoice, type MultiSelectOptions, type MultiSelectValue } from "./multi-select-model";

/** The button or link of the last press outside the popup: Safari does not focus it, so the focus rests on the page; a key clears it. */
function usePressedControl() {
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const control = event.target instanceof Element ? event.target.closest('button, a[href], [role="button"]') : null;
      pressed.current = control?.closest(`${GRID_ROLE_SELECTOR}, [data-grid-cell-editor]`) ? null : control;
    };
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

type EditorProps = CellEditorProps<unknown, MultiSelectValue, MultiSelectOptions>;

/** The draft, the search, the created choices, and the filtered list with its highlight. */
function useEditorModel({ value, options, initialText }: EditorProps, listId: string) {
  const [opening] = useState(() => readValues(value));
  const [draft, setDraft] = useState(opening);
  const [query, setQuery] = useState(initialText ?? "");
  const [created, setCreated] = useState<readonly Entry[]>([]);
  const [creating, setCreating] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);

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

  return { opening, draft, setDraft, query, setQuery, setCreated, creating, setCreating, removed, setRemoved, editorOptions, entries, setActive, text, list, canCreate, optionCount, highlighted };
}

type EditorModel = ReturnType<typeof useEditorModel>;
type CommitGuard = ReturnType<typeof useCommitGuard>;

/** Toggle, create, commit, and discard of the editor; each reads the latest render. */
function useEditorActions(model: EditorModel, props: EditorProps, guards: { committed: CommitGuard; cancelled: CommitGuard }) {
  const { options, commit, commitValue, cancel, column, pending } = props;
  const { opening, draft, setDraft, setQuery, setCreated, creating, setCreating, setRemoved, editorOptions, setActive, text } = model;
  const api = useDataGridApi();
  const createAbort = useRef<AbortController | null>(null);
  useEffect(() => () => createAbort.current?.abort(), []);
  // once a list went to the grid, a bare commit would send that list again, so every later finish sends the shown draft
  const sent = useRef(false);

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
    const ctx = { signal: controller.signal };
    new Promise<MultiSelectChoice | null>((resolve) => resolve(onCreateChoice(withPayloadSignal({ text, column }, ctx), ctx)))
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
        reportCallbackErrorOnce(api, `onCreateChoice ${column.id}`, "onCreateChoice threw, so no choice was created:", error, "[data-grid-multi-select]");
      });
  };

  // a create that outlives the finish would check a value the commit never wrote
  const stopCreate = () => {
    createAbort.current?.abort();
    setCreating(false);
  };

  const finish = (movement: { dx: number; dy: number }) => {
    if (!guards.committed.tryCommit()) return;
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
    if (pending ? guards.cancelled.tryCommit() : guards.committed.tryCommit()) cancel();
  };

  return { api, toggle, create, finish, escape };
}

type EditorKeyInput = { model: EditorModel; actions: ReturnType<typeof useEditorActions>; pending: boolean | undefined };

/** Enter toggles the highlighted choice, creates one from the text, or, with none highlighted, commits. */
function pressEnter({ model, actions, pending }: EditorKeyInput) {
  const { creating, canCreate, highlighted, list, setQuery, setActive } = model;
  if (pending || creating) return;
  if (canCreate && highlighted === list.length) {
    actions.create();
    return;
  }
  const entry = list[highlighted];
  if (!entry) {
    actions.finish({ dx: 0, dy: 1 });
    return;
  }
  actions.toggle(entry.value);
  setQuery("");
  setActive(-1);
}

function onKeyDown(event: KeyboardEvent<HTMLInputElement>, input: EditorKeyInput) {
  const { model, actions, pending } = input;
  const { optionCount, highlighted, setActive, draft, query, creating, setDraft, setRemoved, editorOptions } = model;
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
    pressEnter(input);
    return;
  }
  // Base UI moves Shift+Tab focus to the trigger, which keeps the popup open; both directions commit and return to the cell.
  if (event.key === "Tab") {
    event.preventDefault();
    actions.finish({ dx: 0, dy: 0 });
    return;
  }
  if (event.key === "Escape") actions.escape();
}

type OptionListProps = { listId: string; label: string; model: EditorModel; toggle: (entry: string) => void; create: () => void; createLabel: (text: string) => string };

function OptionList({ listId, label, model, toggle, create, createLabel }: OptionListProps) {
  const { list, draft, highlighted, canCreate, optionCount, setActive, text } = model;
  return (
    <ul id={listId} role="listbox" aria-multiselectable="true" aria-label={label} className={cn("max-h-60 overflow-auto p-1 supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-6 scroll-py-6", optionCount === 0 && "hidden")}>
      {list.map((entry, index) => {
        const checked = draft.includes(entry.value);
        return (
          <li
            key={entry.value}
            id={`${listId}-${index}`}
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
        <li id={`${listId}-${list.length}`} role="option" aria-selected={false} data-active={highlighted === list.length ? "" : undefined} className={OPTION_CLASS} onPointerDown={(event) => event.preventDefault()} onClick={create}>
          <PlusIcon aria-hidden className="size-4 shrink-0" />
          <span dir="auto" className="min-w-0 truncate">
            {createLabel(text)}
          </span>
        </li>
      )}
    </ul>
  );
}

/** Opens on edit start. Typing filters the choices; Enter toggles the highlighted one, creates one from the text, or, with none highlighted, commits; Backspace on an empty search removes the last value; Escape discards; a click outside or Tab commits. */
export function MultiSelectEditor(props: EditorProps) {
  const { options, column, pending, rejectionCount, initialText } = props;
  const gridLocale = useDataGridSelector((s) => s.locale);
  const gridLabels = useDataGridLabels();
  const { align, dir } = useCellTextInsets();
  const labels = resolveMultiSelectLabels({ locale: gridLocale, labels: gridLabels }, options?.labels);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const pressed = usePressedControl();
  const committed = useCommitGuard({ rejectionCount });
  const cancelled = useCommitGuard();
  const model = useEditorModel(props, listId);
  const { draft, query, setQuery, creating, removed, setRemoved, editorOptions, entries, setActive, optionCount, highlighted } = model;
  useSeedFocus(inputRef, initialText);
  const actions = useEditorActions(model, props, { committed, cancelled });
  const { api, finish, escape } = actions;
  const columnLabel = columnLabelText(column);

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
      <PopoverTrigger nativeButton={false} tabIndex={-1} aria-label={columnLabel} render={<span className="block w-full min-w-0" />}>
        <MultiSelectChips value={draft} options={editorOptions} />
      </PopoverTrigger>
      <PopoverContent
        ref={popupRef}
        data-grid-cell-editor=""
        aria-label={columnLabel}
        align={align}
        dir={dir}
        className="w-64 gap-0 p-0 data-open:animate-none data-closed:animate-none"
        // The active cell moved on Enter, so the trigger in the old cell is the wrong target; a control the user moved to keeps the focus.
        finalFocus={() => {
          const holder = document.activeElement;
          const free = !holder || holder === document.body || popupRef.current?.contains(holder) === true;
          if (free && !pressed.current?.isConnected) api.focus();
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
            onKeyDown={(event) => onKeyDown(event, { model, actions, pending })}
            role="combobox"
            aria-expanded={optionCount > 0}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
            aria-label={columnLabel}
            aria-busy={pending || creating || undefined}
            readOnly={pending || creating}
            dir="auto"
            placeholder={labels.search}
            className="h-8 w-full border-none bg-transparent px-2 shadow-none outline-none focus-visible:ring-0"
          />
        </div>
        <OptionList listId={listId} label={columnLabel} model={model} toggle={actions.toggle} create={actions.create} createLabel={labels.create} />
        <div role="status" aria-live="polite" className="flex flex-col gap-0.5 border-t px-3 py-2 text-xs text-muted-foreground">
          {optionCount === 0 && <div>{labels.noResults}</div>}
          {removed !== null && <div dir="auto">{labels.removed(removed)}</div>}
          <div>{labels.selectedCount(draft.length)}</div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
