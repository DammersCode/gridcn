"use client";

import { ChoiceChip } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { choiceOf, DEFAULT_LABELS, labelOf, maxChipsOf, readValues, type MultiSelectOptions } from "./multi-select-model";

/** The chips of a cell; also the trigger of the editor. */
export function MultiSelectChips({ value, options }: { value: unknown; options?: MultiSelectOptions }) {
  const values = readValues(value);
  if (values.length === 0) return null;
  const shown = values.slice(0, maxChipsOf(options));
  const hidden = values.slice(shown.length);
  const hiddenLabels = hidden.map((entry) => labelOf(entry, options)).join(", ");
  return (
    // An inline box follows a text alignment class of the cell.
    <span className="block w-full min-w-0">
      <span className="inline-flex max-w-full min-w-0 items-center gap-1 overflow-hidden align-middle">
        {shown.map((entry, i) => {
          const choice = choiceOf(entry, options);
          return <ChoiceChip key={i} label={choice?.label ?? entry} color={choice?.color} />;
        })}
        {hidden.length > 0 && (
          <>
            <span aria-hidden title={hiddenLabels} className="shrink-0 text-xs text-muted-foreground">
              {(options?.labels?.moreCount ?? DEFAULT_LABELS.moreCount)(hidden.length)}
            </span>
            <span className="sr-only">{hiddenLabels}</span>
          </>
        )}
      </span>
    </span>
  );
}
