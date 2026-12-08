/**
 * Compile-time-only check: the add-on ships the `GridCellTypes` augmentation, so a `multiSelect`
 * column reads a `readonly string[]` field and takes `MultiSelectOptions`. The tsc gate typechecks this file.
 */
import { defineColumns } from "../data-grid/data-grid";
import type { MultiSelectOptions } from "./data-grid-multi-select";

type Ticket = { id: string; tags: readonly string[]; title: string };

const tagOptions: MultiSelectOptions = { choices: ["bug", { value: "ui", label: "UI", color: "var(--chart-2)" }], maxChips: 2, labels: { selectedCount: (n) => `${n} tags` } };

export const columns = defineColumns<Ticket>()([
  { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options: tagOptions },
  { id: "inline", header: "Inline", accessorKey: "tags", type: "multiSelect", options: { choices: ["a", "b"] } },
  { id: "create", header: "Create", accessorKey: "tags", type: "multiSelect", options: { choices: ["a"], onCreateChoice: async ({ text }, { signal }) => (signal.aborted ? null : { value: text, label: text }) } },
  // @ts-expect-error onCreateChoice returns a choice or null
  { id: "badCreate", header: "Bad", accessorKey: "tags", type: "multiSelect", options: { choices: ["a"], onCreateChoice: () => 1 } },
  // @ts-expect-error a multiSelect column reads a string[] field
  { id: "title", header: "Title", accessorKey: "title", type: "multiSelect", options: tagOptions },
  // @ts-expect-error multiSelect options need choices
  { id: "bare", header: "Bare", accessorKey: "tags", type: "multiSelect", options: { maxChips: 1 } },
]);
