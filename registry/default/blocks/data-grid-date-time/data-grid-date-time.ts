import type { DateTimeOptions } from "./date-time-model";

// Relative on purpose: the shadcn CLI rewrites import paths, never augmentation module names.
declare module "../data-grid/types" {
  interface GridCellTypes {
    dateTime: { value: string | Date | null; options: DateTimeOptions };
  }
}

/** Public entry point — the only module consumers/docs should import from. */
export { dateTimeCellType } from "./date-time-cell-type";
export type { DateTimeLabels, DateTimeOptions } from "./date-time-model";
