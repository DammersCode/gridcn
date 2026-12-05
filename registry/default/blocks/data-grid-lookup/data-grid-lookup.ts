import type { LookupOptions, LookupValue } from "./lookup-model";

// Relative on purpose: the shadcn CLI rewrites import paths, never augmentation module names.
declare module "../data-grid/types" {
  interface GridCellTypes {
    // `never` row: any `LookupOptions<Row>` is assignable, and an untyped inline `fetchOptions` reads no row
    lookup: { value: LookupValue; options: LookupOptions<never> };
  }
}

/** Public entry point — the only module consumers/docs should import from. */
export { lookupCellType } from "./lookup-cell-type";
export type { LookupFetchRequest, LookupLabels, LookupOption, LookupOptions, LookupResolveRequest, LookupValue } from "./lookup-model";
