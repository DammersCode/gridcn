import { canonicalLocale, mergeLabelLayers, type DataGridCommentsLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";

export type { DataGridCommentsLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";

const by = (name: string): string => (name ? ` by ${name}` : "");
const openHint = (chord: string): string => (chord ? ` Press ${chord} to open.` : "");

const plural = (count: number): string => (count === 1 ? "comment" : "comments");

/** The labels with numbers in them, reading every number in `locale`. */
const numberLabels = (locale: string): Pick<DataGridCommentsLabels, "counter" | "announce" | "announceCount"> => {
  const n = (value: number) => value.toLocaleString(canonicalLocale(locale));
  return {
    counter: (used, max) => `${n(used)} / ${n(max)}`,
    announce: (count, unresolved, chord) => `${n(count)} ${plural(count)}, ${n(unresolved)} unresolved.${openHint(chord)}`,
    announceCount: (count, chord) => `${n(count)} ${plural(count)}.${openHint(chord)}`,
  };
};

export const DEFAULT_COMMENTS_LABELS: DataGridCommentsLabels = {
  popover: (columnTitle, cellText) => (cellText ? `Comments on ${columnTitle}: ${cellText}` : `Comments on ${columnTitle}`),
  locale: "en-US",
  commentList: "Comments",
  composer: "Write a comment",
  editComposer: "Edit comment",
  composerPlaceholder: "Write a comment…",
  submit: "Comment",
  cancel: "Cancel",
  save: "Save",
  editAction: "Edit",
  deleteAction: "Delete",
  confirmDeleteAction: "Delete?",
  resolveAction: "Resolve",
  reopenAction: "Reopen",
  edit: (name, time) => `Edit comment${by(name)}, ${time}`,
  remove: (name, time) => `Delete comment${by(name)}, ${time}`,
  confirmRemove: (name, time) => `Confirm delete of comment${by(name)}, ${time}`,
  resolve: (name, time) => `Resolve comment${by(name)}, ${time}`,
  reopen: (name, time) => `Reopen comment${by(name)}, ${time}`,
  resolved: "Resolved",
  saving: "Saving",
  loading: "Loading comments…",
  loadFailed: "Could not load comments.",
  retry: "Retry",
  discard: "Discard",
  saveMine: "Save my version",
  changedByOther: "Changed by someone else",
  readOnlyHint: "Comments are read-only.",
  rowBusyHint: "This row is still saving. Try again in a moment.",
  refused: "You cannot do this.",
  saveFailed: "The comment could not be saved.",
  ...numberLabels("en-US"),
  menuItem: "Comments…",
  noComments: "No comments yet.",
  announceAdded: (name) => (name ? `Comment added by ${name}` : "Comment added"),
  unknownAuthor: "Unknown",
};

/** What the grid contributes to the comments labels: its locale and its `labels.comments` overrides. */
export type GridCommentsLabelLayer = { locale?: string | undefined; comments?: { [K in keyof DataGridCommentsLabels]?: DataGridCommentsLabels[K] | undefined } | undefined };

/** The default labels, then the grid's locale and `labels.comments`, then `overrides`; a key set to `undefined` keeps the layer below. */
export function resolveCommentsLabels(grid: GridCommentsLabelLayer | undefined, overrides?: { [K in keyof DataGridCommentsLabels]?: DataGridCommentsLabels[K] | undefined }): DataGridCommentsLabels {
  return mergeLabelLayers<DataGridCommentsLabels>(DEFAULT_COMMENTS_LABELS, { locale: grid?.locale, ...numberLabels(grid?.locale ?? "en-US") }, grid?.comments, overrides);
}
