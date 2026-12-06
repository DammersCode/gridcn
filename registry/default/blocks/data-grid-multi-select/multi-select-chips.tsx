"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOptionalDataGridLabels, useOptionalDataGridStoreApi, CHOICE_CHIP_OVERFLOW_CLASS, CHOICE_CHIP_ROW_CLASS, ChoiceChip } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { chipTextsOf, choiceOf, DEFAULT_LABELS, joinLabels, resolveMultiSelectLabels, labelOf, maxChipsOf, readValues, type MultiSelectOptions } from "./multi-select-model";
import { countFittingChips, measureChips, observeSize, predictFit, rememberMeasures, sizeOf, type Fit } from "./multi-select-chip-fit";

const subscribeNothing = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** The chips of a cell; also the trigger of the editor. Chips keep their width: the cell shows the ones that fit whole, then `+N`. */
export function MultiSelectChips({ value, options, columnId }: { value: unknown; options?: MultiSelectOptions | undefined; columnId?: string | undefined }) {
  const values = readValues(value);
  const candidates = values.slice(0, maxChipsOf(options));
  const boxRef = useRef<HTMLSpanElement>(null);
  // the box size, not the column width: a flex column also changes with the grid, and the height follows the root font size
  const [size, setSize] = useState<string | null>(null);
  // false in the server render and in hydration, which must not read the cache of this browser
  const hydrated = useSyncExternalStore(subscribeNothing, onClient, onServer);
  const [fontsReady, setFontsReady] = useState(false);
  // open while the cell has focus, until Escape
  const [tipOpen, setTipOpen] = useState(false);
  const gridLabels = useOptionalDataGridLabels();
  const grid = useOptionalDataGridStoreApi();
  const gridLocale = useSyncExternalStore(grid?.subscribe ?? subscribeNothing, () => grid?.getState().locale, () => grid?.getState().locale);
  const moreCount = gridLabels && gridLocale ? resolveMultiSelectLabels({ locale: gridLocale, labels: gridLabels }, options?.labels).moreCount : (options?.labels?.moreCount ?? DEFAULT_LABELS.moreCount);
  const texts = chipTextsOf(values, options, moreCount);
  const widest = texts.more;
  const key = JSON.stringify([fontsReady, texts.total, texts.labels, widest]);
  // a mounting cell computes its count from known widths and only checks that its box is the one of its column
  const [fit, setFit] = useState<Fit | null>(() => (hydrated && columnId !== undefined ? predictFit(columnId, key, texts) : null));
  const fitted = useRef(fit);
  const verified = useRef(false);
  const measuring = fit?.key !== key || (size !== null && size !== fit.size);
  const shown = measuring ? candidates : candidates.slice(0, fit.count);
  const hidden = values.slice(shown.length);
  const hiddenLabels = joinLabels(hidden.map((entry) => labelOf(entry, options)), options);

  const hasValues = values.length > 0;
  useLayoutEffect(() => {
    fitted.current = fit;
  });

  useLayoutEffect(() => {
    const box = boxRef.current;
    // a report of the fitted size changes nothing, so it renders nothing
    if (box) return observeSize(box, (next) => next !== fitted.current?.size && setSize(next));
    return undefined;
  }, [hasValues]);

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- no deps on purpose: ref.current changes are invisible to deps, and the guarded setState converges
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (!measuring) {
      if (!verified.current && fit && fit.size !== sizeOf(box)) setFit(null);
      verified.current = true;
      return;
    }
    const measured = measureChips(box);
    const next = { key, count: measured ? countFittingChips(measured, values.length) : candidates.length, size: sizeOf(box) };
    verified.current = true;
    if (measured) rememberMeasures(columnId, box, texts, measured);
    setFit(next);
    if (size !== null && size !== next.size) setSize(next.size);
  });

  // The cell, not the chip, takes keyboard focus, so a focused cell opens the list of hidden chips.
  useEffect(() => {
    const cell = boxRef.current?.closest<HTMLElement>('[role="gridcell"]');
    if (!cell) return undefined;
    const sync = (event: FocusEvent) => setTipOpen(event.type === "focusin" && event.target === cell);
    // chips that mount in a focused cell, such as after the editor closes
    setTipOpen(cell.ownerDocument.activeElement === cell);
    cell.addEventListener("focusin", sync);
    cell.addEventListener("focusout", sync);
    return () => {
      cell.removeEventListener("focusin", sync);
      cell.removeEventListener("focusout", sync);
    };
  }, [hasValues]);

  useEffect(() => {
    if (document.fonts?.status !== "loading") return;
    let live = true;
    void document.fonts.ready.then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);

  if (values.length === 0) return null;
  const overflow = (
    <span aria-hidden data-slot="chip-overflow" title={tipOpen ? undefined : hiddenLabels || undefined} className={cn("shrink-0 text-muted-foreground", CHOICE_CHIP_OVERFLOW_CLASS, measuring && "invisible")}>
      {measuring ? widest : moreCount(hidden.length)}
    </span>
  );
  return (
    // An inline box follows a text alignment class of the cell.
    <span ref={boxRef} className="block w-full min-w-0">
      <span className={cn("max-w-full min-w-0 overflow-hidden align-middle", CHOICE_CHIP_ROW_CLASS)}>
        {shown.map((entry, i) => {
          const choice = choiceOf(entry, options);
          return <ChoiceChip key={i} label={choice?.label ?? entry} color={choice?.color} className={shown.length > 1 ? "shrink-0" : undefined} />;
        })}
        {(measuring ? widest !== "" : hidden.length > 0) &&
          (tipOpen && !measuring && hiddenLabels ? (
            <Tooltip open onOpenChange={(open, { reason }) => !open && reason === "escape-key" && setTipOpen(false)}>
              <TooltipTrigger render={overflow} />
              <TooltipContent>{hiddenLabels}</TooltipContent>
            </Tooltip>
          ) : (
            overflow
          ))}
        {hidden.length > 0 && <span className="sr-only">{hiddenLabels}</span>}
      </span>
    </span>
  );
}
