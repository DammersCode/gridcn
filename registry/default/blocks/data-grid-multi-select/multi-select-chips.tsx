"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { ChoiceChip } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { choiceOf, DEFAULT_LABELS, labelOf, maxChipsOf, readValues, type MultiSelectOptions } from "./multi-select-model";
import { countFittingChips, measureChips, observeSize, predictFit, rememberMeasures, sizeOf, type Fit } from "./multi-select-chip-fit";

const subscribeNothing = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** The chips of a cell; also the trigger of the editor. Chips keep their width: the cell shows the ones that fit whole, then `+N`. */
export function MultiSelectChips({ value, options, columnId }: { value: unknown; options?: MultiSelectOptions; columnId?: string }) {
  const values = readValues(value);
  const candidates = values.slice(0, maxChipsOf(options));
  const boxRef = useRef<HTMLSpanElement>(null);
  // the box size, not the column width: a flex column also changes with the grid, and the height follows the root font size
  const [size, setSize] = useState<string | null>(null);
  // false in the server render and in hydration, which must not read the cache of this browser
  const hydrated = useSyncExternalStore(subscribeNothing, onClient, onServer);
  const [fontsReady, setFontsReady] = useState(false);
  const moreCount = options?.labels?.moreCount ?? DEFAULT_LABELS.moreCount;
  // the longest +N the cell can show, which the measuring pass reserves: a plural form may be longer for a smaller count
  const widest = candidates.reduce((longest, _, index) => {
    // the cell shows from 1 to all candidates
    const hiddenCount = values.length - (index + 1);
    const text = hiddenCount > 0 ? moreCount(hiddenCount) : "";
    return text.length > longest.length ? text : longest;
  }, "");
  // a new key renders every candidate again, and the layout effect trims them before the paint; it holds the texts, which set the widths
  const texts = { labels: candidates.map((entry) => labelOf(entry, options)), more: widest, total: values.length };
  const key = JSON.stringify([fontsReady, texts.total, texts.labels, widest]);
  // a mounting cell computes its count from known widths and only checks that its box is the one of its column
  const [fit, setFit] = useState<Fit | null>(() => (hydrated && columnId !== undefined ? predictFit(columnId, key, texts) : null));
  const fitted = useRef(fit);
  const verified = useRef(false);
  const measuring = fit?.key !== key || (size !== null && size !== fit.size);
  const shown = measuring ? candidates : candidates.slice(0, fit.count);
  const hidden = values.slice(shown.length);
  const hiddenLabels = hidden.map((entry) => labelOf(entry, options)).join(", ");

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

  useEffect(() => {
    if (document.fonts?.status !== "loading") return;
    let live = true;
    void document.fonts.ready.then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);

  if (values.length === 0) return null;
  return (
    // An inline box follows a text alignment class of the cell.
    <span ref={boxRef} className="block w-full min-w-0">
      <span className="inline-flex max-w-full min-w-0 items-center gap-1 overflow-hidden align-middle">
        {shown.map((entry, i) => {
          const choice = choiceOf(entry, options);
          return <ChoiceChip key={i} label={choice?.label ?? entry} color={choice?.color} className={shown.length > 1 ? "shrink-0" : undefined} />;
        })}
        {(measuring ? widest !== "" : hidden.length > 0) && (
          <span aria-hidden data-slot="chip-overflow" title={hiddenLabels || undefined} className={cn("shrink-0 text-xs text-muted-foreground tabular-nums", measuring && "invisible")}>
            {measuring ? widest : moreCount(hidden.length)}
          </span>
        )}
        {hidden.length > 0 && <span className="sr-only">{hiddenLabels}</span>}
      </span>
    </span>
  );
}
