const PLAIN_DECIMAL = /^-?\d+(?:\.\d+)?$/;

// Formatted xlsx text always has English separators, so a number column must not re-read it in its own locale.
type StoredCell = { text: string; value: number };

const storedNumbers = new WeakMap<readonly string[], Map<number, StoredCell>>();

/** Records the stored number behind the formatted text of an xlsx cell; plain decimal text needs none. */
export function keepStoredNumber(row: readonly string[], column: number, text: string, value: number): void {
  if (PLAIN_DECIMAL.test(text)) return;
  let cells = storedNumbers.get(row);
  if (!cells) storedNumbers.set(row, (cells = new Map<number, StoredCell>()));
  cells.set(column, { text, value });
}

/** The stored number of a formatted numeric xlsx cell whose text in `row` is still `text`. */
export function storedNumberOf(row: readonly string[], column: number, text: string): number | undefined {
  const cell = storedNumbers.get(row)?.get(column);
  return cell?.text === text ? cell.value : undefined;
}
