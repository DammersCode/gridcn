import { DataGridTreeLead } from "./rows/tree-lead";
import { sealFeature } from "./store/feature-slots";
import { treeOps } from "./store/tree-ops";

/** Tree data for a grid with `getParentId`: pass it as `tree={treeData}`. A grid that does not import it bundles none of the tree code. */
export const treeData = sealFeature({ ...treeOps, Lead: DataGridTreeLead });
