import { DataGridDetailRow } from "./rows/detail-row";
import { keepDetails } from "./rows/kept-details";
import { DataGridDetailToggle } from "./rows/detail-toggle";
import type { DataGridDetailFeature, DetailFeature } from "./store/feature-slots";
import { createDetailRows, requestDetailFocus } from "./store/detail-state";
import { DataGridDetailShadowMask } from "./virtualization/use-detail-shadow-mask";

/** Detail rows for a grid with `renderDetail`: pass it as `detail={detailRows}`. A grid that does not import it bundles none of the detail code. */
export const detailRows = { createDetailRows, requestDetailFocus, Row: DataGridDetailRow, keepDetails, Toggle: DataGridDetailToggle, ShadowMask: DataGridDetailShadowMask } satisfies DetailFeature as unknown as DataGridDetailFeature;
