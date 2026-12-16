type StoredValue = { text: string; value: number | Date };

type CellOrigin = string | StoredValue | undefined;

// Only rows the parser built carry an origin, checked against the cell text: a rebuilt row or an edited cell has none and never reads the column's locale.
const rowOrigins = new WeakMap<readonly string[], CellOrigin[]>();

function originsOf(row: readonly string[]): CellOrigin[] {
  let origins = rowOrigins.get(row);
  if (!origins) rowOrigins.set(row, (origins = []));
  return origins;
}

/** Marks every cell of a parsed CSV row as the file's own text. */
export function markFileTextRow(row: readonly string[]): void {
  rowOrigins.set(row, row.slice());
}

/** Marks one cell of a parsed workbook row as the file's own text: a string cell. */
export function markFileTextCell(row: readonly string[], column: number, text: string): void {
  originsOf(row)[column] = text;
}

/** Records the stored number or date behind the formatted text of a workbook cell. */
export function markStoredValue(row: readonly string[], column: number, text: string, value: number | Date): void {
  originsOf(row)[column] = { text, value };
}

/** Where an import cell's text came from: the file's own text, the stored number or date behind formatted text, or `undefined` when unknown. */
export function cellOriginOf(row: readonly string[], column: number, text: string): "file-text" | number | Date | undefined {
  const origin = rowOrigins.get(row)?.[column];
  if (typeof origin === "string") return origin === text ? "file-text" : undefined;
  return origin?.text === text ? origin.value : undefined;
}
