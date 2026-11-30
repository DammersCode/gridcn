import { describe, expect, it } from "vitest";
import { createGateTracker } from "./gate-signal";
import type { DataGridStoreState } from "./types";
import { createVerdictHold } from "./verdict-hold";

describe("createVerdictHold", () => {
  it("stops holding a cell whose answer arrives after the gate was aborted", async () => {
    const gates = createGateTracker({ publish: () => {}, subscribe: () => () => {} });
    const hold = createVerdictHold(gates, () => ({ readOnly: false }) as DataGridStoreState);
    let answer!: (value: { value: unknown }) => void;
    const pending = hold.holdCell({ rowId: "a", columnId: "name" }, new Promise((resolve) => (answer = resolve)), () => "applied");
    expect(hold.holdsCells()).toBe(true);
    gates.abort(["validate"]);
    answer({ value: "x" });
    expect(await pending).toBeNull();
    expect(hold.holdsCells()).toBe(false);
  });
});
