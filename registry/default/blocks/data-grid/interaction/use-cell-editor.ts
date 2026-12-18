import { use, useCallback, useRef, useState, type ChangeEvent, type KeyboardEvent, type RefObject } from "react";
import { useDirection } from "@base-ui/react/direction-provider";
import type { CellEditorProps } from "../types";
import { useCommitGuard } from "./use-commit-guard";
import { useSeedFocus } from "./use-seed-focus";
import { columnLabelText } from "../columns/column-format-helpers";
import { isComposingKey } from "./is-composing-key";
import { EditingCellTypeContext } from "./editing-cell-type";
import { DataGridStoreContext } from "../store/store-context";
import { getInternalActions } from "../store/internal-actions";
import { UnparseableTextError } from "../cell-types/safe-from-text";
import type { GridDirection } from "../virtualization/direction";

/** Class set that makes a text input look like the cell text it replaces: no box, no tint, inherited font size. Other classes merge on top. */
export const CELL_INPUT_CLASS =
  "h-full w-full min-w-0 rounded-[inherit] border-0 bg-transparent p-0 text-[length:inherit] shadow-none outline-none focus-visible:border-0 focus-visible:ring-0 md:text-[length:inherit] dark:bg-transparent";

/** Distances from the cell box to its display text, in px; `start` follows the writing direction. */
export type CellTextInsets = { start: number; top: number; textBottomToCellTop: number; textBottomToCellBottom: number };

/** Measures the display text (the popover trigger) against its cell, so a popover editor can open over the cell with its text on the display text. Pass `align` and `dir` to the popover content: they keep it at the cell's inline start in a grid whose direction differs from the page's. */
export function useCellTextInsets(): { triggerRef: RefObject<HTMLElement | null>; measure: () => CellTextInsets; align: "start" | "end"; dir: GridDirection } {
  const triggerRef = useRef<HTMLElement | null>(null);
  const dir = useDirection();
  // Floating UI aligns a body-portaled popup by the page's direction, not the grid's.
  const [pageDir] = useState(() => (typeof document === "undefined" ? dir : getComputedStyle(document.body).direction));
  const align: "start" | "end" = pageDir === dir ? "start" : "end";
  const measure = useCallback((): CellTextInsets => {
    const trigger = triggerRef.current;
    const cell = trigger?.closest<HTMLElement>('[role="gridcell"]');
    if (!trigger || !cell) return { start: 0, top: 0, textBottomToCellTop: 0, textBottomToCellBottom: 0 };
    const text = trigger.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    const rtl = getComputedStyle(cell).direction === "rtl";
    return { start: rtl ? box.right - text.right : text.left - box.left, top: text.top - box.top, textBottomToCellTop: text.bottom - box.top, textBottomToCellBottom: box.bottom - text.bottom };
  }, []);
  return { triggerRef, measure, align, dir };
}

/** Shows a typed draft that the cell type refused like a `validate` rejection: the cell's error, and a bump of `rejectionCount`. A hand-built editor passes `rejectionCount` to `useCommitGuard({ rejectionCount })`, which re-arms when it changes. */
export function useRejectDraft() {
  const store = use(DataGridStoreContext);
  return (error: unknown) => {
    if (!store) return;
    const message = error instanceof UnparseableTextError ? error.explicitMessage : undefined;
    getInternalActions(store)._setEditingError(message ?? store.getState().labels.grid.editorTextRejected);
  };
}

/** Hands the editor's typed text to the grid, which reports it as the `draft` of a `row-gone` cancel. */
export function useNoteEditDraft(): (draft: string) => void {
  const store = use(DataGridStoreContext);
  return (draft) => {
    if (store) getInternalActions(store)._noteEditDraft(draft);
  };
}

/** The text-form codec that adapts a plain text input to a cell type's value pipeline. */
export type CellEditorCodec<TValue> = {
  /** Initial draft text for the committed `value`. */
  toDraft(value: TValue): string;
  /** Parse a draft into the type's value. Throwing keeps the editor open with the draft unchanged and shows `labels.grid.editorTextRejected`, or the message of `rejectText(message)`, as the cell error. Defaults to the column type's `fromText`. */
  toValue?(draft: string): TValue;
};

/**
 * {@link useCellEditor}'s bindings plus a draft setter, for a built-in editor that changes the
 * draft from its own key handling (number stepping).
 */
export function useCellEditorDraft<TValue>(props: CellEditorProps<unknown, TValue>, codec: CellEditorCodec<TValue>) {
  const [text, setText] = useState(() => props.initialText ?? codec.toDraft(props.value));
  const touched = useRef(props.initialText !== undefined);
  const touch = () => {
    touched.current = true;
  };
  const noteDraft = useNoteEditDraft();
  const setDraft = (draft: string) => {
    touch();
    setText(draft);
    noteDraft(draft);
  };
  const ref = useRef<HTMLInputElement>(null);
  useSeedFocus(ref, props.initialText);
  const guard = useCommitGuard({ rejectionCount: props.rejectionCount });

  const cellType = use(EditingCellTypeContext);
  const rejectDraft = useRejectDraft();
  const parseDraft =
    codec.toValue ??
    ((draft: string) => (cellType ? cellType.fromText(draft, props.options) : draft) as TValue); // fromText and the plain draft both stand for the column's TValue

  const commitText = (movement?: { dx: number; dy: number }) => {
    if (!guard.tryCommit()) return;
    if (touched.current) {
      let value: TValue;
      try {
        value = parseDraft(text);
      } catch (error) {
        guard.reset();
        rejectDraft(error);
        return;
      }
      props.onChange(value);
    }
    props.commit(movement);
  };

  const bindings = {
    ref,
    value: text,
    onChange: (e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value),
    // React fires no onChange when typed text replaces equal text, but the user still typed it
    onInput: touch,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      // Enter or Escape during IME composition confirms or cancels the composition, not the edit.
      if (isComposingKey(e)) return;
      if (e.key === "Enter") {
        commitText({ dx: 0, dy: 1 });
      } else if (e.key === "Escape") {
        props.cancel();
      }
    },
    onBlur: () => commitText({ dx: 0, dy: 0 }),
    // readOnly, not disabled: a disabled input swallows Escape and blur while an async validation is pending.
    readOnly: props.pending,
    "aria-label": columnLabelText(props.column),
    "aria-busy": props.pending || undefined,
    // The caret follows the value's script, not the grid's layout direction.
    dir: "auto" as const,
  };
  return { bindings, setDraft };
}

/**
 * Owns the text-input editor boilerplate so a custom type's `Editor` stays one component:
 * draft state seeded from `initialText` (type-to-replace) or `toDraft(value)`, end-caret focus
 * on mount, the one-shot commit guard, a close without a typed or seeded draft that writes nothing
 * (so a value the app wrote during the edit stays), re-arming the guard after a rejected commit (keyed off
 * `rejectionCount`, never off a plain `pending` clear), Enter (commit, move down) / Escape
 * (cancel) / blur (commit in place) handling that skips IME composition, and the column label,
 * pending state (`aria-busy`), and `dir="auto"` attributes. Spread the returned bindings onto
 * your input and pass its ref — see the worked example on the write-cell-type page (/docs/recipes-custom-code/write-cell-type).
 */
export function useCellEditor<TValue>(props: CellEditorProps<unknown, TValue>, codec: CellEditorCodec<TValue>) {
  return useCellEditorDraft(props, codec).bindings;
}
