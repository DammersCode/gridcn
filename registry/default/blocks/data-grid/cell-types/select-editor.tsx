// The shadcn CLI rewrites aliases in static import declarations only, so the lazy chunk imports through this file.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isComposingKey } from "../interaction/is-composing-key";
import { useCommitGuard } from "../interaction/use-commit-guard";
import { columnLabelText } from "../columns/column-format-helpers";
import type { CellEditorProps, GridCellTypes } from "../types";
import type { resolveSelectChoices } from "./select";

const OPEN_KEYS: ReadonlySet<string> = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

/** Opens on mount; picking an option commits immediately (no separate confirm step). */
export default function SelectEditor({ value, choices, onChange, commit, cancel, column, pending, rejectionCount }: CellEditorProps<unknown, string | null, GridCellTypes["select"]["options"]> & { choices: ReturnType<typeof resolveSelectChoices> }) {
  const [open, setOpen] = useState(true);
  const committed = useCommitGuard();
  const cancelled = useCommitGuard();
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Re-arm on each rejection, not on pending->false (that also fires on the cancel right before unmount); see CellEditorProps.rejectionCount.
  const lastRejectionCount = useRef(rejectionCount ?? 0);
  useEffect(() => {
    if ((rejectionCount ?? 0) !== lastRejectionCount.current) committed.reset();
    lastRejectionCount.current = rejectionCount ?? 0;
  }, [rejectionCount, committed]);

  // A pick closes the list and the grid focuses the cell, so while the edit waits on a validation or holds a rejected pick, this editor reads the cell's keys.
  useEffect(() => {
    const cell = open ? null : triggerRef.current?.closest<HTMLElement>('[role="gridcell"]');
    if (!cell) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingKey(event)) return;
      if (event.key === "Escape") {
        if (!(pending ? cancelled : committed).tryCommit()) return;
        // the grid must not read a plain Escape as its cancel of the selection; a chord stays for an editing-scoped command
        if (!event.ctrlKey && !event.metaKey && !event.altKey) event.stopPropagation();
        cancel();
      } else if (!pending && OPEN_KEYS.has(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // the key goes on to the grid, which runs an editing-scoped command bound to it
        event.preventDefault();
        setOpen(true);
      }
    };
    cell.addEventListener("keydown", onKeyDown);
    return () => cell.removeEventListener("keydown", onKeyDown);
  }, [open, pending, cancel, cancelled, committed]);

  return (
    <Select
      value={value ?? ""}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // picking an option also closes the select, firing this with `next: false` after commit already ran
        if (!next && committed.tryCommit()) cancel();
      }}
      onValueChange={(next) => {
        if (!committed.tryCommit()) return;
        onChange(next === "" || next == null ? null : next);
        commit({ dx: 0, dy: 0 });
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        aria-label={columnLabelText(column)}
        className="size-full justify-start rounded-[inherit] border-none p-0 text-sm shadow-none outline-none focus-visible:ring-0 [&_svg]:hidden">
        <SelectValue placeholder="" />
      </SelectTrigger>
      <SelectContent data-grid-cell-editor="" role="dialog" aria-label={columnLabelText(column)}>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.color && <span aria-hidden className="size-2 shrink-0 self-center rounded-full bg-(--choice-color)" style={{ "--choice-color": choice.color } as CSSProperties} />}
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
