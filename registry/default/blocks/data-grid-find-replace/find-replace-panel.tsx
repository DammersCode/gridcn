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
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, Replace, ReplaceAll, WholeWord, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import { useDebouncedInput } from "@/registry/default/hooks/use-debounce";
import {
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
  dataIndexOf,
  fullViewOf,
  pageOfFullRow,
  pageStartOf,
  pageUnitsOf,
  reportCallbackError,
  warnDevOnce,
} from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at, isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { useFindResultWalk } from "./use-find-result-walk";
import { MAX_REPLACE_INPUT_LENGTH, parseReturnedPatches, planReplace, resolveReplaceLimit, type ReplaceOptions, type ReplacePlan } from "./plan-replace";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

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
export type PanelOptions = ReplaceOptions & {
  processReplace?: ((ctx: { plan: ReplacePlan; signal: AbortSignal }) => ReplacePlan | false | Promise<ReplacePlan | false>) | undefined;
  className?: string | undefined;
  findScope?: "loaded" | "result" | undefined;
};

type PanelProps = { panelStore: PanelStore };

type Status = { kind: "replaced"; replaced: number; skipped: number; more: boolean; closedParents: boolean } | { kind: "validating" } | { kind: "cancelled" } | null;


/** True when a row the plan writes is gone or is another object since the plan was built. */
function patchedRowsChanged(before: { data: readonly unknown[]; getRowId: (row: never, index: number) => string }, after: { data: readonly unknown[]; getRowId: (row: never, index: number) => string }, plan: ReplacePlan): boolean {
  const ids = new Set(plan.patches.map((patch) => patch.rowId));
  const rowsBefore = new Map<string, unknown>();
  before.data.forEach((row, index) => {
    if (row === undefined) return;
    // getRowId is row-generic; the row comes from the same data
    const id = before.getRowId(row as never, index);
    if (ids.has(id)) rowsBefore.set(id, row);
  });
  let seen = 0;
  for (let index = 0; index < after.data.length; index++) {
    const row = after.data[index];
    if (row === undefined) continue;
    // getRowId is row-generic; the row comes from the same data
    const id = after.getRowId(row as never, index);
    if (!rowsBefore.has(id)) continue;
    seen++;
    if (rowsBefore.get(id) !== row) return true;
  }
  return seen < rowsBefore.size;
}

/** Writes `patches` as one replace; `undefined` when a callback of the write threw, which goes to `reportError`. */
function writeReplace<T>(updateCells: (patches: ReplacePlan["patches"], options: { source: "replace"; reorder: "defer" }) => T, patches: ReplacePlan["patches"]): T | undefined {
  try {
    return updateCells(patches, { source: "replace", reorder: "defer" });
  } catch (error) {
    reportCallbackError("a callback threw during the replace, so the replace is cancelled:", error);
    return undefined;
  }
}

function isUsablePlan(plan: unknown, limit: number): plan is ReplacePlan {
  if (!isRecord(plan)) return false;
  const patches = plan["patches"];
  if (!Array.isArray(patches) || patches.length > limit) return false;
  return patches.every((patch: unknown) => isRecord(patch) && typeof patch["rowId"] === "string" && typeof patch["columnId"] === "string");
}

export function FindReplacePanel({ panelStore }: PanelProps): ReactNode {
  const { open, mode, openCount } = useSyncExternalStore(panelStore.subscribe, panelStore.getState, panelStore.getState);
  if (!open) return null;
  return createPortal(<PanelBody key={openCount} panelStore={panelStore} showReplace={mode === "replace"} />, document.body);
}

function PanelBody({ panelStore, showReplace }: PanelProps & { showReplace: boolean }): ReactNode {
  const api = useDataGridApi();
  const labels = useDataGridLabels().findReplace;
  const readOnly = useDataGridReadOnly();
  const serverHeld = useDataGridSelector<unknown, boolean>((state) => state.serverHeld);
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

  const delayMs = useDataGridInputDebounce();
  const [replacement, setReplacement] = useState("");
  const [searchOptions, setSearchOptions] = useState(() => api.store.getState().searchOptions);
  const [storedCursor, setCursor] = useState(0);
  // The cursor follows its cell when a write adds or drops an earlier hit.
  const [cursorHit, setCursorHit] = useState<{ rowId: string; columnId: string } | null>(null);
  const followed = cursorHit === null ? -1 : matches.findIndex((m) => m.rowId === cursorHit.rowId && m.columnId === cursorHit.columnId);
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
  const [position, setPosition] = useState<{ top: number; end: number; rtl: boolean }>({ top: 8, end: 8, rtl: false });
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
      applyTokenRef.current++;
      abortHook("cancelled");
    };
  }, []);

  const findInput = useDebouncedInput(searchedText, (text) => api.actions.setSearch(text, searchOptions), { delayMs });
  const find = findInput.inputValue;
  const jumpOnCommitRef = useRef<string | null>(null);

  useEffect(() => {
    replacedRef.current.clear();
    setStatus(null);
    applyTokenRef.current++;
    abortHook();
  }, [searchedText, searchOptions]);

  const closePanel = () => {
    panelStore.close();
    if (!opener) return;
    if (opener.isConnected && opener.closest("[role='columnheader']")) opener.focus();
    else api.focus();
  };

  useLayoutEffect(() => {
    const place = () => {
      const grid = document.querySelector(`[${GRID_ATTR.instance}="${CSS.escape(instanceId)}"]`);
      if (!grid) return;
      const rect = grid.getBoundingClientRect();
      const top = Math.max(8, rect.top + 8);
      const rtl = getComputedStyle(grid).direction === "rtl";
      const end = Math.max(8, (rtl ? rect.left : window.innerWidth - rect.right) + 24);
      setPosition((current) => (current.top === top && current.end === end && current.rtl === rtl ? current : { top, end, rtl }));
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
  }, [instanceId]);

  const runSearch = (text: string, options: { matchCase: boolean; wholeCell: boolean }) => {
    findInput.cancel();
    api.actions.setSearch(text, options);
  };

  const goTo = useCallback(
    (index: number) => {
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
    },
    [api, scrollToCell],
  );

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
  }, [searchedText, matches, goTo]);

  const onFindChange = (event: ChangeEvent<HTMLInputElement>) => {
    setStatus(null);
    applyTokenRef.current++;
    abortHook();
    replacedRef.current.clear();
    jumpOnCommitRef.current = null;
    findInput.inputProps.onChange(event);
  };

  const toggle = (key: "matchCase" | "wholeCell") => {
    const next = { ...searchOptions, [key]: !searchOptions[key] };
    setSearchOptions(next);
    setStatus(null);
    replacedRef.current.clear();
    runSearch(find, next);
  };

  const canReplace = !readOnly && !serverHeld && find.trim() !== "";

  const refOfIndex = (s: ReturnType<typeof api.store.getState>, index: number): { rowId: string; columnId: string } | null => {
    const match = s.searchMatches[index];
    if (!match) return null;
    const dataIndex = dataIndexOf(fullViewOf(s.viewIndex), match.row);
    const row = dataIndex === undefined ? undefined : s.data[dataIndex];
    if (dataIndex === undefined || row === undefined) return null;
    return { rowId: s.getRowId(row, dataIndex), columnId: match.columnId };
  };

  const refOfMatch = (): { ref: { rowId: string; columnId: string }; index: number } | null => {
    const s = api.store.getState();
    const active = s.activeCell;
    const activeColumnId = active ? s.visibleColumns[active.col]?.id : undefined;
    const start = pageStartOf(s.viewIndex);
    const activeIndex = active ? s.searchMatches.findIndex((m) => m.row === active.row + start && m.columnId === activeColumnId) : -1;
    const index = activeIndex === -1 ? cursor : activeIndex;
    const ref = refOfIndex(s, index);
    return ref ? { ref, index } : null;
  };

  const apply = (only: { rowId: string; columnId: string } | undefined, nextIndex = cursor) => {
    const s = api.store.getState();
    if (s.readOnly || s.serverHeld || s.editing !== null || find.trim() === "") return;
    const replaced = replacedRef.current;
    const replacedAt = only ? refOfIndex(s, nextIndex) : null;
    const skip = only ? undefined : (ref: { rowId: string; columnId: string }) => replaced.get(ref.rowId)?.has(ref.columnId) === true;
    const closedParents = !only && s.searchMatches.some((match) => match.row < 0);
    const plan = planReplace(s, find, replacement, { ...panelStore.getOptions(), ...searchOptions, only, skip });
    const run = (finalPlan: ReplacePlan) => {
      if (!only && !finalPlan.remaining) replaced.clear();
      const verdict = finalPlan.patches.length === 0 ? null : writeReplace(api.actions.updateCells, finalPlan.patches);
      if (verdict === undefined) {
        setStatus({ kind: "cancelled" });
        return;
      }
      const token = ++applyTokenRef.current;
      const finish = (settled: { applied: number; skipped: readonly unknown[] } | null) => {
        // a dropped or failed write wrote nothing, so the next Replace All plans its cells again
        const wrote = settled === null ? finalPlan.patches.length === 0 : settled.applied > 0 || settled.skipped.length > 0;
        if (!only && finalPlan.remaining && wrote) for (const { rowId, columnId } of finalPlan.patches) replaced.set(rowId, (replaced.get(rowId) ?? new Set()).add(columnId));
        setStatus({
          kind: "replaced",
          replaced: settled?.applied ?? 0,
          skipped: finalPlan.skipped.length + (settled?.skipped.length ?? 0),
          more: finalPlan.remaining,
          closedParents,
        });
        runSearch(find, searchOptions);
        if (only) {
          const after = api.store.getState();
          const columnOrder = (columnId: string) => after.visibleColumns.findIndex((c) => c.id === columnId);
          const afterView = fullViewOf(after.viewIndex);
          const replacedRow = replacedAt ? afterView.findIndex((_, viewRow) => {
            const dataIndex = dataIndexOf(afterView, viewRow);
            const row = dataIndex === undefined ? undefined : after.data[dataIndex];
            return dataIndex !== undefined && row !== undefined && after.getRowId(row, dataIndex) === replacedAt.rowId;
          }) : -1;
          const next =
            replacedAt && replacedRow !== -1
              ? after.searchMatches.findIndex((m) => m.row > replacedRow || (m.row === replacedRow && columnOrder(m.columnId) > columnOrder(replacedAt.columnId)))
              : nextIndex;
          goTo(next === -1 ? 0 : next);
        }
      };
      if (verdict?.pending) {
        setStatus({ kind: "validating" });
        void verdict.settled?.then(
          (settled) => {
            if (token === applyTokenRef.current) finish(settled);
          },
          () => {
            if (token === applyTokenRef.current) finish(null);
          },
        );
        return;
      }
      finish(verdict);
    };

    const processReplace = panelStore.getOptions().processReplace;
    if (!processReplace) {
      run(plan);
      return;
    }
    abortHook();
    const hookRun = gates.begin("processReplace", (now) => now.readOnly || now.serverHeld || now.editing !== null);
    hookRunRef.current = hookRun;
    const hookToken = ++applyTokenRef.current;
    setStatus({ kind: "validating" });
    const limit = resolveReplaceLimit(panelStore.getOptions().replaceAllLimit);
    const current = () => hookToken === applyTokenRef.current && !hookRun.aborted;
    hookRun.signal.addEventListener("abort", () => {
      if (hookToken === applyTokenRef.current) setStatus({ kind: "cancelled" });
    });
    gates.hold(hookRun);
    void Promise.resolve()
      .then(() => processReplace({ plan, signal: hookRun.signal }))
      .then(
        (result) => {
          gates.settle(hookRun);
          if (!current()) return;
          const latest = api.store.getState();
          if (latest.readOnly || latest.serverHeld || latest.editing !== null || result === false) {
            setStatus({ kind: "cancelled" });
            return;
          }
          if (!isUsablePlan(result, limit)) {
            if (process.env.NODE_ENV !== "production") warnDevOnce("processReplace returned no plan or more patches than replaceAllLimit; the replace is cancelled", "[data-grid-find-replace]");
            setStatus({ kind: "cancelled" });
            return;
          }
          if (latest.data !== s.data && patchedRowsChanged(s, latest, result)) {
            setStatus({ kind: "cancelled" });
            return;
          }
          const visible = new Set(latest.visibleColumns.map((column) => column.id));
          const hidden = result.patches.filter((patch) => !visible.has(patch.columnId));
          const skipped = [...(Array.isArray(result.skipped) ? result.skipped : []), ...hidden.map(({ rowId, columnId }) => ({ ref: { rowId, columnId }, reason: "hidden" as const }))];
          const shown = hidden.length > 0 ? result.patches.filter((patch) => visible.has(patch.columnId)) : result.patches;
          const parsed = parseReturnedPatches(latest, shown);
          run({ patches: parsed.patches, skipped: [...skipped, ...parsed.skipped], remaining: result.remaining === true });
        },
        (error: unknown) => {
          gates.settle(hookRun);
          if (!current()) return;
          reportCallbackError("processReplace threw, so the replace is cancelled:", error);
          setStatus({ kind: "cancelled" });
        },
      )
      .catch((error: unknown) => {
        reportCallbackError("a callback threw during the replace, so the replace is cancelled:", error);
        if (hookToken === applyTokenRef.current) setStatus({ kind: "cancelled" });
      });
  };

  const replaceOne = () => {
    let target = refOfMatch();
    const s = api.store.getState();
    // A match under closed parents opens them first, as Next does, so Replace can change it.
    if (!target && canReplace && s.editing === null && (s.searchMatches[cursor]?.row ?? 0) < 0) {
      goTo(cursor);
      target = refOfMatch();
    }
    if (target) apply(target.ref, target.index);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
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
  };

  const onFindKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || isComposingKey(event)) return;
    event.preventDefault();
    if (findInput.inputValue !== searchedText) {
      jumpOnCommitRef.current = findInput.inputValue;
      findInput.flush();
    } else stepBy(event.shiftKey ? -1 : 1);
  };

  const onReplaceKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || isComposingKey(event) || !canReplace) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) apply(undefined);
    else replaceOne();
  };

  const hasMatches = matches.length > 0;
  const resultHasRows = resultScope && typeof totalRowCount === "number" && totalRowCount > 0;
  const canStep = hasMatches || (resultHasRows && find.trim() !== "" && searchedText === find);
  const noResults = status === null && find.trim() !== "" && searchedText === find && !hasMatches && !resultHasRows;
  const statusText = (() => {
    if (status?.kind === "validating") return labels.validating;
    if (status?.kind === "cancelled") return labels.replaceCancelled;
    if (status?.kind === "replaced") {
      const replacedText = labels.replaced(status.replaced, status.skipped);
      if (status.more) return labels.replacedAndMore(replacedText, labels.moreRemain);
      return status.closedParents ? labels.replacedAndMore(replacedText, labels.closedParentMatches) : replacedText;
    }
    if (find.trim() === "") return labels.typeToSearch;
    if (searchedText !== find) return "";
    if (resultScope && typeof totalRowCount === "number") return totalRowCount > 0 ? labels.resultRows(totalRowCount) : labels.noMatches;
    return hasMatches ? labels.position(cursor + 1, matches.length, capped) : labels.noMatches;
  })();

  const optionToggle = (key: "matchCase" | "wholeCell", label: string, icon: ReactNode) => (
    <Button
      type="button"
      variant={searchOptions[key] ? "default" : "ghost"}
      size="icon"
      title={label}
      aria-label={label}
      aria-pressed={searchOptions[key]}
      data-state={searchOptions[key] ? "on" : "off"}
      onClick={() => toggle(key)}
      className={cn("shrink-0", searchOptions[key] ? "forced-colors:border-2 forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]" : "text-muted-foreground")}
    >
      {icon}
    </Button>
  );

  // Not the Popover primitive: the panel docks to the grid corner without a trigger and keeps its own focus and Escape rules.
  return (
    <div
      role="dialog"
      aria-label={labels.dialogLabel}
      {...{ [GRID_ATTR.findReplacePanel]: "", [GRID_ATTR.keepFocus]: "" }}
      onKeyDown={onKeyDown}
      onCopy={(event) => event.stopPropagation()}
      onCut={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      // body-portaled: physical offsets and `dir` follow the grid, not the page
      dir={position.rtl ? "rtl" : "ltr"}
      style={{ position: "fixed", top: position.top, ...(position.rtl ? { left: position.end } : { right: position.end }), zIndex: 50, maxWidth: `calc(100vw - ${position.end}px - 8px)` }}
      className={cn("flex w-80 flex-col gap-1 rounded-lg bg-popover p-2 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10", panelStore.getOptions().className)}
    >
      <div className="flex items-center gap-1">
        {!readOnly && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-8 shrink-0"
            aria-label={labels.toggleReplace}
            aria-expanded={showReplace}
            aria-controls={replaceRowId}
            onClick={() => panelStore.setMode(showReplace ? "find" : "replace")}
          >
            <ChevronRight className={showReplace ? "rotate-90" : "rtl:rotate-180"} />
          </Button>
        )}
        <div data-find-field="" className="flex h-9 min-w-0 flex-1 items-center rounded-md border border-input bg-transparent pe-0.5 focus-within:ring-2 focus-within:ring-ring/50">
          <Input
            ref={findRef}
            maxLength={MAX_REPLACE_INPUT_LENGTH}
            {...findInput.inputProps}
            onChange={onFindChange}
            onKeyDown={onFindKeyDown}
            aria-label={labels.findLabel}
            aria-describedby={showScope ? scopeId : undefined}
            placeholder={labels.findLabel}
            className="h-8 min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
          {optionToggle("matchCase", labels.matchCase, <CaseSensitive />)}
          {optionToggle("wholeCell", labels.wholeCell, <WholeWord />)}
        </div>
        <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0" aria-label={labels.previous} title={labels.previousTitle} disabled={!canStep} onClick={() => stepBy(-1)}>
          <ChevronUp />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0" aria-label={labels.next} title={labels.nextTitle} disabled={!canStep} onClick={() => stepBy(1)}>
          <ChevronDown />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0" aria-label={labels.close} title={labels.close} onClick={closePanel}>
          <X />
        </Button>
      </div>
      {showReplace && (
        <div id={replaceRowId} className="flex items-center gap-1">
          {!readOnly && <span aria-hidden="true" className="size-8 shrink-0" />}
          <InputGroup className="h-9 min-w-0 flex-1">
          <InputGroupInput
            value={replacement}
            maxLength={MAX_REPLACE_INPUT_LENGTH}
            onChange={(event) => {
              setReplacement(event.target.value);
              replacedRef.current.clear();
              applyTokenRef.current++;
              abortHook();
              setStatus(null);
            }}
            onKeyDown={onReplaceKeyDown}
            aria-label={labels.replaceLabel}
            placeholder={labels.replaceLabel}
            disabled={readOnly}
          />
          <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" className="size-8" aria-label={labels.replace} title={labels.replace} disabled={!canReplace || !hasMatches} onClick={replaceOne}>
            <Replace />
          </InputGroupButton>
          <InputGroupButton size="icon-xs" className="size-8" aria-label={labels.replaceAll} aria-description={resultScope ? labels.replaceLoadedRows : undefined} title={resultScope ? labels.replaceLoadedRows : labels.replaceAll} disabled={!canReplace || !hasMatches} onClick={() => apply(undefined)}>
            <ReplaceAll />
          </InputGroupButton>
          </InputGroupAddon>
          </InputGroup>
        </div>
      )}
      {showScope && (
        <p id={scopeId} className="px-1 text-xs text-muted-foreground">
          {scopeText}
        </p>
      )}
      <div role="status" aria-live="polite" aria-busy={walk.busy} title={statusText} className={cn("h-5 truncate px-1 font-mono text-xs tabular-nums", noResults ? "text-destructive" : "text-muted-foreground")}>
        {statusText}
      </div>
    </div>
  );
}
