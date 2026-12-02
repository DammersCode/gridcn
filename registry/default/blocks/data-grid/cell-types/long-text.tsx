import { toSafeText } from "./safe-text";
import { DEFAULT_LABELS } from "../labels";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { CellEditorProps, CellRenderProps, CellType, GridCellTypes } from "../types";
import { CellSpan } from "./cell-span";
import { TEXT_FILTER_OPERATORS } from "./capabilities";
import { useCommitGuard } from "../interaction/use-commit-guard";
import { focusIsFree } from "../interaction/focus-is-free";
import { useCellTextInsets } from "../interaction/use-cell-editor";
import { isComposingKey } from "../interaction/is-composing-key";
import { columnLabelText } from "../columns/column-format-helpers";
import { displayText } from "./display-text";
import { sortCollator } from "../sort-filter/sort-collator";

/** Rendered text is capped so one huge stored value cannot stall layout. */
const LONG_TEXT_DISPLAY_LIMIT = 500;

/** The type's default `validate` bound, and the editor textarea's `maxLength` when a column sets no `maxLength` of its own. */
export const LONG_TEXT_DEFAULT_MAX_LENGTH = 100_000;

function LongTextCell({ value, options }: CellRenderProps<unknown, string, GridCellTypes["longText"]["options"]>) {
  return <CellSpan text={displayText(longTextCellType, value, options)} />;
}

/** Most px the editor pads above its first line: a tall row centers the one-line trigger far below the top, where multi-line content starts. */
const MAX_EDITOR_PAD_TOP = 8;

/** Popover + textarea (the date editor's pattern): the cell stays one line, the editor takes a real multi-line surface. Outside press commits the draft; Escape cancels. */
function LongTextEditor({
  value,
  options,
  onChange,
  commit,
  cancel,
  column,
  pending,
  rejectionCount,
  initialText,
}: CellEditorProps<unknown, string, GridCellTypes["longText"]["options"]>) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { triggerRef, measure } = useCellTextInsets();
  const [text, setText] = useState(() => initialText ?? longTextCellType.toText(value));
  const touched = useRef(initialText !== undefined);
  const setDraft = (draft: string) => {
    touched.current = true;
    setText(draft);
  };
  const [open, setOpen] = useState(true);
  const committed = useCommitGuard();

  // Re-arm on each rejection, not on pending->false (that also fires on the cancel right before unmount); see CellEditorProps.rejectionCount.
  const lastRejectionCount = useRef(rejectionCount ?? 0);
  // Whether a reopened popup takes the focus, fixed when the rejection lands and kept until it closes.
  const reopenFocus = useRef<boolean | null>(null);
  const refocusFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(refocusFrame.current), []);
  useEffect(() => {
    if ((rejectionCount ?? 0) !== lastRejectionCount.current) {
      committed.reset();
      // a click outside closed the popup during the validation; the rejected edit stays, so its popup shows again
      if (!open) {
        reopenFocus.current = focusIsFree(triggerRef.current);
        setOpen(true);
        // a sync rejection lands before the popup unmounts, so its ref does not run again
        if (reopenFocus.current) {
          textareaRef.current?.focus({ preventScroll: true });
          // WebKit finishes the focus move of the outside press after this call and lands on the grid.
          refocusFrame.current = requestAnimationFrame(() => {
            if (reopenFocus.current && focusIsFree(triggerRef.current)) textareaRef.current?.focus({ preventScroll: true });
          });
        }
      }
    }
    lastRejectionCount.current = rejectionCount ?? 0;
  }, [rejectionCount, committed, open, triggerRef]);

  // The portal commits its content one render after mount; a mount effect would read a null ref.
  const setTextareaRef = useCallback((el: HTMLTextAreaElement | null) => {
    textareaRef.current = el;
    if (!el) return;
    // first line sits on the display text, so opening the editor moves nothing
    const { start, top } = measure();
    el.style.padding = `${Math.min(top, MAX_EDITOR_PAD_TOP)}px ${start}px`;
    if (reopenFocus.current === false) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [measure]);

  const commitDraft = (movement: { dx: number; dy: number }) => {
    if (!committed.tryCommit()) return;
    if (touched.current) onChange(longTextCellType.fromText(text));
    commit(movement);
  };

  const insertLineBreak = () => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    setDraft(text.slice(0, start) + "\n" + text.slice(end));
    // restore the caret after React re-renders the controlled value
    requestAnimationFrame(() => el?.setSelectionRange(start + 1, start + 1));
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key" && isComposingKey(details.event)) {
          details.cancel();
          return;
        }
        setOpen(next);
        if (!next) {
          reopenFocus.current = null;
          // Escape cancels the edit; any other close (outside press) commits the draft.
          // commitDraft owns the one-shot guard; cancel is idempotent.
          if (details.reason === "escape-key") cancel();
          else commitDraft({ dx: 0, dy: 0 });
        }
      }}
    >
      <PopoverTrigger nativeButton={false} render={<span ref={triggerRef} className="block w-full min-w-0 truncate" />}>
        {displayText(longTextCellType, value, options)}
      </PopoverTrigger>
      <PopoverContent
        aria-label={columnLabelText(column)}
        data-grid-cell-editor=""
        // Base UI's open-focus wins the rAF race and resets the caret; the mount effect owns focus.
        initialFocus={false}
        align="start"
        alignOffset={() => -measure().start}
        sideOffset={() => -measure().textBottomToCellTop}
        className="w-100 max-w-[calc(100vw-1rem)] p-0 data-open:animate-none data-closed:animate-none"
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key === "Escape" && !isComposingKey(e) && committed.tryCommit()) cancel();
        }}
      >
        <textarea
          ref={setTextareaRef}
          value={text}
          // readOnly, not disabled: a disabled textarea swallows Escape while an async validation is pending.
          readOnly={pending}
          dir="auto"
          aria-multiline
          aria-label={columnLabelText(column)}
          maxLength={options?.maxLength ?? LONG_TEXT_DEFAULT_MAX_LENGTH}
          placeholder={options?.placeholder}
          onChange={(e) => setDraft(e.target.value)}
          // React fires no onChange when typed text replaces equal text, but the user still typed it
          onInput={() => (touched.current = true)}
          onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
            if (isComposingKey(e)) return;
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (e.shiftKey || e.altKey) insertLineBreak();
            else commitDraft({ dx: 0, dy: 1 });
          }}
          className="block max-h-75 min-h-37.5 w-full resize-none overflow-y-auto border-none bg-transparent text-[length:inherit] shadow-none outline-none"
        />
      </PopoverContent>
    </Popover>
  );
}

/** `longText`: multi-line value stored verbatim; the cell renders the first 500 characters with line breaks as spaces, the editor is a popover textarea. The type's `validate` bounds every write at the column `maxLength`, or {@link LONG_TEXT_DEFAULT_MAX_LENGTH}, before the column's own `validate` runs. */
export const longTextCellType: CellType<unknown, string, GridCellTypes["longText"]["options"]> = {
  Cell: LongTextCell,
  Editor: LongTextEditor,
  filter: { operators: TEXT_FILTER_OPERATORS, valueInput: "text" },
  toText: (value) => toSafeText(value),
  toDisplayText: (value) => toSafeText(value).slice(0, LONG_TEXT_DISPLAY_LIMIT).replace(/\r\n|\r|\n/g, " "),
  fromText: (text) => text,
  clearValue: () => "",
  isEmpty: (value) => value == null || value === "",
  compare: (a, b) => sortCollator().compare(toSafeText(a), toSafeText(b)),
  validate: (value, _row, options, labels) => {
    const max = options?.maxLength ?? LONG_TEXT_DEFAULT_MAX_LENGTH;
    return toSafeText(value).length > max ? (labels ?? DEFAULT_LABELS).grid.longTextTooLong(max) : null;
  },
};
