import { useShallow } from "zustand/react/shallow";
import { visibleColumnIndex } from "../columns/visible-column-index";
import { useDataGridInternalActions } from "../store";
import { encodeIdText } from "../store/group-state";
import { useDataGridStore } from "../store/provider";
import { rowAtViewRow } from "../store/view-rows";

/** What the detail toggle cell of one view row shows. */
export type DetailCellMeta = {
  /** The visible column index of the toggle column. */
  col: number;
  /** False for a row whose `hasDetail` is false and for an unloaded row: a spacer takes the place of the toggle. */
  has: boolean;
  open: boolean;
};

/** The detail cell meta of a view row; one subscription per row that re-renders only when this row's meta changes. */
export function useDataGridDetailCellMeta(viewRow: number): DetailCellMeta {
  const { _hasDetail } = useDataGridInternalActions();
  return useDataGridStore(
    useShallow((s) => ({
      col: visibleColumnIndex(s.visibleColumns, s.detailToggleColumn),
      has: _hasDetail(rowAtViewRow(s, viewRow)),
      open: s.rowGeometry.detailOf(viewRow) > 0,
    })),
  );
}

/** The id of the detail cell of `rowId`, which its toggle controls. */
export const detailCellId = (instanceId: string, rowId: string): string => `${instanceId}-detail-${encodeIdText(rowId)}`;
