import { clampColumnWidth } from "../columns/resolve-column-width";
import { withoutGeneratedWidths } from "./pivot-view";
import type { StoreKit } from "./store-kit";
import type { DataGridInternalActions } from "./types";

type Registrations = Pick<DataGridInternalActions, "_registerScrollToCell" | "_registerFocus" | "_registerRunShortcut" | "_registerFocusSearch" | "_registerMeasureFonts" | "_setPivotWidths">;

/** The seams the mounted grid registers its DOM handlers through, and the pivot widths it measured. */
export function createRegistrations({ set, get }: StoreKit): Registrations {
  return {
    _registerScrollToCell: (impl) => set({ scrollToCellImpl: impl }),
    _registerFocus: (impl) => set({ focusImpl: impl }),
    _registerRunShortcut: (impl) => set({ runShortcutImpl: impl }),
    _registerFocusSearch(impl) {
      set({ focusSearchImpl: impl });
      return () => {
        if (get().focusSearchImpl === impl) set({ focusSearchImpl: null });
      };
    },
    _registerMeasureFonts: (impl) => set({ measureFonts: impl }),
    _setPivotWidths(widths, { resetOthers = false } = {}) {
      const s = get();
      const next: Record<string, number> = { ...(resetOthers ? withoutGeneratedWidths(s.columnWidths, s.columns) : s.columnWidths) };
      const pending = new Map<string, number>();
      for (const [id, width] of Object.entries(widths)) {
        const column = s.pivot?.columns.find((c) => c.id === id);
        if (column) next[id] = clampColumnWidth(column, width);
        else pending.set(id, width);
      }
      const changed = Object.keys(next).length !== Object.keys(s.columnWidths).length || Object.keys(next).some((id) => next[id] !== s.columnWidths[id]);
      if (changed) set({ columnWidths: next });
      return pending;
    },
  };
}
