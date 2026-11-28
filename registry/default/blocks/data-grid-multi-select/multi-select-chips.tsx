"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { ChoiceChip } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { choiceOf, DEFAULT_LABELS, labelOf, maxChipsOf, readValues, type MultiSelectOptions } from "./multi-select-model";
import { countFittingChips, measureChips, observeWidth } from "./multi-select-chip-fit";

/** The chips of a cell; also the trigger of the editor. Chips keep their width: the cell shows the ones that fit whole, then `+N`. */
export function MultiSelectChips({ value, options }: { value: unknown; options?: MultiSelectOptions }) {
  const values = readValues(value);
  const candidates = values.slice(0, maxChipsOf(options));
  const [box, setBox] = useState<HTMLSpanElement | null>(null);
  // the box width, not the column width: a flex column also changes with the grid
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => (box ? observeWidth(box, setWidth) : undefined), [box]);
  const [fontsReady, setFontsReady] = useState(false);
  const moreCount = options?.labels?.moreCount ?? DEFAULT_LABELS.moreCount;
  // a new key renders every candidate again, and the layout effect trims them before the paint; it holds the texts, which set the widths
  const key = JSON.stringify([fontsReady, values.length, candidates.map((entry) => labelOf(entry, options)), moreCount(values.length)]);
  const [fit, setFit] = useState<{ key: string; count: number; width: number } | null>(null);
  // the first width report matches the measured box, so a mounting cell measures once
  const measuring = fit?.key !== key || (width !== null && width !== fit.width);
  const shown = measuring ? candidates : candidates.slice(0, fit.count);
  const hidden = values.slice(shown.length);
  const hiddenLabels = hidden.map((entry) => labelOf(entry, options)).join(", ");

  useLayoutEffect(() => {
    if (!measuring || !box) return;
    const measured = measureChips(box);
    setFit({ key, count: measured ? countFittingChips(measured, values.length) : candidates.length, width: box.clientWidth });
    if (width !== null && width !== box.clientWidth) setWidth(box.clientWidth);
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
  // the measuring pass reserves the widest +N the cell can show
  const overflow = measuring ? values.length : hidden.length;
  return (
    // An inline box follows a text alignment class of the cell.
    <span ref={setBox} className="block w-full min-w-0">
      <span className="inline-flex max-w-full min-w-0 items-center gap-1 overflow-hidden align-middle">
        {shown.map((entry, i) => {
          const choice = choiceOf(entry, options);
          return <ChoiceChip key={i} label={choice?.label ?? entry} color={choice?.color} className={shown.length > 1 ? "shrink-0" : undefined} />;
        })}
        {overflow > 0 && (
          <span aria-hidden data-slot="chip-overflow" title={hiddenLabels || undefined} className={cn("shrink-0 text-xs text-muted-foreground", measuring && "invisible")}>
            {moreCount(overflow)}
          </span>
        )}
        {hidden.length > 0 && <span className="sr-only">{hiddenLabels}</span>}
      </span>
    </span>
  );
}
