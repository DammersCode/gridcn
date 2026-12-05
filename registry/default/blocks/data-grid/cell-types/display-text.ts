import type { CellType } from "../types";
import { toSafeText } from "./safe-text";
import { reportCallbackErrorOnce } from "../store/write-ack";

/** Reports a throw of a cell type's text function once per function; the caller shows the raw value instead. */
export const reportTextThrow = (format: object, error: unknown): void =>
  reportCallbackErrorOnce(format, "toText", "a cell type's toText threw, so the raw value is shown:", error);

/** Generic display-text resolution: any {@link CellType} can define `toDisplayText` for a formatted read view; falls back to `toText`. Clipboard and CSV/XLSX export call `toText`; print and `buildExportRows({ text: "display" })` read this. */
export function displayText<TValue, TOptions>(
  cellType: Pick<CellType<unknown, TValue, TOptions>, "toText" | "toDisplayText">,
  value: TValue,
  options?: TOptions,
): string {
  return (cellType.toDisplayText ?? cellType.toText)(value, options);
}

/** The cell type's `toText` for clipboard and export; a throwing `toText` falls back to the value's safe text. */
export function exportText<TValue, TOptions>(
  cellType: Pick<CellType<unknown, TValue, TOptions>, "toText">,
  value: TValue,
  options?: TOptions,
): string {
  try {
    return toSafeText(cellType.toText(value, options));
  } catch (error) {
    reportTextThrow(cellType.toText, error);
    return toSafeText(value);
  }
}
