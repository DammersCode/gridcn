/** Text of the spare row (`spareRow`). */
export type DataGridSpareRowLabels = {
  /** Muted text in the first editable cell of the spare row, and the name of its add button. Default `"Add row"`. */
  placeholder: string;
  /** Accessible name of the spare row. */
  rowName: string;
};

/** Text of the `renderHeaderEnd` track. */
export type DataGridHeaderEndLabels = {
  /** Accessible name of an "Add column" button, passed to `renderHeaderEnd` as `label`. */
  addColumn: string;
};

/** Text of the column actions (`columnActions`) and the column select item of the header menu. */
export type DataGridColumnActionsLabels = {
  /** Inserts toward the start of the row: left in left-to-right text, right in right-to-left text. */
  insertBefore: string;
  insertAfter: string;
  rename: string;
  /** Accessible name of the inline rename input; `title` is the current header title. */
  renameInput: (title: string) => string;
  /** The delete item; `count` is the number of columns it removes. */
  delete: (count: number) => string;
  select: string;
  /** `onError` message when a column action throws or rejects. */
  failed: string;
};
