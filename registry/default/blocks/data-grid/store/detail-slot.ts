import type { ComponentType } from "react";
import type { DataGridDetailRowProps } from "../rows/detail-row";
import type { DataGridDetailToggleProps } from "../rows/detail-toggle";
import type { DataGridDetailShadowMaskProps } from "../virtualization/use-detail-shadow-mask";
import type { createDetailRows, requestDetailFocus } from "./detail-rows";

/** The value of the `detail` prop: `detailRows` from `detail-rows.ts`. */
export type DataGridDetailFeature = {
  createDetailRows: typeof createDetailRows;
  requestDetailFocus: typeof requestDetailFocus;
  Row: ComponentType<DataGridDetailRowProps>;
  Toggle: ComponentType<DataGridDetailToggleProps>;
  ShadowMask: ComponentType<DataGridDetailShadowMaskProps>;
};
