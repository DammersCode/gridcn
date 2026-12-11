/** Public entry point for the data-grid-io add-on — the only module consumers import from. */

export { exportGrid, exportRows, buildExportRows, rowsToCsv, type RowsToCsvOptions, type ExportGridOptions, type ExportShapeOptions, type ExportOutput, type ExportCellValue, type ExportCellContext, type FormatExportCell, type ExportRowsOptions, type BuildExportRowsOptions, type ExportSource, type ExportSourceContext, type ExportProgress, type ExportResult, type ExportScope, type XlsxWriterMode } from "./export-grid";
export type { ExportCell } from "./export-source";
export { useDataGridExport, type UseDataGridExportResult } from "./use-data-grid-export";

export { printGrid, type PrintGridOptions, type PrintGridResult, type PrintPaperSize } from "./print-grid";
export { useDataGridPrint, type UseDataGridPrintResult } from "./use-data-grid-print";
export { DataGridPrintButton, type DataGridPrintButtonProps } from "./print-button";

export { parseImportFile, DEFAULT_IMPORT_LIMITS, IMPORT_CSV_ENCODINGS, type ParsedImportFile, type ParseImportFileOptions, type ImportLimits, type ResolvedImportLimits, type CsvDelimiter, type ImportCsvEncoding, type ImportValueMode } from "./parse-import-file";
export { matchImportColumns, applyImportOptions, type ImportDefaults } from "./match-import-column";
export { buildImportedRows, IMPORT_CANCELLED_MESSAGE, type ImportColumnMapping, type BuildImportedRowsOptions, type BuildImportedRowsResult, type ImportRejectedCell, type ProcessCellFromText } from "./build-imported-rows";
export {
  useDataGridImportPreview,
  type ImportFileState,
  type ImportTargetColumn,
  type ImportErrorKey,
  type UseDataGridImportPreviewOptions,
  type ImportMappingMode,
  type BuildImportOptions,
  type ParseFile,
  type ProcessImportRows,
  type UseDataGridImportPreviewResult,
  type ImportBuildResult,
} from "./use-data-grid-import";
export { DataGridImportDialog, type DataGridImportDialogProps, type ImportContext } from "./import-dialog";
export type { ImportNewColumn, ImportNewColumnType } from "./import-new-columns";
export type { CheckImport, ImportCheck, ImportCheckAnswer, ImportCheckContext, ImportCheckRefusal, ImportCheckSummary } from "./import-check";

export { DataGridExportButton, type DataGridExportButtonProps, type ExportErrorEvent, type ExportFormat } from "./export-button";
export { DataGridImportButton, type DataGridImportButtonProps } from "./import-button";
