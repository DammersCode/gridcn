/** Compile-time check: the engine shapes a consumer can reach through public types have a public name. */
import type { CellClassNameReader, DataGridCellProps, DetailCellMeta } from "./data-grid";
import type { CheckDecision, DataGridReadState, PivotView, TreeChecks } from "./data-grid-sdk";

export type ReadStateSlots = [TreeChecks, CheckDecision, PivotView, CellClassNameReader];

export const treeChecksSlot = (s: DataGridReadState): TreeChecks | null => s.treeChecks;
export const pivotSlot = (s: DataGridReadState): PivotView | null => s.pivot;

export const callReader = (reader: NonNullable<DataGridCellProps["getCellClassName"]>, ctx: Parameters<typeof reader>[0], revision: number) => [reader(ctx), reader(ctx, revision)];

export const detailMeta: NonNullable<DataGridCellProps["detail"]> = { col: 0, hasDetail: true, open: false } satisfies DetailCellMeta;
