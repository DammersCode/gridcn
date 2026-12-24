import { at } from "../lib/typed";

const NEEDS_QUOTING = /[\t\n\r"]/;

/** Escapes a single TSV field per Excel quoting rules (quote wrap + doubled internal quotes). */
function quoteTsvField(cell: string): string {
  if (!NEEDS_QUOTING.test(cell)) return cell;
  return `"${cell.replace(/"/g, '""')}"`;
}

/** A leading one of these makes a CSV/TSV cell a formula in Excel, LibreOffice, and Sheets. */
const FORMULA_LEAD_CHARS = new Set(["=", "+", "-", "@", "\t", "\r", "\n", "＝", "＋", "－", "＠"]);

/** Values where a leading `+` or `-` is still a plain number, including the exponent and bare-decimal forms `String(number)` can produce. */
const PLAIN_NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

// text that already starts with quotes before a formula gets one more, so the import strips exactly one
function needsFormulaGuard(value: string): boolean {
  const text = value.replace(/^'+/, "");
  return text !== "" && FORMULA_LEAD_CHARS.has(at(text, 0)) && !PLAIN_NUMBER_RE.test(text);
}

/**
 * Prefixes a formula-like cell (leading `=`, `+`, `-`, `@`, their full-width forms, TAB, CR, or LF; plain
 * numbers exempt; also such text after leading `'`) with a single quote. External spreadsheets treat that
 * quote as a hidden text marker, so a CSV export or clipboard paste cannot run `=HYPERLINK(...)`-style
 * formulas in another sheet. A CSV import drops that quote again.
 */
export function sanitizeFormulaCell(value: string): string {
  return needsFormulaGuard(value) ? `'${value}` : value;
}

/** Options for {@link serializeCells}. */
export type SerializeCellsOptions = {
  /** Prefix formula-like cells with `'` in the text/plain payload and the HTML cell text so external spreadsheets read them as text; `data-gridcn-raw` keeps the raw value for a paste back into gridcn. Default `false`. */
  sanitizeFormulas?: boolean | undefined;
};

const HTML_SPECIAL = /[&<>"\r\t\n]/;

const escapeMarkup = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Escapes text and preserves whitespace fidelity for Excel/Sheets: tabs -> 4 spaces, runs of >=2 spaces wrapped in a span. Also the round-trip check `parse-clipboard.ts` applies to `data-gridcn-raw`. */
export function escapeHtmlText(value: string): string {
  return keepWhitespace(escapeMarkup(value));
}

function keepWhitespace(markup: string): string {
  return markup
    .replace(/\r/g, "&#13;")
    .replace(/\t/g, "    ")
    .replace(/  +/g, (run) => `<span>${" ".repeat(run.length)}</span>`)
    .replace(/\n/g, "<br>");
}

function cellHtml(raw: string, shown: string): string {
  if (!HTML_SPECIAL.test(raw) && !raw.includes("  ")) return `<td data-gridcn-raw="${raw}">${shown}</td>`;
  const markup = escapeMarkup(raw);
  const attribute = markup.replace(/"/g, "&quot;").replace(/\r/g, "&#13;");
  return `<td data-gridcn-raw="${attribute}">${keepWhitespace(shown === raw ? markup : escapeMarkup(shown))}</td>`;
}

/**
 * Serializes a rectangular block of display strings into clipboard `text/plain` (quoted TSV)
 * and `text/html` (a `<table>` carrying the raw value in `data-gridcn-raw` per cell).
 */
export function serializeCells(cells: string[][], options: SerializeCellsOptions = {}): { text: string; html: string } {
  const { sanitizeFormulas = false } = options;
  const shown = (cell: string): string => (sanitizeFormulas ? sanitizeFormulaCell(cell) : cell);
  const text = cells.map((row) => row.map((cell) => quoteTsvField(shown(cell))).join("\t")).join("\n");

  const rowsHtml = cells
    .map((row) => {
      const cellsHtml = row
        .map((cell) => cellHtml(cell, shown(cell)))
        .join("");
      return `<tr>${cellsHtml}</tr>`;
    })
    .join("");

  return { text, html: `<table><tbody>${rowsHtml}</tbody></table>` };
}
