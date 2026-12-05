"use client";

import { Suspense, type ReactNode } from "react";
import { useDataGridUrlState, type UseDataGridUrlStateOptions } from "./use-data-grid-url-state";

/** Public entry point — the only module consumers/docs should import from. */
export {
  useDataGridUrlState,
  type UseDataGridUrlStateOptions,
  type UseDataGridUrlStateResult,
  type UrlSpecPart,
} from "./use-data-grid-url-state";
export type { UrlLayoutPart } from "./layout-param";
export {
  useDataGridUrlPagination,
  type UseDataGridUrlPaginationOptions,
  type UseDataGridUrlPaginationResult,
} from "./use-data-grid-url-pagination";

/** Props for {@link DataGridUrlState}. */
export type DataGridUrlStateProps = UseDataGridUrlStateOptions;

/**
 * Renders nothing; syncs the grid's sort and group state with the URL, and with `spec`, its filter and search state (see
 * {@link useDataGridUrlState}). Mount it once inside `<DataGridProvider>`, alongside
 * `<DataGridRoot>`/`<DataGridToolbar>`. Requires a nuqs adapter (`NuqsAdapter` from
 * `nuqs/adapters/react`, or your framework's) somewhere above it in the tree. It reads the URL
 * under its own `<Suspense>` boundary, so a statically prerendered page needs none for it.
 *
 * @example
 * <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
 *   <DataGridUrlState prefix="orders" spec={["sort", "filter", "search"]} />
 *   <DataGridToolbar><DataGridSearch /></DataGridToolbar>
 *   <DataGridRoot>...</DataGridRoot>
 * </DataGridProvider>
 */
export function DataGridUrlState(props: DataGridUrlStateProps): ReactNode {
  return (
    <Suspense fallback={null}>
      <UrlStateSync {...props} />
    </Suspense>
  );
}

function UrlStateSync(props: DataGridUrlStateProps): ReactNode {
  useDataGridUrlState(props);
  return null;
}
