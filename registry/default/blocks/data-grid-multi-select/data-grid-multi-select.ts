import type { MultiSelectOptions, MultiSelectValue } from "./multi-select-model";

// Relative on purpose: the shadcn CLI rewrites import paths, never augmentation module names.
declare module "../data-grid/types" {
  interface GridCellTypes {
    multiSelect: { value: MultiSelectValue; options: MultiSelectOptions };
  }
}

/** Public entry point — the only module consumers/docs should import from. */
export { multiSelectCellType } from "./multi-select-cell-type";
export type { MultiSelectChoice, MultiSelectCreateContext, MultiSelectLabels, MultiSelectOptions, MultiSelectValue } from "./multi-select-model";
