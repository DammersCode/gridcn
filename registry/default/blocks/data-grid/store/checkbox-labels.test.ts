import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

const props = (labels?: unknown) =>
  ({ defaultData: [{ id: "a", done: true }], columns: [{ id: "done", header: "Done", accessorKey: "done", type: "checkbox" }], getRowId: (r: unknown) => (r as { id: string }).id, labels }) as unknown as InternalSyncProps;
const labelsOf = (yes: string, no: string) => ({ toolbar: { filterValueTrue: yes, filterValueFalse: no } });

describe("checkbox display text follows the labels", () => {
  it("shows the label for grouping and display, and keeps true/false for the clipboard", () => {
    const store = createDataGridStore(props(labelsOf("Ja", "Nein")));
    const checkbox = store.getState().cellTypes["checkbox"]!;
    expect([checkbox.toDisplayText!(true), checkbox.toDisplayText!(false), checkbox.toText(true)]).toEqual(["Ja", "Nein", "true"]);
  });

  it("follows a label change and a default grid", () => {
    const first = props(labelsOf("Ja", "Nein"));
    const store = createDataGridStore(first);
    getInternalActions(store)._syncConfig(props(labelsOf("Oui", "Non")));
    expect(store.getState().cellTypes["checkbox"]!.toDisplayText!(true)).toBe("Oui");
    expect(createDataGridStore(props()).getState().cellTypes["checkbox"]!.toDisplayText!(false)).toBe("false");
  });

  it("keeps the same cellTypes object when an inline labels literal repeats the same texts", () => {
    const store = createDataGridStore(props(labelsOf("Ja", "Nein")));
    getInternalActions(store)._syncConfig(props(labelsOf("Ja", "Nein")));
    const before = store.getState().cellTypes;
    getInternalActions(store)._syncConfig(props(labelsOf("Ja", "Nein")));
    getInternalActions(store)._syncProps(props(labelsOf("Ja", "Nein")));
    expect(store.getState().cellTypes).toBe(before);
  });
});
