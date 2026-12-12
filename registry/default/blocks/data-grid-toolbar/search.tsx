"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronUp, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDebouncedInput } from "@/registry/default/hooks/use-debounce";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import {
  isMacPlatform,
  useDataGridActions,
  useDataGridKeymap,
  useDataGridScrollToCellAt,
  useDataGridSearchText,
} from "@/registry/default/blocks/data-grid/data-grid";
import {
  matchKeymap,
  useDataGridFocusSearchRegistration,
  useDataGridInstanceId,
  useDataGridStoreApi,
  GRID_ATTR,
  isComposingKey,
  isOwnEvent,
  useDataGridInputDebounce,
  useDataGridSearchCapped,
  useDataGridSearchMatches,
  useDataGridSelector,
  effectivePage,
  fullViewOf,
  pageOfFullRow,
  pageStartOf,
  pageUnitsOf,
  followSearchHit,
  MAX_SPEC_SEARCH_LENGTH,
  type SearchHit,
} from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { useToolbarLabels } from "./toolbar-labels";

/** Props for {@link DataGridSearch}. */
export type DataGridSearchProps = {
  className?: string | undefined;
  placeholder?: string | undefined;
  /**
   * Debounce (ms) between typing and the store's `searchText` update. Default: the provider's `inputDebounceMs` (200).
   */
  debounceMs?: number | undefined;
  /** Splits the text into words, so a row matches when every word matches some cell. `false` searches the whole text as one phrase. Default `true`. */
  byWord?: boolean | undefined;
};

/** True when `target` sits in this grid's DOM outside its detail rows and nested grids, or in a `[data-grid-toolbar]` that holds `input`; never in a sibling grid. */
function isInsideGridScope(target: EventTarget | null, instanceId: string, input: HTMLElement | null): boolean {
  if (!(target instanceof Element)) return false;
  const scope = target.closest(`[${GRID_ATTR.instance}="${instanceId}"]`);
  if (scope !== null) return scope.hasAttribute(GRID_ATTR.toolbar) || isOwnEvent({ target }, scope);
  const toolbar = target.closest(`[${GRID_ATTR.toolbar}]`);
  return toolbar !== null && input !== null && toolbar.contains(input);
}

/**
 * Quick-search input: debounced write to the store's `searchText`, a match-count badge
 * ("3/17"), and prev/next controls that step through matches in row-major order, moving the
 * active cell to the match and scrolling it into view. Enter/Shift+Enter mirror the buttons;
 * Escape clears the field and the store's search text.
 */
export function DataGridSearch(props: DataGridSearchProps): ReactNode {
  const { className, placeholder, debounceMs, byWord } = props;
  const labels = useToolbarLabels();
  const actions = useDataGridActions();
  const searchText = useDataGridSearchText();
  const matches = useDataGridSearchMatches();
  const capped = useDataGridSearchCapped();
  const scrollToCell = useDataGridScrollToCellAt();
  const instanceId = useDataGridInstanceId();
  const storeApi = useDataGridStoreApi();
  const keymap = useDataGridKeymap();

  const providerDebounceMs = useDataGridInputDebounce();
  // the input value is decoupled from the store's debounced searchText, so typing never stalls.
  const input = useDebouncedInput(searchText, (text) => actions.setSearchText(text, { byWord }), { delayMs: debounceMs ?? providerDebounceMs });
  const storeByWord = useDataGridSelector((s) => s.searchOptions.byWord !== false);
  // A seeded, URL-restored, or saved-view text arrives without the box option, so a phrase box searches it again.
  useEffect(() => {
    if (byWord === false && storeByWord && searchText.trim() !== "") actions.setSearchText(searchText, { byWord: false });
  }, [actions, byWord, storeByWord, searchText]);
  const [storedIndex, setMatchIndex] = useState(0);
  // The active hit follows its cell when a write adds or drops an earlier hit.
  const [activeHit, setActiveHit] = useState<SearchHit | null>(null);
  const followed = followSearchHit(matches, activeHit, storedIndex);
  if (followed !== -1 && followed !== storedIndex) setMatchIndex(followed);
  const matchIndex = Math.max(0, Math.min(followed === -1 ? storedIndex : followed, matches.length - 1));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const jumpOnCommitRef = useRef<string | null>(null);

  // restart navigation at the first hit during render, not in an effect: a new query must not paint the old index
  const { matchCase, wholeCell } = storeApi.getState().searchOptions;
  const queryKey = `${JSON.stringify(searchText)}${matchCase}${wholeCell}`;
  const [lastQueryKey, setLastQueryKey] = useState(queryKey);
  if (lastQueryKey !== queryKey) {
    setLastQueryKey(queryKey);
    setMatchIndex(0);
    setActiveHit(null);
  }

  const focusInput = useCallback(() => {
    const field = inputRef.current;
    if (!field) return;
    if (document.activeElement === field) field.select();
    else field.focus();
  }, []);
  useDataGridFocusSearchRegistration(focusInput);

  // The grid's keymap layer handles focusSearch inside the root; this listener covers the toolbar, which no DOM ancestor shares with the root.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !isInsideGridScope(event.target, instanceId, inputRef.current)) return;
      if (matchKeymap(event, keymap, isMacPlatform(), (action) => action === "focusSearch") === null) return;
      event.preventDefault();
      focusInput();
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [focusInput, instanceId, keymap]);

  const goToMatch = useCallback(
    (index: number) => {
      const { searchMatches, visibleColumns: columns } = storeApi.getState();
      if (searchMatches.length === 0) return;
      const wrapped = ((index % searchMatches.length) + searchMatches.length) % searchMatches.length;
      setMatchIndex(wrapped);
      let match = at(searchMatches, wrapped);
      setActiveHit(match.rowId === undefined ? null : { rowId: match.rowId, columnId: match.columnId });
      // Opening the parents keeps the order of the hits, so the same index names the same hit.
      if (match.row < 0 && match.rowId !== undefined) {
        actions.reveal(match.rowId);
        match = storeApi.getState().searchMatches[wrapped] ?? match;
        if (match.row < 0) return;
      }
      const col = columns.findIndex((c) => c.id === match.columnId);
      if (col === -1) return;
      const paged = storeApi.getState().pageSize;
      let row = match.row;
      if (paged !== null) {
        const full = fullViewOf(storeApi.getState().viewIndex);
        const page = pageOfFullRow(full, match.row, paged);
        if (effectivePage(storeApi.getState().page, pageUnitsOf(full), paged) !== page) actions.setPage(page);
        if (storeApi.getState().page !== page) return;
        row = match.row - pageStartOf(storeApi.getState().viewIndex);
      }
      const coord = { col, row };
      actions.setActiveCellAt(coord);
      scrollToCell(coord);
    },
    [actions, scrollToCell, storeApi],
  );

  // A controlled parent applies the committed text later, so the first match is known only once searchText has caught up.
  useEffect(() => {
    if (jumpOnCommitRef.current === null || jumpOnCommitRef.current !== searchText) return;
    jumpOnCommitRef.current = null;
    goToMatch(0);
  }, [searchText, matches, goToMatch]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      jumpOnCommitRef.current = null;
      input.cancel();
      actions.setSearchText("");
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (input.inputValue !== searchText) {
        jumpOnCommitRef.current = input.inputValue;
        input.flush();
      } else goToMatch(matchIndex + (event.shiftKey ? -1 : 1));
    }
  };

  const hasMatches = matches.length > 0;

  return (
    <div data-grid-search="" className={cn("flex h-8 w-72 items-center gap-1", className)}>
      <InputGroup className="w-full has-disabled:bg-transparent has-disabled:opacity-100 dark:has-disabled:bg-input/30" {...{ [GRID_ATTR.keepFocus]: "" }}>
        <InputGroupAddon align="inline-start">
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          ref={inputRef}
          maxLength={MAX_SPEC_SEARCH_LENGTH}
          {...input.inputProps}
          onChange={(event) => {
            jumpOnCommitRef.current = null;
            input.inputProps.onChange(event);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder ?? labels.toolbar.searchPlaceholder}
          aria-label={labels.toolbar.searchAriaLabel}
        />
        <InputGroupAddon align="inline-end">
          {searchText.trim() !== "" && (
            <span data-grid-search-count="" role="status" aria-live="polite" className="min-w-fit text-xs tabular-nums">
              {hasMatches
                ? capped
                  ? labels.toolbar.searchMatchesCapped(matchIndex + 1)
                  : labels.toolbar.searchMatches(matchIndex + 1, matches.length)
                : labels.toolbar.searchNoMatches}
            </span>
          )}
          <InputGroupButton size="icon-xs" aria-label={labels.toolbar.searchPreviousMatch} disabled={!hasMatches} onClick={() => goToMatch(matchIndex - 1)}>
            <ChevronUp />
          </InputGroupButton>
          <InputGroupButton size="icon-xs" aria-label={labels.toolbar.searchNextMatch} disabled={!hasMatches} onClick={() => goToMatch(matchIndex + 1)}>
            <ChevronDown />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
