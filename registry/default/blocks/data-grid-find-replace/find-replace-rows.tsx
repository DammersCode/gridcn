"use client";

import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, Replace, ReplaceAll, WholeWord, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import type { UseDebouncedInputResult } from "@/registry/default/hooks/use-debounce";
import type { DataGridFindReplaceLabels } from "@/registry/default/blocks/data-grid/data-grid";
import type { Status } from "./apply-replace";
import type { PanelStore } from "./find-replace-panel";
import { MAX_REPLACE_INPUT_LENGTH } from "./plan-replace";

type Labels = DataGridFindReplaceLabels;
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
          {...inputProps}
          onChange={onFindChange}
          onKeyDown={onFindKeyDown}
          aria-label={labels.findLabel}
          aria-describedby={describedBy}
          placeholder={labels.findLabel}
          className="h-8 min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0"
        />
        <OptionToggle on={searchOptions.matchCase} label={labels.matchCase} icon={<CaseSensitive />} onClick={() => toggle("matchCase")} />
        <OptionToggle on={searchOptions.wholeCell} label={labels.wholeCell} icon={<WholeWord />} onClick={() => toggle("wholeCell")} />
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
      <InputGroup className="h-9 min-w-0 flex-1">
        <InputGroupInput value={replacement} maxLength={MAX_REPLACE_INPUT_LENGTH} onChange={onReplacementChange} onKeyDown={onReplaceKeyDown} aria-label={labels.replaceLabel} placeholder={labels.replaceLabel} disabled={readOnly} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" className="size-8" aria-label={labels.replace} title={labels.replace} disabled={disabled} onClick={replaceOne}>
            <Replace />
          </InputGroupButton>
          <InputGroupButton size="icon-xs" className="size-8" aria-label={labels.replaceAll} aria-description={resultScope ? labels.replaceLoadedRows : undefined} title={resultScope ? labels.replaceLoadedRows : labels.replaceAll} disabled={disabled} onClick={replaceAll}>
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
  return hasMatches ? labels.position(cursor + 1, matchCount, capped) : labels.noMatches;
}
