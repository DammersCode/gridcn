/** Text of the spare row (`spareRow`). */
export type DataGridSpareRowLabels = {
  /** Muted text in the first editable cell of the spare row. */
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
  insertLeft: string;
  insertRight: string;
  rename: string;
  /** Accessible name of the inline rename input; `title` is the current header title. */
  renameInput: (title: string) => string;
  delete: string;
  select: string;
  /** `onError` message when a column action throws or rejects. */
  failed: string;
};
