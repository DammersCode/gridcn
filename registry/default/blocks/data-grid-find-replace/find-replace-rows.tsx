"use client";

import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, Replace, ReplaceAll, WholeWord, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import type { UseDebouncedInputResult } from "@/registry/default/hooks/use-debounce";
import type { DataGridLabels } from "@/registry/default/blocks/data-grid/data-grid";
import type { Status } from "./apply-replace";
import type { PanelStore } from "./find-replace-panel";
import { MAX_SPEC_SEARCH_LENGTH } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { MAX_REPLACE_INPUT_LENGTH } from "./plan-replace";

type Labels = DataGridLabels;
type OptionKey = "matchCase" | "wholeCell";

function OptionToggle({ on, label, icon, onClick }: { on: boolean; label: string; icon: ReactNode; onClick: () => void }): ReactNode {
  return (
    <Button
      type="button"
      variant={on ? "default" : "ghost"}
      size="icon"
      title={label}
      aria-label={label}
      aria-pressed={on}
      data-state={on ? "on" : "off"}
      onClick={onClick}
      className={cn("shrink-0", on ? "forced-colors:border-2 forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]" : "text-muted-foreground")}
    >
      {icon}
    </Button>
  );
}

export type FindRowProps = {
  labels: Labels;
  readOnly: boolean;
  showReplace: boolean;
  replaceRowId: string;
  panelStore: PanelStore;
  findRef: RefObject<HTMLInputElement | null>;
  inputProps: UseDebouncedInputResult["inputProps"];
  onFindChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onFindKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  describedBy: string | undefined;
  searchOptions: Record<OptionKey, boolean>;
  toggle: (key: OptionKey) => void;
  canStep: boolean;
  stepBy: (direction: 1 | -1) => void;
  closePanel: () => void;
};

export function FindRow({ labels, readOnly, showReplace, replaceRowId, panelStore, findRef, inputProps, onFindChange, onFindKeyDown, describedBy, searchOptions, toggle, canStep, stepBy, closePanel }: FindRowProps): ReactNode {
  return (
    <div className="flex items-center gap-1">
      {!readOnly && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-8 shrink-0"
          aria-label={labels.findReplace.toggleReplace}
          aria-expanded={showReplace}
          aria-controls={replaceRowId}
          onClick={() => panelStore.setMode(showReplace ? "find" : "replace")}
        >
          <ChevronRight className={showReplace ? "rotate-90" : "rtl:rotate-180"} />
        </Button>
      )}
      <div data-find-field="" className="flex h-9 min-w-0 flex-1 items-center rounded-md border border-input bg-transparent pe-0.5 focus-within:ring-2 focus-within:ring-ring/50 forced-colors:focus-within:outline-2 forced-colors:focus-within:outline-[Highlight]">
        <Input
          ref={findRef}
          maxLength={MAX_SPEC_SEARCH_LENGTH}
          {...inputProps}
          onChange={onFindChange}
          onKeyDown={onFindKeyDown}
          aria-label={labels.findReplace.findLabel}
          aria-describedby={describedBy}
          placeholder={labels.findReplace.findLabel}
          className="h-8 min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0"
        />
        <OptionToggle on={searchOptions.matchCase} label={labels.findReplace.matchCase} icon={<CaseSensitive />} onClick={() => toggle("matchCase")} />
        <OptionToggle on={searchOptions.wholeCell} label={labels.findReplace.wholeCell} icon={<WholeWord />} onClick={() => toggle("wholeCell")} />
      </div>
      <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0" aria-label={labels.findReplace.previous} title={labels.findReplace.previousTitle} disabled={!canStep} onClick={() => stepBy(-1)}>
        <ChevronUp />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0" aria-label={labels.findReplace.next} title={labels.findReplace.nextTitle} disabled={!canStep} onClick={() => stepBy(1)}>
        <ChevronDown />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0" aria-label={labels.findReplace.close} title={labels.findReplace.close} onClick={closePanel}>
        <X />
      </Button>
    </div>
  );
}

export type ReplaceRowProps = {
  labels: Labels;
  readOnly: boolean;
  replaceRowId: string;
  replacement: string;
  onReplacementChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onReplaceKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  disabled: boolean;
  resultScope: boolean;
  replaceOne: () => void;
  replaceAll: () => void;
};

export function ReplaceRow({ labels, readOnly, replaceRowId, replacement, onReplacementChange, onReplaceKeyDown, disabled, resultScope, replaceOne, replaceAll }: ReplaceRowProps): ReactNode {
  return (
    <div id={replaceRowId} className="flex items-center gap-1">
      {!readOnly && <span aria-hidden="true" className="size-8 shrink-0" />}
      <InputGroup className="h-9 min-w-0 flex-1 has-disabled:bg-transparent has-disabled:opacity-100 dark:has-disabled:bg-input/30 forced-colors:focus-within:outline-solid forced-colors:focus-within:outline-2 forced-colors:focus-within:outline-[Highlight]">
        <InputGroupInput value={replacement} maxLength={MAX_REPLACE_INPUT_LENGTH} onChange={onReplacementChange} onKeyDown={onReplaceKeyDown} aria-label={labels.findReplace.replaceLabel} placeholder={labels.findReplace.replaceLabel} disabled={readOnly} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" className="size-8" aria-label={labels.findReplace.replace} title={labels.findReplace.replace} disabled={disabled} onClick={replaceOne}>
            <Replace />
          </InputGroupButton>
          <InputGroupButton size="icon-xs" className="size-8" aria-label={labels.findReplace.replaceAll} aria-description={resultScope ? labels.findReplace.replaceLoadedRows : undefined} title={resultScope ? labels.findReplace.replaceLoadedRows : labels.findReplace.replaceAll} disabled={disabled} onClick={replaceAll}>
            <ReplaceAll />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

export type StatusView = { labels: Labels; status: Status; find: string; searchedText: string; resultScope: boolean; totalRowCount: number | null | undefined; hasMatches: boolean; cursor: number; matchCount: number; capped: boolean };

/** The text of the panel's live status line. */
export function statusTextOf({ labels, status, find, searchedText, resultScope, totalRowCount, hasMatches, cursor, matchCount, capped }: StatusView): string {
  if (status?.kind === "validating") return labels.findReplace.validating;
  if (status?.kind === "cancelled") return labels.findReplace.replaceCancelled;
  if (status?.kind === "replaced") {
    const replacedText = labels.findReplace.replaced(status.replaced, status.skipped);
    if (status.more) return labels.findReplace.replacedAndMore(replacedText, labels.findReplace.moreRemain);
    return status.closedParents ? labels.findReplace.replacedAndMore(replacedText, labels.findReplace.closedParentMatches) : replacedText;
  }
  if (find.trim() === "") return labels.findReplace.typeToSearch;
  if (searchedText !== find) return "";
  if (resultScope && typeof totalRowCount === "number") return totalRowCount > 0 ? labels.findReplace.resultRows(totalRowCount) : labels.findReplace.noMatches;
  return hasMatches ? labels.findReplace.position(cursor + 1, matchCount, capped) : labels.findReplace.noMatches;
}
