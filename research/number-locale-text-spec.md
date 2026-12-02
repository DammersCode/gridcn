# Number text in the column locale

## Problem

A `de-DE` number column shows 1234 as `1.234`. A paste of that shown text stored 1.234, another number.

## Rule

- A `number` column with `format` or `locale` reads bare text in the group and decimal symbols of its locale first (the `columnAffixes` grammar: groups of three or no groups). Text in another shape falls back to the locale-free grammar, then to the currency and percent parse.
- A column without `format` and `locale` keeps the locale-free grammar.
- The locale grammar refuses what it cannot express: lakh groups (`12,34,567`), non-Latin digits. Refused text never stores a value.

## Lossless copy

`toText` writes the plain number, and in a locale that groups with `.` the plain text of a value from 1 to 999 with exactly three fraction digits (`1.234`) is also the grouped text of an integer. `toText` adds a trailing zero there (`1.2340`). It reads back as the same number under every grammar. `toSearchText` keeps the text without the zero, so search and find match the shown digits.

Text the grid builds without `toText` reads with the options minus `format` and `locale`:

- fill text (series output such as `1.000` from `toFixed`),
- import text that is not the file's own (the stored number behind formatted workbook text),
- a find and replace that keeps part of the cell text (already so).

The editor seed is the plain number, so the editor reads its draft in the locale-free grammar first and in the locale only when that refuses it. Typed `1.234` stays 1.234 there, while a paste reads 1234.

## Modes

The rule lives in `fromText`, so it applies on the client in every data mode: a server grid gets the parsed values in `onSave` as before. `query.parseImportRows` of `data-grid-server-query` reads its own column grammar without a locale and is unchanged. No request or response shape changes.

## Residual

- Text from a plain column or another program, such as `1.234` meaning 1.234, pasted into a dot-group column reads as 1234. That is the column locale's reading.
- A custom type that wraps the built-in `fromText` with a decimal `format` reads import text that is not the file's own in the locale.
