"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useDebouncedInput } from "@/registry/default/hooks/use-debounce";
import {
  type DataGridApi,
  useDataGridApi,
  useDataGridLabels,
  useDataGridReadOnly,
  useDataGridScrollToCellAt,
  useDataGridSearchText,
} from "@/registry/default/blocks/data-grid/data-grid";
import {
  GRID_ATTR,
  type GateAbortReason,
  type GateRun,
  isComposingKey,
  useDataGridInputDebounce,
  useDataGridInstanceId,
  useDataGridGateTracker,
  useDataGridSelector,
  useDataGridSearchCapped,
  useDataGridSearchMatches,
  effectivePage,
  fullViewOf,
  pageOfFullRow,
  pageStartOf,
  pageUnitsOf,
  sourceRefusal,
  followSearchHit,
  type SearchHit,
} from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useFindResultWalk } from "./use-find-result-walk";
import type { ReplaceOptions } from "./plan-replace";
import type { UseDataGridFindReplaceOptions } from "./use-data-grid-find-replace";
import { applyReplace, refOfMatch, type ReplaceCtx, type Status } from "./apply-replace";
import { FindRow, ReplaceRow, statusTextOf } from "./find-replace-rows";

export type PanelStore = {
  getOptions(): PanelOptions;
  setOptions(options: PanelOptions): void;
  getState(): { open: boolean; mode: "find" | "replace"; openCount: number };
  subscribe(listener: () => void): () => void;
  open(mode: "find" | "replace"): void;
  setMode(mode: "find" | "replace"): void;
  close(): void;
};

/** Replace options plus the panel's own. */
export type PanelOptions = ReplaceOptions & Pick<UseDataGridFindReplaceOptions, "processReplace" | "className" | "findScope" | "labels">;

type PanelProps = { panelStore: PanelStore };

type Position = { top: number; end: number; rtl: boolean };
type HitJump = { api: DataGridApi<unknown>; scrollToCell: ReturnType<typeof useDataGridScrollToCellAt>; setCursor: (index: number) => void; setCursorHit: (hit: { rowId: string; columnId: string } | null) => void };

/** Docks the panel to the grid's top end corner and follows resize, scroll and the grid's `dir`; returns the cleanup. */
export function trackPosition(instanceId: string, setPosition: Dispatch<SetStateAction<Position>>): () => void {
  let placed: Position | null = null;
  const place = () => {
    const grid = document.querySelector(`[${GRID_ATTR.instance}="${CSS.escape(instanceId)}"]`);
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const top = Math.max(8, rect.top + 8);
    const rtl = getComputedStyle(grid).direction === "rtl";
    const end = Math.max(8, (rtl ? rect.left : window.innerWidth - rect.right) + 24);
    if (placed && placed.top === top && placed.end === end && placed.rtl === rtl) return;
    placed = { top, end, rtl };
    setPosition(placed);
  };
  place();
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true);
  // the root settles its `dir` after the first paint
  const grid = document.querySelector(`[${GRID_ATTR.instance}="${CSS.escape(instanceId)}"]`);
  const observer = new MutationObserver(place);
  if (grid) observer.observe(grid, { attributes: true, attributeFilter: ["dir"] });
  return () => {
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, true);
    observer.disconnect();
  };
}

function goToHit({ api, scrollToCell, setCursor, setCursorHit }: HitJump, index: number): void {
  const list = api.store.getState().searchMatches;
  if (list.length === 0) return;
  const wrapped = ((index % list.length) + list.length) % list.length;
  setCursor(wrapped);
  let match = at(list, wrapped);
  setCursorHit(match.rowId === undefined ? null : { rowId: match.rowId, columnId: match.columnId });
  // Opening the parents keeps the order of the hits, so the same index names the same hit.
  if (match.row < 0 && match.rowId !== undefined) {
    api.actions.reveal(match.rowId);
    match = api.store.getState().searchMatches[wrapped] ?? match;
    if (match.row < 0) return;
  }
  const col = api.store.getState().visibleColumns.findIndex((c) => c.id === match.columnId);
  if (col === -1) return;
  const state = api.store.getState();
  let row = match.row;
  if (state.pageSize !== null) {
    const full = fullViewOf(state.viewIndex);
    const page = pageOfFullRow(full, match.row, state.pageSize);
    if (effectivePage(state.page, pageUnitsOf(full), state.pageSize) !== page) api.actions.setPage(page);
    if (api.store.getState().page !== page) return;
    row = match.row - pageStartOf(api.store.getState().viewIndex);
  }
  api.actions.setActiveCellAt({ col, row });
  scrollToCell({ col, row });
}

export function FindReplacePanel({ panelStore }: PanelProps): ReactNode {
  const { open, mode, openCount } = useSyncExternalStore(panelStore.subscribe, panelStore.getState, panelStore.getState);
  if (!open) return null;
  return createPortal(<PanelBody key={openCount} panelStore={panelStore} showReplace={mode === "replace"} />, document.body);
}

/** The grid state the panel reads: labels, matches, the find scope, and what resets a result walk. */
function usePanelReads(panelStore: PanelStore) {
  const api = useDataGridApi();
  const storeLabels = useDataGridLabels();
  const localLabels = panelStore.getOptions().labels;
  const gridLabels = useMemo(() => withLocalLabels(storeLabels, "findReplace", localLabels), [storeLabels, localLabels]);
  const labels = gridLabels.findReplace;
  const readOnly = useDataGridReadOnly();
  const replaceRefused = useDataGridSelector<unknown, boolean>((state) => sourceRefusal(state, "replace") !== null);
  const instanceId = useDataGridInstanceId();
  const replaceRowId = useId();
  const matches = useDataGridSearchMatches();
  const capped = useDataGridSearchCapped();
  const searchedText = useDataGridSearchText();
  const scrollToCell = useDataGridScrollToCellAt();
  const resultExceedsLoaded = useDataGridSelector<unknown, boolean>((state) => state.totalRowCount !== undefined || state.sortMode === "server" || state.filterMode === "server");
  const resultScope = resultExceedsLoaded && panelStore.getOptions().findScope === "result";
  const scopeText = resultScope ? labels.scopeResult : labels.scopeLoadedRows;
  const showScope = resultExceedsLoaded && scopeText !== "";
  const totalRowCount = useDataGridSelector<unknown, number | null | undefined>((state) => state.totalRowCount);
  const sortState = useDataGridSelector<unknown, unknown>((state) => state.sortState);
  const filterState = useDataGridSelector<unknown, unknown>((state) => state.filterState);
  const scopeId = useId();
  return { panelStore, api, gridLabels, labels, readOnly, replaceRefused, instanceId, replaceRowId, matches, capped, searchedText, scrollToCell, resultScope, scopeText, showScope, totalRowCount, sortState, filterState, scopeId };
}

type PanelReads = ReturnType<typeof usePanelReads>;

/** The panel's own state: the replacement, the search options, the cursor that follows its hit, the status, and the position. */
function usePanelState({ api, matches, searchedText }: PanelReads) {
  const delayMs = useDataGridInputDebounce();
  const [replacement, setReplacement] = useState("");
  const [searchOptions, setSearchOptions] = useState(() => ({ ...api.store.getState().searchOptions, byWord: false }));
  const [storedCursor, setCursor] = useState(0);
  // The cursor follows its cell when a write adds or drops an earlier hit.
  const [cursorHit, setCursorHit] = useState<SearchHit | null>(null);
  const followed = followSearchHit(matches, cursorHit, storedCursor);
  if (followed !== -1 && followed !== storedCursor) setCursor(followed);
  const cursor = Math.max(0, Math.min(followed === -1 ? storedCursor : followed, matches.length - 1));
  // restart at the first hit during render when the query changes; a data change keeps the position
  const queryKey = `${JSON.stringify(searchedText)}${searchOptions.matchCase}${searchOptions.wholeCell}`;
  const [lastQueryKey, setLastQueryKey] = useState(queryKey);
  if (lastQueryKey !== queryKey) {
    setLastQueryKey(queryKey);
    setCursor(0);
    setCursorHit(null);
  }
  const [status, setStatus] = useState<Status>(null);
  const [position, setPosition] = useState<Position>({ top: 8, end: 8, rtl: false });
  return { delayMs, replacement, setReplacement, searchOptions, setSearchOptions, setCursor, setCursorHit, cursor, queryKey, status, setStatus, position, setPosition };
}

type PanelState = ReturnType<typeof usePanelState>;

/** The panel's refs, its find input, and the effects of its mount, a new search, and its position. */
function usePanelSession(reads: PanelReads, state: PanelState) {
  const { panelStore, api, instanceId, searchedText } = reads;
  const { delayMs, searchOptions, setStatus, setPosition } = state;
  const findRef = useRef<HTMLInputElement | null>(null);
  const applyTokenRef = useRef(0);
  const hookRunRef = useRef<GateRun | null>(null);
  const gates = useDataGridGateTracker();
  const abortHook = (reason?: GateAbortReason) => {
    if (hookRunRef.current) gates.abortRun(hookRunRef.current, reason);
  };
  const replacedRef = useRef<Map<string, Set<string>>>(new Map());
  const [opener] = useState(() => {
    const grid = document.querySelector(`[${GRID_ATTR.instance}="${CSS.escape(instanceId)}"]`);
    const active = document.activeElement;
    return grid !== null && active instanceof HTMLElement && grid.contains(active) ? active : null;
  });

  useEffect(() => {
    findRef.current?.focus();
    findRef.current?.select();
    return () => {
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- a counter must bump the live value, not a mount-time copy
      applyTokenRef.current++;
      abortHook("cancelled");
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- abortHook reads hookRunRef at call time, so the first closure is current
  }, []);

  const findInput = useDebouncedInput(searchedText, (text) => api.actions.setSearchText(text, searchOptions), { delayMs });
  const storeByWord = useDataGridSelector<unknown, boolean>((state) => state.searchOptions.byWord !== false);
  const [byWordBefore] = useState(() => api.store.getState().searchOptions.byWord);
  // A toolbar search splits words; the panel searches the phrase again, so its hits are the cells Replace changes.
  useEffect(() => {
    if (storeByWord && api.store.getState().searchOptions.byWord !== false) api.actions.setSearchText(searchedText, searchOptions);
  }, [api, searchedText, searchOptions, storeByWord]);
  // On close the search goes back to the mode it had before the panel opened.
  useEffect(
    () => () => {
      const { searchText, searchOptions: now } = api.store.getState();
      if (byWordBefore !== false && now.byWord === false) api.actions.setSearchText(searchText, { byWord: byWordBefore });
    },
    [api, byWordBefore],
  );
  const jumpOnCommitRef = useRef<string | null>(null);

  useEffect(() => {
    replacedRef.current.clear();
    setStatus(null);
    applyTokenRef.current++;
    abortHook();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- fires on a new search only; abortHook reads hookRunRef at call time
  }, [searchedText, searchOptions]);

  const closePanel = () => {
    panelStore.close();
    if (!opener) return;
    if (opener.isConnected && opener.closest("[role='columnheader']")) opener.focus();
    else api.focus();
  };

  useLayoutEffect(() => trackPosition(instanceId, setPosition), [instanceId, setPosition]);

  const runSearch = (text: string, options: { matchCase: boolean; wholeCell: boolean }) => {
    findInput.cancel();
    api.actions.setSearchText(text, options);
  };
  return { findRef, applyTokenRef, hookRunRef, gates, abortHook, replacedRef, findInput, jumpOnCommitRef, closePanel, runSearch };
}

type PanelSession = ReturnType<typeof usePanelSession>;

/** Steps through the hits: within the loaded rows, or through the whole result when the find scope is `"result"`. */
function useHitSteps(reads: PanelReads, state: PanelState, jumpOnCommitRef: PanelSession["jumpOnCommitRef"]) {
  const { api, scrollToCell, resultScope, sortState, filterState, searchedText, matches } = reads;
  const { setCursor, setCursorHit, cursor, queryKey } = state;
  const goTo = useCallback((index: number) => goToHit({ api, scrollToCell, setCursor, setCursorHit }, index), [api, scrollToCell, setCursor, setCursorHit]);

  const walkResetKey = useMemo(() => ({}), [queryKey, sortState, filterState]); // eslint-disable-line react-hooks/exhaustive-deps
  const walk = useFindResultWalk({ enabled: resultScope, resetKey: walkResetKey, goTo });
  const stepBy = (direction: 1 | -1) => {
    if (!walk.step(direction, cursor)) goTo(cursor + direction);
  };

  // A controlled parent applies the committed text later, so the first match is known only once searchedText has caught up.
  useEffect(() => {
    if (jumpOnCommitRef.current === null || jumpOnCommitRef.current !== searchedText) return;
    if (matches.length === 0) return;
    jumpOnCommitRef.current = null;
    goTo(0);
  }, [searchedText, matches, goTo, jumpOnCommitRef]);
  return { goTo, walk, stepBy };
}

/** The find and replace input handlers, and the panel's own keys. */
function usePanelHandlers(reads: PanelReads, state: PanelState, session: PanelSession, steps: ReturnType<typeof useHitSteps>) {
  const { panelStore, api, replaceRefused, searchedText } = reads;
  const { replacement, setReplacement, searchOptions, setSearchOptions, cursor, setStatus } = state;
  const { findRef, applyTokenRef, hookRunRef, gates, abortHook, replacedRef, findInput, jumpOnCommitRef, closePanel, runSearch } = session;
  const { goTo, stepBy } = steps;
  const find = findInput.inputValue;
  const canReplace = !replaceRefused && find.trim() !== "";
  const replaceCtx: ReplaceCtx = { api, panelStore, find, replacement, searchOptions, cursor, replacedRef, applyTokenRef, hookRunRef, gates, abortHook, setStatus, runSearch, goTo };
  const apply = (only: { rowId: string; columnId: string } | undefined, nextIndex = cursor) => applyReplace(replaceCtx, only, nextIndex);

  const replaceOne = () => {
    let target = refOfMatch(api.store.getState(), cursor);
    const s = api.store.getState();
    // A match under closed parents opens them first, as Next does, so Replace can change it.
    if (!target && canReplace && s.editing === null && (s.searchMatches[cursor]?.row ?? 0) < 0) {
      goTo(cursor);
      target = refOfMatch(api.store.getState(), cursor);
    }
    if (target) apply(target.ref, target.index);
  };

  return {
    find,
    canReplace,
    replaceOne,
    replaceAll: () => apply(undefined),
    onFindChange: (event: ChangeEvent<HTMLInputElement>) => {
      setStatus(null);
      applyTokenRef.current++;
      abortHook();
      replacedRef.current.clear();
      jumpOnCommitRef.current = null;
      findInput.inputProps.onChange(event);
    },
    toggle: (key: "matchCase" | "wholeCell") => {
      const next = { ...searchOptions, [key]: !searchOptions[key] };
      setSearchOptions(next);
      setStatus(null);
      replacedRef.current.clear();
      runSearch(find, next);
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
      event.stopPropagation();
      if (isComposingKey(event)) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        findRef.current?.focus();
        findRef.current?.select();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        findInput.cancel();
        closePanel();
      }
    },
    onFindKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.key !== "Enter" || isComposingKey(event)) return;
      event.preventDefault();
      if (findInput.inputValue !== searchedText) {
        jumpOnCommitRef.current = findInput.inputValue;
        findInput.flush();
      } else stepBy(event.shiftKey ? -1 : 1);
    },
    onReplacementChange: (event: ChangeEvent<HTMLInputElement>) => {
      setReplacement(event.target.value);
      replacedRef.current.clear();
      applyTokenRef.current++;
      abortHook();
      setStatus(null);
    },
    onReplaceKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.key !== "Enter" || isComposingKey(event) || !canReplace) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) apply(undefined);
      else replaceOne();
    },
  };
}

/** The status line: the match position, a refusal or a replace count, or "no results". */
function panelStatusOf({ gridLabels, matches, searchedText, resultScope, totalRowCount, capped }: PanelReads, { status, cursor }: PanelState, find: string) {
  const hasMatches = matches.length > 0;
  const resultHasRows = resultScope && typeof totalRowCount === "number" && totalRowCount > 0;
  const canStep = hasMatches || (resultHasRows && find.trim() !== "" && searchedText === find);
  const noResults = status === null && find.trim() !== "" && searchedText === find && !hasMatches && !resultHasRows;
  const statusText = statusTextOf({ labels: gridLabels, status, find, searchedText, resultScope, totalRowCount, hasMatches, cursor, matchCount: matches.length, capped });
  return { hasMatches, canStep, noResults, statusText };
}

function PanelBody({ panelStore, showReplace }: PanelProps & { showReplace: boolean }): ReactNode {
  const reads = usePanelReads(panelStore);
  const { gridLabels, labels, readOnly, replaceRowId, resultScope, scopeText, showScope, scopeId } = reads;
  const state = usePanelState(reads);
  const { searchOptions, replacement, position } = state;
  const session = usePanelSession(reads, state);
  const steps = useHitSteps(reads, state, session.jumpOnCommitRef);
  const handlers = usePanelHandlers(reads, state, session, steps);
  const { hasMatches, canStep, noResults, statusText } = panelStatusOf(reads, state, handlers.find);

  // Not the Popover primitive: the panel docks to the grid corner without a trigger and keeps its own focus and Escape rules.
  return (
    <div
      role="dialog"
      aria-label={labels.dialogLabel}
      {...{ [GRID_ATTR.findReplacePanel]: "", [GRID_ATTR.keepFocus]: "" }}
      onKeyDown={handlers.onKeyDown}
      onCopy={(event) => event.stopPropagation()}
      onCut={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      // body-portaled: physical offsets and `dir` follow the grid, not the page
      dir={position.rtl ? "rtl" : "ltr"}
      style={{ position: "fixed", top: position.top, ...(position.rtl ? { left: position.end } : { right: position.end }), zIndex: 50, maxWidth: `calc(100vw - ${position.end}px - 8px)` }}
      className={cn("flex w-80 flex-col gap-1 rounded-lg bg-popover p-2 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10", panelStore.getOptions().className)}
    >
      <FindRow
        labels={gridLabels}
        readOnly={readOnly}
        showReplace={showReplace}
        replaceRowId={replaceRowId}
        panelStore={panelStore}
        findRef={session.findRef}
        inputProps={session.findInput.inputProps}
        onFindChange={handlers.onFindChange}
        onFindKeyDown={handlers.onFindKeyDown}
        describedBy={showScope ? scopeId : undefined}
        searchOptions={searchOptions}
        toggle={handlers.toggle}
        canStep={canStep}
        stepBy={steps.stepBy}
        closePanel={session.closePanel}
      />
      {showReplace && (
        <ReplaceRow
          labels={gridLabels}
          readOnly={readOnly}
          replaceRowId={replaceRowId}
          replacement={replacement}
          onReplacementChange={handlers.onReplacementChange}
          onReplaceKeyDown={handlers.onReplaceKeyDown}
          disabled={!handlers.canReplace || !hasMatches}
          resultScope={resultScope}
          replaceOne={handlers.replaceOne}
          replaceAll={handlers.replaceAll}
        />
      )}
      {showScope && (
        <p id={scopeId} className="px-1 text-xs text-muted-foreground">
          {scopeText}
        </p>
      )}
      <div role="status" aria-live="polite" aria-busy={steps.walk.busy} title={statusText} className={cn("h-5 truncate px-1 font-mono text-xs tabular-nums", noResults ? "text-destructive" : "text-muted-foreground")}>
        {statusText}
      </div>
    </div>
  );
}
